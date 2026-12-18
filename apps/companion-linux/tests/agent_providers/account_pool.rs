//! A depleted subscription and a turn rejection are separate App Server signals.

use super::*;
use codewide_companion::{account_pool::AccountPoolService, store::OutboxCommand};

const THREAD: &str = "01a12092-346f-7d32-8dc8-ef1150dced2e";
const DENIAL: &str = "Usage limit reached. No credits remaining.";

pub(super) async fn open(
    upstream: UpstreamHandle,
    home: &std::path::Path,
) -> Result<Arc<AccountPoolService>, Box<dyn std::error::Error>> {
    tokio::fs::write(
        home.join("auth.json"),
        br#"{"tokens":{"account_id":"test"}}"#,
    )
    .await?;
    Ok(AccountPoolService::open(upstream, home.to_owned(), home.to_owned()).await?)
}

fn answer(request: &Value) -> Value {
    match request["method"].as_str() {
        Some("account/rateLimits/read") => json!({"result": {
            "ordinaryUsageAllowed": false,
            "rateLimits": {"primary": {"usedPercent": 100, "resetsAt": 4_000_000_000_i64}}
        }}),
        Some("thread/resume") => json!({"result": {"thread": {"id": THREAD}}}),
        Some("turn/start") if request["params"]["clientUserMessageId"] == "denied" => {
            json!({"error": {"code": -32000, "message": DENIAL}})
        }
        Some("turn/start") => json!({"result": {
            "turn": {"id": "paid-turn", "status": "inProgress", "items": []}
        }}),
        _ => default_answer(request),
    }
}

async fn connect(answer: fn(&Value) -> Value) -> Result<Harness, Box<dyn std::error::Error>> {
    Harness::start_with(
        answer,
        |_| {
            vec![(
                AppThreadId::from_static(THREAD),
                ProviderId::from_static("codex"),
            )]
        },
        HarnessOptions {
            account_pool: true,
            ..HarnessOptions::default()
        },
    )
    .await
}

async fn send(
    harness: &mut Harness,
    id: &str,
    expected: OutboxState,
) -> Result<OutboxCommand, Box<dyn std::error::Error>> {
    let queued = harness
        .rpc(
            id,
            "companion/queue/put",
            json!({"command": {
                "commandId": id, "remoteThreadId": THREAD, "method": "turn/start",
                "presentation": "delivery",
                "params": {"threadId": THREAD, "clientUserMessageId": id,
                    "input": [{"type": "text", "text": "test", "text_elements": []}]}
            }}),
        )
        .await?;
    assert!(queued.get("error").is_none(), "{queued}");
    wait_for_state(&harness.store, id, expected).await?;
    harness
        .store
        .outbox_list(Some(THREAD))?
        .into_iter()
        .find(|command| command.command_id == id)
        .ok_or_else(|| "missing receipt".into())
}

#[tokio::test]
async fn depleted_included_usage_leaves_each_delivery_to_the_app_server() -> TestResult {
    let mut harness = connect(answer).await?;
    let snapshot = harness
        .rpc("limits", "companion/accountPool/refresh", json!({}))
        .await?;
    assert_eq!(
        snapshot["result"]["profiles"][0]["rateLimits"]["ordinaryUsageAllowed"],
        false
    );

    let denied = send(&mut harness, "denied", OutboxState::Failed).await?;
    assert_eq!(denied.last_error.as_deref(), Some(DENIAL));
    let paid = send(&mut harness, "paid", OutboxState::Delivered).await?;
    assert_eq!(paid.delivered_turn_id.as_deref(), Some("paid-turn"));
    let mut starts = Vec::new();
    while let Ok(request) = harness.observed.try_recv() {
        if request["method"] == "turn/start" {
            starts.push(request["params"]["clientUserMessageId"].clone());
        }
    }
    assert_eq!(starts, ["denied", "paid"]);
    harness.stop();
    Ok(())
}

#[tokio::test]
async fn an_unavailable_usage_read_cannot_replace_the_turn_error() -> TestResult {
    let mut harness = connect(|request| {
        if request["method"] == "account/rateLimits/read" {
            json!({"error": {"code": -32603, "message": "usage unavailable"}})
        } else {
            answer(request)
        }
    })
    .await?;
    let denied = send(&mut harness, "denied", OutboxState::Failed).await?;
    assert_eq!(denied.last_error.as_deref(), Some(DENIAL));
    assert_eq!(
        harness
            .observed_methods()
            .iter()
            .filter(|method| *method == "turn/start")
            .count(),
        1
    );
    harness.stop();
    Ok(())
}

#[tokio::test]
async fn disabled_accounts_still_stop_delivery_before_dispatch() -> TestResult {
    let mut harness = connect(answer).await?;
    let pool = harness
        .rpc("accounts", "companion/accountPool/list", json!({}))
        .await?;
    let disabled = harness
        .rpc(
            "disable",
            "companion/accountPool/profile/update",
            json!({
                "profileId": pool["result"]["activeProfileId"], "enabled": false
            }),
        )
        .await?;
    assert_eq!(disabled["result"]["profiles"][0]["enabled"], false);
    let failed = send(&mut harness, "disabled", OutboxState::Failed).await?;
    assert_eq!(
        failed.last_error.as_deref(),
        Some("no enabled Codex account is available")
    );
    assert!(
        !harness
            .observed_methods()
            .iter()
            .any(|method| method == "turn/start")
    );
    harness.stop();
    Ok(())
}
