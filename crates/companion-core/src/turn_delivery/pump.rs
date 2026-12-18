//! The durable outbox delivery pump.
//!
//! Each ready command is routed to its thread's provider. A provider that is
//! not live leaves the command queued. Admission (`AgentProvider::admit_turn`)
//! runs before dispatch. Reading history to settle a lost acknowledgement does not consume quota.
//! Native (`codex.native`) providers keep today's `turn/start` dispatch;
//! other providers get a neutral `turn.start`, whose `busy` outcome keeps the
//! command queued as "deliver after idle" until the thread's turn completes.

use std::sync::Arc;

use serde_json::{Value, json};
use tracing::{debug, info, warn};

use super::{
    ClaimResolution, TurnDelivery, retry_delay_ms, rpc_error_message, turn_id,
    turn_with_client_message,
};
use crate::{
    agent::{
        client_wire::{
            decode,
            gateway::{ClientWireGateway, RpcFailure, Target},
            results,
        },
        model::{
            ClientMessageId, ERROR_INVALID_REQUEST, ERROR_PROVIDER_DISABLED, ItemsView,
            SortDirection, ThreadTurnsParams, ThreadUpdateParams, TurnStartParams, TurnStartResult,
        },
        provider::{AdmissionError, DispatchError, ProviderError, ProviderStatus},
    },
    files::FileService,
    remote_inputs::{RemoteInputError, prepare_remote_file_inputs},
    store::{OutboxClaimOutcome, OutboxCommand, OutboxPresentation, OutboxState},
    thread_view::{ThreadActivity, ThreadViewService},
    workspaces::{WorkspacePhase, WorkspaceService},
};

pub(super) const OUTBOX_POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);
pub(super) const OUTBOX_ACCOUNT_SWITCH_WAIT_MS: u64 = 1_000;
const OUTBOX_RECONCILE_PAGE_SIZE: u64 = 100;

/// Everything the pump reads or writes.
#[derive(Clone)]
pub(crate) struct PumpContext {
    pub(crate) gateway: Arc<ClientWireGateway>,
    pub(crate) turn_delivery: TurnDelivery,
    pub(crate) thread_view: ThreadViewService,
    pub(crate) files: Arc<std::sync::RwLock<Option<Arc<FileService>>>>,
    pub(crate) workspaces: Arc<std::sync::RwLock<Option<Arc<WorkspaceService>>>>,
    /// Pending cross-provider fork handoffs, prepended to a first turn.
    pub(crate) fork: Arc<crate::agent::fork::ForkService>,
}

/// Classification of a failed delivery attempt.
pub(super) enum OutboxDeliveryError {
    /// Proven not accepted; retry without consuming an attempt.
    Deferred(String),
    /// Possibly accepted; reconcile before any retry.
    Uncertain(String),
}

impl From<DispatchError> for OutboxDeliveryError {
    fn from(error: DispatchError) -> Self {
        match error {
            DispatchError::Admission(AdmissionError::Deferred(reason)) => Self::Deferred(reason),
            DispatchError::Admission(error) => Self::Uncertain(error.to_string()),
            DispatchError::Transport(error) if error.not_sent() => {
                Self::Deferred(error.to_string())
            }
            DispatchError::Transport(error) => Self::Uncertain(error.to_string()),
        }
    }
}

fn any_live(gateway: &ClientWireGateway) -> bool {
    gateway
        .registry()
        .enabled()
        .any(|provider| provider.status() == ProviderStatus::Live)
}

/// Runs until the process exits.
pub(crate) async fn run_outbox_pump(context: PumpContext, wakeup: Arc<tokio::sync::Notify>) {
    match context.turn_delivery.prune_delivered_receipts().await {
        Ok(removed) if removed > 0 => {
            info!(removed, "pruned delivered outbox receipts");
        }
        Ok(_) => {}
        Err(error) => warn!(err = ?error, "delivered outbox receipt pruning failed"),
    }
    match context.turn_delivery.recover_legacy_failures().await {
        Ok(thread_ids) => {
            if !thread_ids.is_empty() {
                info!(
                    recovered_threads = thread_ids.len(),
                    "requeued commands failed by legacy account switching"
                );
            }
            for thread_id in thread_ids {
                context.turn_delivery.emit_changed(&thread_id).await;
            }
        }
        Err(error) => warn!(err = ?error, "legacy account-pool queue recovery failed"),
    }
    let status_changed = Arc::new(tokio::sync::Notify::new());
    for provider in context.gateway.registry().enabled() {
        let mut status = provider.subscribe_status();
        let status_changed = status_changed.clone();
        tokio::spawn(async move {
            while status.changed().await.is_ok() {
                status_changed.notify_one();
            }
        });
    }
    loop {
        if any_live(&context.gateway) {
            match context.turn_delivery.ready_heads().await {
                Ok(heads) => {
                    for command in heads {
                        reconcile_outbox_command(&context, command).await;
                    }
                }
                Err(error) => warn!(err = ?error, "durable outbox read failed"),
            }
        }
        tokio::select! {
            () = wakeup.notified() => {}
            () = status_changed.notified() => {}
            () = tokio::time::sleep(OUTBOX_POLL_INTERVAL), if any_live(&context.gateway) => {}
        }
    }
}

/// Waits for a workspace preparation the command depends on. Returns
/// `false` when the command must not be delivered now.
async fn workspace_ready(context: &PumpContext, command: &OutboxCommand) -> bool {
    let Some(request_id) = command.workspace_request_id.as_deref() else {
        return true;
    };
    let poll_ms = u64::try_from(OUTBOX_POLL_INTERVAL.as_millis()).unwrap_or(500);
    let workspace_service = match context.workspaces.read() {
        Ok(slot) => slot.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    };
    let Some(workspace_service) = workspace_service else {
        context
            .turn_delivery
            .wait(
                &command.remote_thread_id,
                &command.command_id,
                OutboxState::Queued,
                None,
                poll_ms,
            )
            .await;
        return false;
    };
    match workspace_service.operation_status(request_id).await {
        Ok(Some(operation)) if operation.phase == WorkspacePhase::Ready => true,
        Ok(Some(operation)) if operation.phase == WorkspacePhase::Failed => {
            context
                .turn_delivery
                .set_state(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Failed,
                    operation
                        .error
                        .as_deref()
                        .or(Some("workspace preparation failed")),
                )
                .await;
            false
        }
        Ok(Some(_)) => {
            context
                .turn_delivery
                .wait(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Queued,
                    None,
                    poll_ms,
                )
                .await;
            false
        }
        Ok(None) => {
            context
                .turn_delivery
                .set_state(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Failed,
                    Some("workspace operation was not found"),
                )
                .await;
            false
        }
        Err(error) => {
            context
                .turn_delivery
                .defer(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Queued,
                    &error.to_string(),
                    retry_delay_ms(command.attempts),
                )
                .await;
            false
        }
    }
}

/// Resolves the command's provider; a terminal routing failure fails the
/// command once (`-32070` disabled provider, unknown thread).
async fn command_target(context: &PumpContext, command: &OutboxCommand) -> Option<Target> {
    match context
        .gateway
        .resolve_thread(&command.remote_thread_id, None)
        .await
    {
        Ok(target) => Some(target),
        Err(RpcFailure { code, message, .. })
            if code == ERROR_PROVIDER_DISABLED || code == ERROR_INVALID_REQUEST =>
        {
            context
                .turn_delivery
                .set_state(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Failed,
                    Some(&message),
                )
                .await;
            None
        }
        Err(failure) => {
            debug!(command_id = %command.command_id, error = %failure.message, "outbox routing will retry");
            None
        }
    }
}

async fn admit(context: &PumpContext, target: &Target, command: &OutboxCommand) -> bool {
    match target.provider.admit_turn().await {
        Ok(()) => true,
        Err(AdmissionError::Deferred(reason)) => {
            context
                .turn_delivery
                .wait(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Queued,
                    None,
                    OUTBOX_ACCOUNT_SWITCH_WAIT_MS,
                )
                .await;
            debug!(command_id = %command.command_id, %reason, "outbox is waiting for turn admission");
            false
        }
        Err(AdmissionError::Retryable(error)) => {
            warn!(command_id = %command.command_id, %error, "outbox turn admission will retry");
            context
                .turn_delivery
                .defer(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Queued,
                    &error,
                    retry_delay_ms(command.attempts),
                )
                .await;
            false
        }
        Err(AdmissionError::Fatal(error)) => {
            context
                .turn_delivery
                .set_state(
                    &command.remote_thread_id,
                    &command.command_id,
                    OutboxState::Failed,
                    Some(&error),
                )
                .await;
            false
        }
    }
}

async fn reconcile_outbox_command(context: &PumpContext, command: OutboxCommand) {
    if !workspace_ready(context, &command).await {
        return;
    }
    let Some(target) = command_target(context, &command).await else {
        return;
    };
    // A command naming another provider's model fails once: switching
    // agents is a fork, and a retry would be rejected the same way.
    if let Err(failure) = context
        .gateway
        .check_model_scope(&target, &command.method, &command.params)
        .await
    {
        context
            .turn_delivery
            .set_state(
                &command.remote_thread_id,
                &command.command_id,
                OutboxState::Failed,
                Some(&failure.message),
            )
            .await;
        return;
    }
    if target.provider.status() != ProviderStatus::Live {
        return;
    }
    let poll_ms = u64::try_from(OUTBOX_POLL_INTERVAL.as_millis()).unwrap_or(500);
    if command.state == OutboxState::Uncertain {
        match history_client_message_turn_id(&target, &command).await {
            Ok(Some(turn_id)) => {
                context
                    .turn_delivery
                    .reconcile_delivered(&command.remote_thread_id, &command.command_id, &turn_id)
                    .await;
            }
            Ok(None) | Err(_) => {
                // A lost response is genuinely ambiguous because
                // clientUserMessageId is projection metadata, not an
                // idempotency key. Never resend blindly. Ordinary starts use
                // the canonical summary; steers use full history because
                // intermediate user messages are absent from the summary.
                context
                    .turn_delivery
                    .wait(
                        &command.remote_thread_id,
                        &command.command_id,
                        OutboxState::Uncertain,
                        command.last_error.as_deref(),
                        poll_ms,
                    )
                    .await;
            }
        }
        return;
    }
    if !admit(context, &target, &command).await {
        return;
    }
    // A hidden notice obeys the same rule as an explicit queue entry: it
    // starts the next turn of an idle thread and is never injected.
    if matches!(
        command.presentation,
        OutboxPresentation::Queue | OutboxPresentation::Notice
    ) {
        match context
            .thread_view
            .activity(&command.remote_thread_id)
            .await
        {
            Ok(ThreadActivity::Active | ThreadActivity::Unavailable) => {
                // Explicit queue means "the next turn", never an implicit
                // steer into the current one. A system-error lifecycle without
                // explicit direct-input authority must also wait.
                context
                    .turn_delivery
                    .wait(
                        &command.remote_thread_id,
                        &command.command_id,
                        OutboxState::Queued,
                        None,
                        poll_ms,
                    )
                    .await;
                return;
            }
            Ok(ThreadActivity::Idle) => {}
            Err(error) => {
                debug!(command_id = %command.command_id, %error, "queued turn is waiting for authoritative lifecycle");
                context
                    .turn_delivery
                    .wait(
                        &command.remote_thread_id,
                        &command.command_id,
                        OutboxState::Queued,
                        None,
                        poll_ms,
                    )
                    .await;
                return;
            }
        }
    }
    deliver_outbox_start(context, &target, command).await;
}

/// Full-history pages for a resolved steer claim, summary otherwise.
async fn history_client_message_turn_id(
    target: &Target,
    command: &OutboxCommand,
) -> Result<Option<String>, String> {
    let Some(native) = target.native() else {
        let page = target
            .provider
            .thread_turns(ThreadTurnsParams {
                app_thread_id: target.thread_id.clone(),
                cursor: None,
                limit: u32::try_from(OUTBOX_RECONCILE_PAGE_SIZE).unwrap_or(100),
                sort_direction: SortDirection::Desc,
                items_view: ItemsView::Full,
            })
            .await
            .map_err(|error| error.to_string())?;
        let turns = results::turns_page(&page.turns, ItemsView::Full, None);
        let turns = turns["data"].as_array().cloned().unwrap_or_default();
        return matching_turn_id(&turns, &command.command_id);
    };
    if command.has_resolved_steer_claim() {
        let response = native
            .request(json!({
                "id": "outbox-steer-reconcile",
                "method": "thread/turns/list",
                "params": {
                    "threadId": command.remote_thread_id,
                    "cursor": null,
                    "limit": OUTBOX_RECONCILE_PAGE_SIZE,
                    "sortDirection": "desc",
                    "itemsView": "full"
                }
            }))
            .await
            .map_err(|error| error.to_string())?;
        if response.get("error").is_some() {
            return Err(rpc_error_message(&response));
        }
        let turns = response
            .get("result")
            .and_then(|result| result.get("data"))
            .and_then(Value::as_array)
            .ok_or_else(|| "upstream full history returned no turns page".to_string())?;
        return matching_turn_id(turns, &command.command_id);
    }
    let params = json!({
        "threadId": command.remote_thread_id,
        "cursor": null,
        "limit": OUTBOX_RECONCILE_PAGE_SIZE,
        "sortDirection": "desc",
        "itemsView": "summary"
    });
    let page = native
        .thread_store()
        .ok_or_else(|| "local summary history is unavailable".to_string())?
        .turns_page("thread/turns/list", &params)
        .await
        .ok_or_else(|| "local summary history is unavailable".to_string())??;
    let turns = page
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "local summary history returned no turns page".to_string())?;
    matching_turn_id(turns, &command.command_id)
}

fn matching_turn_id(turns: &[Value], command_id: &str) -> Result<Option<String>, String> {
    turn_with_client_message(turns, command_id)
        .map(|turn| {
            turn_id(turn)
                .map(str::to_owned)
                .ok_or_else(|| "matching history turn has no id".to_owned())
        })
        .transpose()
}

#[allow(clippy::too_many_lines)]
async fn deliver_outbox_start(context: &PumpContext, target: &Target, command: OutboxCommand) {
    let file_service = match context.files.read() {
        Ok(slot) => slot.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    };
    let mut prepared_params = match prepare_remote_file_inputs(
        &command.method,
        context.fork.inject(&command.method, command.params.clone()),
        file_service,
    )
    .await
    {
        Ok(params) => params,
        Err(RemoteInputError::FileServiceUnavailable) => {
            // The active pump is spawned before main installs optional
            // services. Keep a restored command queued across that startup
            // window instead of turning a valid attachment into a failure.
            return;
        }
        Err(error) => {
            context
                .turn_delivery
                .fail_queued(
                    &command.remote_thread_id,
                    &command.command_id,
                    &error.to_string(),
                )
                .await;
            return;
        }
    };
    let (claimed, claim_token) = match context
        .turn_delivery
        .claim_dispatch(&command.command_id)
        .await
    {
        Ok(OutboxClaimOutcome::Acquired { command, token }) => (command, token),
        Ok(OutboxClaimOutcome::Duplicate(_) | OutboxClaimOutcome::Unavailable(_)) => return,
        Err(error) => {
            warn!(err = ?error, "durable outbox dispatch claim failed");
            return;
        }
    };
    if claimed.params != command.params {
        let refreshed_file_service = match context.files.read() {
            Ok(slot) => slot.clone(),
            Err(poisoned) => poisoned.into_inner().clone(),
        };
        prepared_params = match prepare_remote_file_inputs(
            &claimed.method,
            context.fork.inject(&claimed.method, claimed.params.clone()),
            refreshed_file_service,
        )
        .await
        {
            Ok(params) => params,
            Err(error) => {
                context
                    .turn_delivery
                    .resolve_claim(
                        &claimed.remote_thread_id,
                        &claimed.command_id,
                        claim_token,
                        ClaimResolution::Rejected(error.to_string()),
                    )
                    .await;
                return;
            }
        };
    }
    if claimed.presentation != OutboxPresentation::Notice
        && let Err(error) = crate::forge::review_chat_input::prepare(
            &context.turn_delivery.store,
            &claimed.remote_thread_id,
            &mut prepared_params,
        )
    {
        context
            .turn_delivery
            .resolve_claim(
                &claimed.remote_thread_id,
                &claimed.command_id,
                claim_token,
                ClaimResolution::Rejected(error.to_string()),
            )
            .await;
        return;
    }
    let resolution = match target.native() {
        Some(native) => {
            let start = json!({
                "id": "outbox-start",
                "method": claimed.method.as_str(),
                "params": prepared_params
            });
            native_resolution(native.dispatch_turn_start(start).await, &claimed)
        }
        None => neutral_resolution(target, &claimed, &prepared_params).await,
    };
    if matches!(resolution, ClaimResolution::Delivered(_)) {
        context.gateway.confirm(target, true).await;
    }
    context
        .turn_delivery
        .resolve_claim(
            &claimed.remote_thread_id,
            &claimed.command_id,
            claim_token,
            resolution,
        )
        .await;
}

fn native_resolution(
    delivered: Result<Value, DispatchError>,
    claimed: &OutboxCommand,
) -> ClaimResolution {
    match delivered.map_err(OutboxDeliveryError::from) {
        Ok(response) if response.get("error").is_some() => {
            ClaimResolution::Rejected(rpc_error_message(&response))
        }
        Ok(response) => ClaimResolution::Delivered(
            response
                .pointer("/result/turn/id")
                .or_else(|| response.pointer("/result/turnId"))
                .and_then(Value::as_str)
                .map(str::to_owned),
        ),
        Err(OutboxDeliveryError::Deferred(reason)) => {
            debug!(command_id = %claimed.command_id, %reason, "turn/start waited for upstream delivery");
            ClaimResolution::NotSent(OUTBOX_ACCOUNT_SWITCH_WAIT_MS)
        }
        Err(OutboxDeliveryError::Uncertain(error)) => {
            warn!(command_id = %claimed.command_id, %error, "turn/start delivery is uncertain");
            ClaimResolution::Indeterminate {
                error,
                retry_after_ms: retry_delay_ms(claimed.attempts),
            }
        }
    }
}

async fn neutral_resolution(
    target: &Target,
    claimed: &OutboxCommand,
    params: &Value,
) -> ClaimResolution {
    let input = match decode::user_contents(params.get("input").unwrap_or(&Value::Null)) {
        Ok(input) => input,
        Err(message) => return ClaimResolution::Rejected(message),
    };
    let client_message_id =
        decode::client_message_id(params).or_else(|| ClientMessageId::parse(&claimed.command_id));
    // The composer's model, effort and access choices travel with the turn
    // (a new chat sends them only here). A neutral provider has no per-turn
    // overrides, so they become the thread's settings first; repeating the
    // update on a redelivery is a no-op.
    if let Some(change) = decode::turn_settings_overrides(params) {
        let updated = target
            .provider
            .thread_update(ThreadUpdateParams {
                app_thread_id: target.thread_id.clone(),
                change,
            })
            .await;
        match updated {
            Ok(_) => {}
            Err(ProviderError::Rejected(error)) => {
                return ClaimResolution::Rejected(error.message);
            }
            Err(error) => {
                warn!(command_id = %claimed.command_id, err = %error, "turn settings update failed; the turn waits");
                return ClaimResolution::NotSent(retry_delay_ms(claimed.attempts));
            }
        }
    }
    let started = target
        .provider
        .turn_start(TurnStartParams {
            app_thread_id: target.thread_id.clone(),
            client_message_id,
            input,
            client_tools: None,
        })
        .await;
    match started {
        Ok(TurnStartResult::Started { turn_id }) => {
            ClaimResolution::Delivered(Some(turn_id.into_string()))
        }
        Ok(TurnStartResult::Busy { active_turn_id }) => {
            debug!(command_id = %claimed.command_id, active_turn_id = %active_turn_id, "provider is busy; command waits for the turn to complete");
            ClaimResolution::Busy
        }
        Err(ProviderError::Rejected(error)) => ClaimResolution::Rejected(error.message),
        Err(error) if error.not_sent() => ClaimResolution::NotSent(OUTBOX_ACCOUNT_SWITCH_WAIT_MS),
        Err(error) => {
            warn!(command_id = %claimed.command_id, err = %error, "turn.start delivery is uncertain");
            ClaimResolution::Indeterminate {
                error: error.to_string(),
                retry_after_ms: retry_delay_ms(claimed.attempts),
            }
        }
    }
}

/// `clientUserMessageId` is projection metadata, not an idempotency key:
/// repeating `turn/start` would append the same prompt again. Reconcile
/// before every direct start so a retry after a lost RPC response is
/// acknowledged with the already-created turn instead of being forwarded.
pub(crate) async fn reconcile_direct_turn_start(
    target: &Target,
    params: &Value,
) -> Result<Option<Value>, String> {
    let Some(client_id) = params.get("clientUserMessageId").and_then(Value::as_str) else {
        return Ok(None);
    };
    let turns = if let Some(native) = target.native() {
        {
            let response = native
                .request(json!({
                    "id": "turn-start-reconcile",
                    "method": "thread/turns/list",
                    "params": {
                        "threadId": target.thread_id.as_str(),
                        "cursor": null,
                        "limit": 16,
                        "sortDirection": "desc",
                        "itemsView": "summary"
                    }
                }))
                .await
                .map_err(|error| format!("Could not verify prior message delivery: {error}"))?;
            if response.get("error").is_some() {
                return Err(format!(
                    "Could not verify prior message delivery: {}",
                    rpc_error_message(&response)
                ));
            }
            response
                .get("result")
                .and_then(|result| result.get("data"))
                .and_then(Value::as_array)
                .cloned()
                .ok_or_else(|| {
                    "Could not verify prior message delivery: invalid turns page".to_string()
                })?
        }
    } else {
        {
            let page = target
                .provider
                .thread_turns(ThreadTurnsParams {
                    app_thread_id: target.thread_id.clone(),
                    cursor: None,
                    limit: 16,
                    sort_direction: SortDirection::Desc,
                    items_view: ItemsView::Summary,
                })
                .await
                .map_err(|error| format!("Could not verify prior message delivery: {error}"))?;
            results::turns_page(&page.turns, ItemsView::Summary, None)["data"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        }
    };
    Ok(turn_with_client_message(&turns, client_id).cloned())
}
