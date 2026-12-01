use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{
    fs,
    io::AsyncWriteExt,
    process::{Child, Command},
    sync::{Mutex, Notify, broadcast},
    time::{Instant, timeout},
};
use tracing::{info, warn};

use agent_transport::{ConnectionStatus, UpstreamHandle};

const STATE_VERSION: u32 = 1;
const AUTH_REFRESH_TIMEOUT: Duration = Duration::from_secs(8);
const ENROLLMENT_SERVER_TIMEOUT: Duration = Duration::from_secs(15);
const ENROLLMENT_AUTH_WRITE_TIMEOUT: Duration = Duration::from_secs(2);
const ACCOUNT_PROFILE_REFRESH_TIMEOUT: Duration = Duration::from_secs(15);
const ACCOUNT_POOL_REFRESH_INTERVAL: Duration = Duration::from_mins(30);
const ACCOUNT_POOL_REFRESH_RETRY: Duration = Duration::from_mins(1);
const BLOCKED_ADMISSION_RECHECK: Duration = Duration::from_secs(5);
const ACCOUNT_POOL_RESET_JITTER: Duration = Duration::from_secs(5);
const CHATGPT_TOKEN_ENDPOINT: &str = "https://auth.openai.com/oauth/token";
const CODEX_OAUTH_CLIENT_ID: &str = "app_EMoamEEZ73f0CkXaXp7hrann";

#[derive(Debug, thiserror::Error)]
pub enum AccountPoolError {
    #[error("account pool request is invalid: {0}")]
    InvalidRequest(String),
    #[error("account pool storage failed: {0}")]
    Storage(String),
    #[error("Codex account credentials are unavailable")]
    CredentialsUnavailable,
    #[error("all configured Codex accounts are exhausted")]
    Exhausted,
    #[error("Codex App Server account operation failed: {0}")]
    Upstream(String),
    #[error("Codex App Server restart failed: {0}")]
    Restart(String),
    #[error("Codex account operation deferred: {0}")]
    Deferred(String),
}

impl From<std::io::Error> for AccountPoolError {
    fn from(error: std::io::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountProfile {
    pub id: String,
    pub email: Option<String>,
    pub plan_type: Option<String>,
    pub priority: u32,
    pub enabled: bool,
    pub active: bool,
    pub exhausted_until: Option<i64>,
    pub exhausted_indefinitely: bool,
    pub rate_limits: Option<Value>,
    #[serde(default)]
    pub rate_limits_updated_at: Option<i64>,
    #[serde(default)]
    pub rate_limits_error: Option<String>,
    pub last_used_at: Option<i64>,
}

impl AccountProfile {
    fn eligible_at(&self, now: i64) -> bool {
        self.enabled
            && !self.exhausted_indefinitely
            && self.exhausted_until.is_none_or(|reset| reset <= now)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct PersistedAccountPool {
    version: u32,
    active_profile_id: Option<String>,
    profiles: Vec<AccountProfile>,
}

impl Default for PersistedAccountPool {
    fn default() -> Self {
        Self {
            version: STATE_VERSION,
            active_profile_id: None,
            profiles: Vec::new(),
        }
    }
}

struct PendingLogin {
    login_id: String,
    login_result: Value,
    upstream: UpstreamHandle,
    child: Child,
    home: PathBuf,
}

#[derive(Default)]
struct RuntimeState {
    persisted: PersistedAccountPool,
    pending_login: Option<PendingLogin>,
    account_epoch: u64,
    last_blocked_probe: Option<Instant>,
}

impl RuntimeState {
    fn blocked_profile_to_recheck(&self, now: Instant) -> Option<String> {
        let active = self.persisted.active_profile_id.as_ref()?;
        if !self
            .persisted
            .profiles
            .iter()
            .any(|p| &p.id == active && p.enabled)
            || self
                .last_blocked_probe
                .is_some_and(|last| now.duration_since(last) < BLOCKED_ADMISSION_RECHECK)
        {
            return None;
        }
        Some(active.clone())
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct AccountLease {
    profile_id: String,
    epoch: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum RefreshOutcome {
    NoActive,
    Stale,
    Current { blocking: Option<BlockingState> },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum BlockingState {
    Available,
    Until(i64),
    Indefinite,
}

#[derive(Debug)]
struct ProfileObservation {
    profile_id: String,
    account_result: Value,
    rate_snapshot: Value,
    refreshed_credentials: Option<Vec<u8>>,
}

#[derive(Debug)]
struct PoolRefreshReport {
    active_outcome: RefreshOutcome,
    active_error: Option<String>,
    recovered_profile_id: Option<String>,
}

#[derive(Clone)]
pub struct AccountPoolService {
    upstream: UpstreamHandle,
    codex_home: PathBuf,
    state_path: PathBuf,
    credentials_dir: PathBuf,
    enrollment_dir: PathBuf,
    http: reqwest::Client,
    state: Arc<Mutex<RuntimeState>>,
    switch_lock: Arc<Mutex<()>>,
    login_lock: Arc<Mutex<()>>,
    refresh_wakeup: Arc<Notify>,
    events: broadcast::Sender<Value>,
}

impl AccountPoolService {
    /// Opens the companion-owned account pool. Credentials never enter the
    /// public state document; every profile has a private 0600 auth blob.
    ///
    /// # Errors
    ///
    /// Returns a storage error when private state cannot be loaded or created.
    pub async fn open(
        upstream: UpstreamHandle,
        codex_home: PathBuf,
        data_dir: PathBuf,
    ) -> Result<Arc<Self>, AccountPoolError> {
        let root = data_dir.join("account-pool");
        let credentials_dir = root.join("credentials");
        let enrollment_dir = root.join("enrollment");
        fs::create_dir_all(&credentials_dir).await?;
        fs::create_dir_all(&enrollment_dir).await?;
        set_private_directory(&root).await?;
        set_private_directory(&credentials_dir).await?;
        set_private_directory(&enrollment_dir).await?;
        clear_stale_enrollment_homes(&enrollment_dir).await?;
        let state_path = root.join("state.json");
        let persisted = load_state(&state_path).await?;
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(AUTH_REFRESH_TIMEOUT)
            .build()
            .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
        let (events, _) = broadcast::channel(64);
        let service = Arc::new(Self {
            upstream,
            codex_home,
            state_path,
            credentials_dir,
            enrollment_dir,
            http,
            state: Arc::new(Mutex::new(RuntimeState {
                persisted,
                pending_login: None,
                account_epoch: 0,
                last_blocked_probe: None,
            })),
            switch_lock: Arc::new(Mutex::new(())),
            login_lock: Arc::new(Mutex::new(())),
            refresh_wakeup: Arc::new(Notify::new()),
            events,
        });
        service.capture_current_credentials().await?;
        service.spawn_event_worker();
        service.spawn_refresh_scheduler();
        Ok(service)
    }

    #[must_use]
    pub fn subscribe_events(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    #[must_use]
    pub fn handles(method: &str) -> bool {
        matches!(
            method,
            "companion/accountPool/list"
                | "companion/accountPool/refresh"
                | "companion/accountPool/add/start"
                | "companion/accountPool/add/cancel"
                | "companion/accountPool/profile/activate"
                | "companion/accountPool/profile/resetCredit/consume"
                | "companion/accountPool/profile/update"
                | "companion/accountPool/profile/remove"
        )
    }

    /// Handles one account-pool RPC without exposing credential material.
    ///
    /// # Errors
    ///
    /// Returns a validation, storage, upstream, or account-switching error.
    pub async fn handle(&self, method: &str, params: &Value) -> Result<Value, AccountPoolError> {
        match method {
            "companion/accountPool/list" => self.list().await,
            "companion/accountPool/refresh" => {
                self.refresh_and_reconcile().await?;
                self.list().await
            }
            "companion/accountPool/add/start" => self.start_add().await,
            "companion/accountPool/add/cancel" => self.cancel_add(params).await,
            "companion/accountPool/profile/activate" => self.activate_profile(params).await,
            "companion/accountPool/profile/resetCredit/consume" => {
                self.consume_profile_reset_credit(params).await
            }
            "companion/accountPool/profile/update" => self.update_profile(params).await,
            "companion/accountPool/profile/remove" => self.remove_profile(params).await,
            _ => Err(AccountPoolError::InvalidRequest(format!(
                "unsupported method {method}"
            ))),
        }
    }

    /// Chooses the account for a new turn. Selection is sticky: the current
    /// fallback remains active until a higher-priority account's known reset
    /// has elapsed. Exhausted accounts are never probed on every request.
    ///
    /// # Errors
    ///
    /// Returns `Exhausted` when no profile can accept work, or a switching
    /// error when the selected profile cannot be activated.
    pub async fn prepare_for_turn(&self) -> Result<(), AccountPoolError> {
        let _switch = self.switch_lock.lock().await;
        self.capture_current_credentials_locked().await?;
        self.ensure_turn_admitted_locked().await?;
        Ok(())
    }

    async fn ensure_turn_admitted_locked(&self) -> Result<(), AccountPoolError> {
        if self.reconcile_account_selection_locked().await? {
            return Ok(());
        }
        // Rolling usage counters can still report the exhausted window after
        // redemption. Recheck the active account on demand before rejecting.
        let profile_id = self
            .state
            .lock()
            .await
            .blocked_profile_to_recheck(Instant::now())
            .ok_or(AccountPoolError::Exhausted)?;
        let observation = self.refresh_active_profile(&profile_id).await?;
        let admitted = self.commit_profile_observation_locked(observation).await?;
        self.state.lock().await.last_blocked_probe = (!admitted).then(Instant::now);
        if admitted {
            Ok(())
        } else {
            Err(AccountPoolError::Exhausted)
        }
    }

    /// Sends a turn start and retries only when App Server rejected it before
    /// accepting a turn with a confirmed account-usage-limit error.
    ///
    /// # Errors
    ///
    /// Returns an upstream, storage, switching, or pool-exhaustion error.
    pub async fn send_turn_start(&self, request: Value) -> Result<Value, AccountPoolError> {
        let max_attempts = self.state.lock().await.persisted.profiles.len().max(1);
        let mut last_limit_response = None;
        for _ in 0..max_attempts {
            let (response, lease) = match self.send_turn_start_once(request.clone()).await {
                Ok(attempt) => attempt,
                Err(AccountPoolError::Exhausted) => {
                    return Ok(last_limit_response.unwrap_or_else(exhausted_response));
                }
                Err(error) => return Err(error),
            };
            if !self.handle_turn_start_response(&response, &lease).await? {
                return Ok(response);
            }
            last_limit_response = Some(response);
        }
        Ok(last_limit_response.unwrap_or_else(exhausted_response))
    }

    /// Rehydrates one thread in the active App Server before retrying a
    /// thread-scoped mutation that was conclusively rejected because the
    /// runtime had not loaded it.
    /// The response excludes historical turns because Companion already owns
    /// the indexed read projection; App Server only needs the live session.
    ///
    /// # Errors
    ///
    /// Returns an upstream error when the active App Server cannot be reached.
    /// `params` are the dispatcher's `thread/resume` params.
    pub async fn resume_thread_runtime(&self, params: Value) -> Result<Value, AccountPoolError> {
        self.request(json!({
            "id": "thread-mutation-resume",
            "method": "thread/resume",
            "params": params
        }))
        .await
    }

    async fn send_turn_start_once(
        &self,
        request: Value,
    ) -> Result<(Value, AccountLease), AccountPoolError> {
        let _switch = self.switch_lock.lock().await;
        self.capture_current_credentials_locked().await?;
        if !self.reconcile_account_selection_locked().await? {
            return Err(AccountPoolError::Exhausted);
        }
        let lease = self
            .current_lease()
            .await
            .ok_or(AccountPoolError::CredentialsUnavailable)?;
        let response = self.request(request).await?;
        Ok((response, lease))
    }

    /// Marks only confirmed usage-limit failures. Generic 429s, auth errors,
    /// transport failures, and invalid requests must not rotate credentials.
    ///
    /// # Errors
    ///
    /// Returns a storage error when the updated sticky state cannot persist.
    async fn handle_turn_start_response(
        &self,
        response: &Value,
        lease: &AccountLease,
    ) -> Result<bool, AccountPoolError> {
        let Some(message) = response
            .get("error")
            .and_then(|error| error.get("message"))
            .and_then(Value::as_str)
        else {
            return Ok(false);
        };
        if !is_confirmed_usage_limit_error(message) {
            return Ok(false);
        }
        let _switch = self.switch_lock.lock().await;
        self.capture_current_credentials_locked().await?;
        if self.current_lease().await.as_ref() != Some(lease) {
            return Ok(true);
        }
        let report = self.refresh_all_profiles_locked().await?;
        if let Some(error) = report.active_error {
            return Err(AccountPoolError::Upstream(error));
        }
        if matches!(
            report.active_outcome,
            RefreshOutcome::Current {
                blocking: Some(BlockingState::Available) | None
            }
        ) {
            self.mark_lease_exhausted_from_known_limits_locked(lease)
                .await?;
        }
        self.reconcile_refreshed_account_selection_locked(report.recovered_profile_id.as_deref())
            .await?;
        Ok(true)
    }

    async fn list(&self) -> Result<Value, AccountPoolError> {
        let state = self.state.lock().await;
        Ok(public_snapshot(&state.persisted))
    }

    async fn start_add(&self) -> Result<Value, AccountPoolError> {
        let _login = self.login_lock.lock().await;
        if let Some(result) = self
            .state
            .lock()
            .await
            .pending_login
            .as_ref()
            .map(|pending| pending.login_result.clone())
        {
            return Ok(result);
        }
        self.capture_current_credentials().await?;
        let (upstream, mut child, home) = self.spawn_isolated_server(None).await?;
        let mut events = upstream.subscribe_events();
        let mut status = upstream.subscribe_status();
        let response = upstream
            .request(json!({
                "id": "account-pool-add",
                "method": "account/login/start",
                "params": {"type": "chatgptDeviceCode"}
            }))
            .await
            .map_err(|error| AccountPoolError::Upstream(error.to_string()));
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                cleanup_isolated_enrollment(&mut child, &home).await;
                return Err(error);
            }
        };
        if response.get("error").is_some() {
            let error = AccountPoolError::Upstream(rpc_error_message(&response));
            cleanup_isolated_enrollment(&mut child, &home).await;
            return Err(error);
        }
        let result = response.get("result").cloned().unwrap_or(Value::Null);
        let Some(login_id) = result
            .get("loginId")
            .and_then(Value::as_str)
            .map(str::to_owned)
        else {
            cleanup_isolated_enrollment(&mut child, &home).await;
            return Err(AccountPoolError::Upstream("loginId is missing".into()));
        };
        self.state.lock().await.pending_login = Some(PendingLogin {
            login_id: login_id.clone(),
            login_result: result.clone(),
            upstream: upstream.clone(),
            child,
            home,
        });
        let service = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    event = events.recv() => match event {
                        Ok(event) if event.get("method").and_then(Value::as_str) == Some("account/login/completed") => {
                            let params = event.get("params").cloned().unwrap_or(Value::Null);
                            if params.get("loginId").and_then(Value::as_str).is_none_or(|candidate| candidate == login_id) {
                                if let Err(error) = service.complete_isolated_add(&params).await {
                                    warn!(%error, "isolated account enrollment failed to complete");
                                }
                                return;
                            }
                        }
                        Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                        Err(broadcast::error::RecvError::Closed) => {
                            service.fail_isolated_add(&login_id, "isolated App Server closed").await;
                            return;
                        }
                    },
                    changed = status.changed() => {
                        if changed.is_err() || *status.borrow() != ConnectionStatus::Live {
                            service.fail_isolated_add(&login_id, "isolated App Server disconnected").await;
                            return;
                        }
                    }
                }
            }
        });
        Ok(result)
    }

    async fn cancel_add(&self, params: &Value) -> Result<Value, AccountPoolError> {
        let login_id = required_string(params, "loginId")?;
        let _login = self.login_lock.lock().await;
        let mut pending = {
            let mut state = self.state.lock().await;
            let Some(pending) = state.pending_login.take() else {
                return Ok(Value::Null);
            };
            if pending.login_id != login_id {
                state.pending_login = Some(pending);
                return Err(AccountPoolError::InvalidRequest(
                    "account login was not found".into(),
                ));
            }
            pending
        };
        let response = pending
            .upstream
            .request(json!({
                "id": "account-pool-cancel",
                "method": "account/login/cancel",
                "params": {"loginId": login_id}
            }))
            .await;
        cleanup_isolated_enrollment(&mut pending.child, &pending.home).await;
        let response = response.map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
        if response.get("error").is_some() {
            return Err(AccountPoolError::Upstream(rpc_error_message(&response)));
        }
        Ok(response.get("result").cloned().unwrap_or(Value::Null))
    }

    async fn update_profile(&self, params: &Value) -> Result<Value, AccountPoolError> {
        let id = required_string(params, "profileId")?;
        let _switch = self.switch_lock.lock().await;
        let mut state = self.state.lock().await;
        let index = state
            .persisted
            .profiles
            .iter()
            .position(|profile| profile.id == id)
            .ok_or_else(|| AccountPoolError::InvalidRequest("account profile not found".into()))?;
        if let Some(enabled) = params.get("enabled").and_then(Value::as_bool) {
            state.persisted.profiles[index].enabled = enabled;
        }
        if let Some(priority) = params.get("priority").and_then(Value::as_u64) {
            let target = usize::try_from(priority)
                .map_err(|_| AccountPoolError::InvalidRequest("priority is out of range".into()))?
                .min(state.persisted.profiles.len().saturating_sub(1));
            let profile = state.persisted.profiles.remove(index);
            state.persisted.profiles.insert(target, profile);
        }
        normalize_priorities(&mut state.persisted.profiles);
        let persisted = state.persisted.clone();
        drop(state);
        self.persist(&persisted).await?;
        self.emit_updated(&persisted);
        Ok(public_snapshot(&persisted))
    }

    async fn activate_profile(&self, params: &Value) -> Result<Value, AccountPoolError> {
        let id = required_string(params, "profileId")?;
        let _switch = self.switch_lock.lock().await;
        self.capture_current_credentials_locked().await?;
        let should_activate = {
            let state = self.state.lock().await;
            activation_required(&state.persisted, &id)?
        };
        if should_activate {
            self.activate_profile_locked(&id).await?;
            self.reconcile_account_selection_locked().await?;
        }
        self.list().await
    }

    async fn consume_profile_reset_credit(
        &self,
        params: &Value,
    ) -> Result<Value, AccountPoolError> {
        let profile_id = required_string(params, "profileId")?;
        let credit_id = optional_string(params, "creditId")?;
        let _switch = self.switch_lock.lock().await;
        self.capture_current_credentials_unpublished_locked()
            .await?;
        let active = {
            let state = self.state.lock().await;
            if !state
                .persisted
                .profiles
                .iter()
                .any(|profile| profile.id == profile_id)
            {
                return Err(AccountPoolError::InvalidRequest(
                    "account profile not found".into(),
                ));
            }
            state.persisted.active_profile_id.as_deref() == Some(profile_id.as_str())
        };
        let (outcome, observation) = if active {
            self.consume_active_profile_reset_credit(&profile_id, credit_id.as_deref())
                .await?
        } else {
            self.consume_inactive_profile_reset_credit(&profile_id, credit_id.as_deref())
                .await?
        };
        self.commit_profile_observation_locked(observation).await?;
        Ok(json!({
            "outcome": outcome,
            "accountPool": self.list().await?
        }))
    }

    async fn commit_profile_observation_locked(
        &self,
        observation: ProfileObservation,
    ) -> Result<bool, AccountPoolError> {
        if let Some(credentials) = observation.refreshed_credentials.as_deref() {
            write_private_atomic(&self.credential_path(&observation.profile_id), credentials)
                .await?;
        }
        let observed_at = unix_time();
        let mut recovered_profile = None;
        let persisted = {
            let mut state = self.state.lock().await;
            let profile = state
                .persisted
                .profiles
                .iter_mut()
                .find(|profile| profile.id == observation.profile_id)
                .ok_or_else(|| {
                    AccountPoolError::InvalidRequest("account profile not found".into())
                })?;
            let blocking = apply_refreshed_profile_observation(
                profile,
                &observation.account_result,
                observation.rate_snapshot,
                observed_at,
                &mut recovered_profile,
            );
            if profile.active && blocking == Some(BlockingState::Available) {
                state.last_blocked_probe = None;
            }
            state.persisted.clone()
        };
        self.persist(&persisted).await?;
        self.emit_updated(&persisted);
        self.reconcile_refreshed_account_selection_locked(
            recovered_profile.as_ref().map(|(_, id)| id.as_str()),
        )
        .await
    }

    async fn consume_active_profile_reset_credit(
        &self,
        profile_id: &str,
        credit_id: Option<&str>,
    ) -> Result<(String, ProfileObservation), AccountPoolError> {
        let outcome = consume_rate_limit_reset_credit(&self.upstream, credit_id).await?;
        let observation = self.refresh_active_profile(profile_id).await?;
        Ok((outcome, observation))
    }

    async fn consume_inactive_profile_reset_credit(
        &self,
        profile_id: &str,
        credit_id: Option<&str>,
    ) -> Result<(String, ProfileObservation), AccountPoolError> {
        let credentials = fs::read(self.credential_path(profile_id))
            .await
            .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
        let (upstream, mut child, home) = self.spawn_isolated_server(Some(&credentials)).await?;
        let result = async {
            let outcome = consume_rate_limit_reset_credit(&upstream, credit_id).await?;
            let observation = self
                .attach_refreshed_credentials(
                    profile_id,
                    &home.join("auth.json"),
                    read_profile_observation(&upstream, profile_id, None).await,
                )
                .await?;
            Ok((outcome, observation))
        }
        .await;
        cleanup_isolated_enrollment(&mut child, &home).await;
        result
    }

    async fn remove_profile(&self, params: &Value) -> Result<Value, AccountPoolError> {
        let id = required_string(params, "profileId")?;
        let _switch = self.switch_lock.lock().await;
        let mut state = self.state.lock().await;
        if state.persisted.active_profile_id.as_deref() == Some(id.as_str()) {
            return Err(AccountPoolError::InvalidRequest(
                "the active account cannot be removed".into(),
            ));
        }
        let before = state.persisted.profiles.len();
        state.persisted.profiles.retain(|profile| profile.id != id);
        if state.persisted.profiles.len() == before {
            return Err(AccountPoolError::InvalidRequest(
                "account profile not found".into(),
            ));
        }
        normalize_priorities(&mut state.persisted.profiles);
        let persisted = state.persisted.clone();
        drop(state);
        let credential_path = self.credential_path(&id);
        if let Err(error) = fs::remove_file(credential_path).await
            && error.kind() != std::io::ErrorKind::NotFound
        {
            return Err(error.into());
        }
        self.persist(&persisted).await?;
        self.emit_updated(&persisted);
        Ok(public_snapshot(&persisted))
    }

    fn spawn_event_worker(self: &Arc<Self>) {
        let service = self.clone();
        let mut events = self.upstream.subscribe_events();
        tokio::spawn(async move {
            loop {
                match events.recv().await {
                    Ok(event) => service.handle_upstream_event(&event).await,
                    Err(broadcast::error::RecvError::Lagged(skipped)) => {
                        warn!(skipped, "account pool missed App Server events");
                        if let Err(error) = service.refresh_and_reconcile().await {
                            warn!(%error, "account pool refresh after lag failed");
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => return,
                }
            }
        });
    }

    fn spawn_refresh_scheduler(self: &Arc<Self>) {
        let service = self.clone();
        tokio::spawn(async move {
            loop {
                if let Err(error) = service.refresh_and_reconcile().await {
                    warn!(%error, "scheduled account pool refresh failed");
                }
                loop {
                    let delay = service.next_refresh_delay().await;
                    tokio::select! {
                        () = tokio::time::sleep(delay) => break,
                        () = service.refresh_wakeup.notified() => {}
                    }
                }
            }
        });
    }

    async fn next_refresh_delay(&self) -> Duration {
        next_refresh_delay_at(&self.state.lock().await.persisted, unix_time())
    }

    async fn handle_upstream_event(&self, event: &Value) {
        match event.get("method").and_then(Value::as_str) {
            Some("account/chatgptAuthTokens/refresh") => {
                self.handle_external_auth_refresh(event).await;
            }
            Some("account/rateLimits/updated") => {
                if let Err(error) = self.apply_active_rate_limit_update(event).await {
                    warn!(%error, "account pool could not apply rate-limit update");
                }
            }
            Some("error") if is_usage_limit_notification(event) => {
                if let Err(error) = self.refresh_and_reconcile().await {
                    warn!(%error, "account pool could not reconcile usage-limit error");
                }
            }
            _ => {}
        }
    }

    async fn handle_external_auth_refresh(&self, event: &Value) {
        let Some(id) = event.get("id").cloned() else {
            warn!("App Server auth refresh request has no id");
            return;
        };
        let previous_account_id = event
            .pointer("/params/previousAccountId")
            .and_then(Value::as_str);
        let response = match self.refresh_external_auth(previous_account_id).await {
            Ok(result) => json!({"id": id, "result": result}),
            Err(error) => {
                warn!(%error, "Codex account token refresh failed");
                json!({
                    "id": id,
                    "error": {
                        "code": -32042,
                        "message": "Codex account token refresh failed"
                    }
                })
            }
        };
        if let Err(error) = self.upstream.respond(response).await {
            warn!(%error, "Codex account token refresh response was not delivered");
        }
    }

    async fn complete_isolated_add(&self, params: &Value) -> Result<(), AccountPoolError> {
        let _login = self.login_lock.lock().await;
        let login_id = params.get("loginId").and_then(Value::as_str);
        let success = params
            .get("success")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let pending = {
            let mut state = self.state.lock().await;
            let Some(pending) = state.pending_login.take() else {
                return Ok(());
            };
            if login_id.is_some_and(|candidate| candidate != pending.login_id) {
                state.pending_login = Some(pending);
                return Ok(());
            }
            pending
        };
        if !success {
            let mut pending = pending;
            cleanup_isolated_enrollment(&mut pending.child, &pending.home).await;
            let _ = self.events.send(json!({
                "method": "companion/accountPool/loginCompleted",
                "params": {"success": false, "error": params.get("error")}
            }));
            return Ok(());
        }
        let account = pending
            .upstream
            .request(json!({
                "id": "account-pool-enrollment-account-read",
                "method": "account/read",
                "params": {"refreshToken": false}
            }))
            .await
            .ok()
            .and_then(|response| response.get("result").cloned())
            .unwrap_or(Value::Null);
        let rate_limits = pending
            .upstream
            .request(account_rate_limits_read_request(
                "account-pool-enrollment-rate-limits",
            ))
            .await
            .ok()
            .and_then(|response| response.get("result").cloned());
        let auth = read_enrollment_auth(&pending.home).await;
        let completion = match auth {
            Ok(auth) => {
                let _switch = self.switch_lock.lock().await;
                self.store_enrolled_profile_locked(&auth, &account, rate_limits)
                    .await
            }
            Err(error) => Err(AccountPoolError::Storage(error.to_string())),
        };
        let mut pending = pending;
        cleanup_isolated_enrollment(&mut pending.child, &pending.home).await;
        let added_profile_id = completion?;
        let _ = self.events.send(json!({
            "method": "companion/accountPool/loginCompleted",
            "params": {"success": true, "profileId": added_profile_id}
        }));
        Ok(())
    }

    async fn fail_isolated_add(&self, login_id: &str, reason: &str) {
        let _login = self.login_lock.lock().await;
        let pending = {
            let mut state = self.state.lock().await;
            if state
                .pending_login
                .as_ref()
                .is_none_or(|pending| pending.login_id != login_id)
            {
                return;
            }
            state.pending_login.take()
        };
        if let Some(mut pending) = pending {
            cleanup_isolated_enrollment(&mut pending.child, &pending.home).await;
            let _ = self.events.send(json!({
                "method": "companion/accountPool/loginCompleted",
                "params": {"success": false, "error": reason}
            }));
        }
    }

    async fn spawn_isolated_server(
        &self,
        credentials: Option<&[u8]>,
    ) -> Result<(UpstreamHandle, Child, PathBuf), AccountPoolError> {
        let nonce = hex::encode(rand::random::<[u8; 8]>());
        let home = self.enrollment_dir.join(&nonce);
        fs::create_dir_all(&home).await?;
        set_private_directory(&home).await?;
        if let Some(credentials) = credentials {
            write_private_atomic(&home.join("auth.json"), credentials).await?;
        }
        let local_codex = self
            .codex_home
            .parent()
            .map(|home| home.join(".local/bin/codex"))
            .filter(|path| path.is_file());
        let codex_binary = std::env::var_os("CODEX_BINARY")
            .map(PathBuf::from)
            .or(local_codex)
            .unwrap_or_else(|| PathBuf::from("codex"));
        let mut child = Command::new(codex_binary)
            .arg("app-server")
            .arg("--stdio")
            .env("CODEX_HOME", &home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
        let upstream = UpstreamHandle::spawn_stdio(&mut child)
            .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
        if let Err(error) = wait_for_live(&upstream, ENROLLMENT_SERVER_TIMEOUT).await {
            cleanup_isolated_enrollment(&mut child, &home).await;
            return Err(error);
        }
        Ok((upstream, child, home))
    }

    async fn store_enrolled_profile_locked(
        &self,
        auth: &[u8],
        account_result: &Value,
        rate_snapshot: Option<Value>,
    ) -> Result<String, AccountPoolError> {
        let profile_id = profile_id_from_auth(auth)?;
        write_private_atomic(&self.credential_path(&profile_id), auth).await?;
        let mut state = self.state.lock().await;
        if !state
            .persisted
            .profiles
            .iter()
            .any(|profile| profile.id == profile_id)
        {
            let priority = u32::try_from(state.persisted.profiles.len()).unwrap_or(u32::MAX);
            state.persisted.profiles.push(AccountProfile {
                id: profile_id.clone(),
                email: None,
                plan_type: None,
                priority,
                enabled: true,
                active: false,
                exhausted_until: None,
                exhausted_indefinitely: false,
                rate_limits: None,
                rate_limits_updated_at: None,
                rate_limits_error: None,
                last_used_at: None,
            });
        }
        if let Some(profile) = state
            .persisted
            .profiles
            .iter_mut()
            .find(|profile| profile.id == profile_id)
        {
            apply_profile_observation(profile, account_result, rate_snapshot, true, unix_time());
        }
        normalize_priorities(&mut state.persisted.profiles);
        let activate = state.persisted.active_profile_id.is_none();
        let persisted = state.persisted.clone();
        drop(state);
        self.persist(&persisted).await?;
        self.emit_updated(&persisted);
        if activate {
            self.activate_profile_locked(&profile_id).await?;
        }
        Ok(profile_id)
    }

    async fn refresh_and_reconcile(&self) -> Result<(), AccountPoolError> {
        let _switch = self.switch_lock.lock().await;
        let report = self.refresh_all_profiles_locked().await?;
        if let Some(error) = report.active_error.as_deref() {
            warn!(%error, "active Codex account usage refresh failed");
        }
        self.reconcile_refreshed_account_selection_locked(report.recovered_profile_id.as_deref())
            .await?;
        Ok(())
    }

    async fn apply_active_rate_limit_update(&self, event: &Value) -> Result<(), AccountPoolError> {
        let update = event
            .pointer("/params/rateLimits")
            .cloned()
            .ok_or_else(|| {
                AccountPoolError::Upstream("rate-limit update has no snapshot".into())
            })?;
        let _switch = self.switch_lock.lock().await;
        let persisted = {
            let mut state = self.state.lock().await;
            let active_profile_id = state.persisted.active_profile_id.clone();
            let Some(profile) = active_profile_id.as_deref().and_then(|profile_id| {
                state
                    .persisted
                    .profiles
                    .iter_mut()
                    .find(|profile| profile.id == profile_id)
            }) else {
                return Ok(());
            };
            let merged = merge_rate_limit_update(profile.rate_limits.as_ref(), &update);
            let before = profile.clone();
            apply_profile_observation(profile, &Value::Null, Some(merged), false, unix_time());
            (profile != &before).then(|| state.persisted.clone())
        };
        if let Some(persisted) = persisted {
            // The original App Server notification is already projected through
            // the durable sync log. Persist the pool's scheduler state without
            // emitting a second derived event for the same observation.
            self.persist(&persisted).await?;
            self.refresh_wakeup.notify_one();
            self.reconcile_account_selection_locked().await?;
        }
        Ok(())
    }

    async fn refresh_all_profiles_locked(&self) -> Result<PoolRefreshReport, AccountPoolError> {
        let _captured = self
            .capture_current_credentials_unpublished_locked()
            .await?;
        let (active_profile_id, profile_ids) = {
            let state = self.state.lock().await;
            (
                state.persisted.active_profile_id.clone(),
                refresh_profile_ids(&state.persisted),
            )
        };
        let mut observations = Vec::with_capacity(profile_ids.len());
        let mut failures = Vec::new();
        for profile_id in profile_ids {
            let observation = if active_profile_id.as_deref() == Some(profile_id.as_str()) {
                self.refresh_active_profile(&profile_id).await
            } else {
                self.refresh_inactive_profile(&profile_id).await
            };
            match observation {
                Ok(observation) => observations.push(observation),
                Err(error) => {
                    warn!(profile_id, %error, "Codex account usage refresh failed");
                    failures.push((profile_id, refresh_error_message(&error)));
                }
            }
        }

        let committed_observations = self
            .commit_refreshed_credentials(observations, &mut failures)
            .await;

        let observed_at = unix_time();
        let mut active_outcome = if active_profile_id.is_some() {
            RefreshOutcome::Stale
        } else {
            RefreshOutcome::NoActive
        };
        let mut active_error = None;
        let mut recovered_profile: Option<(u32, String)> = None;
        let persisted = {
            let mut state = self.state.lock().await;
            let before = state.persisted.clone();
            for observation in committed_observations {
                let Some(profile) = state
                    .persisted
                    .profiles
                    .iter_mut()
                    .find(|profile| profile.id == observation.profile_id)
                else {
                    continue;
                };
                let blocking = apply_refreshed_profile_observation(
                    profile,
                    &observation.account_result,
                    observation.rate_snapshot,
                    observed_at,
                    &mut recovered_profile,
                );
                if active_profile_id.as_deref() == Some(observation.profile_id.as_str()) {
                    active_outcome = RefreshOutcome::Current { blocking };
                }
            }
            for (profile_id, error) in failures {
                if let Some(profile) = state
                    .persisted
                    .profiles
                    .iter_mut()
                    .find(|profile| profile.id == profile_id)
                {
                    mark_profile_refresh_failed(profile, &error);
                }
                if active_profile_id.as_deref() == Some(profile_id.as_str()) {
                    active_error = Some(error);
                }
            }
            (state.persisted != before).then(|| state.persisted.clone())
        };
        if let Some(persisted) = persisted {
            self.persist(&persisted).await?;
            self.emit_updated(&persisted);
        }
        Ok(PoolRefreshReport {
            active_outcome,
            active_error,
            recovered_profile_id: recovered_profile.map(|(_, profile_id)| profile_id),
        })
    }

    async fn commit_refreshed_credentials(
        &self,
        observations: Vec<ProfileObservation>,
        failures: &mut Vec<(String, String)>,
    ) -> Vec<ProfileObservation> {
        let mut committed = Vec::with_capacity(observations.len());
        for observation in observations {
            if let Some(credentials) = observation.refreshed_credentials.as_deref()
                && let Err(error) = write_private_atomic(
                    &self.credential_path(&observation.profile_id),
                    credentials,
                )
                .await
            {
                failures.push((observation.profile_id, refresh_error_message(&error)));
                continue;
            }
            committed.push(observation);
        }
        committed
    }

    async fn refresh_inactive_profile(
        &self,
        profile_id: &str,
    ) -> Result<ProfileObservation, AccountPoolError> {
        let credentials = fs::read(self.credential_path(profile_id))
            .await
            .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
        let (upstream, mut child, home) = self.spawn_isolated_server(Some(&credentials)).await?;
        let observation = self
            .attach_refreshed_credentials(
                profile_id,
                &home.join("auth.json"),
                read_profile_observation(&upstream, profile_id, None).await,
            )
            .await;
        cleanup_isolated_enrollment(&mut child, &home).await;
        observation
    }

    async fn refresh_active_profile(
        &self,
        profile_id: &str,
    ) -> Result<ProfileObservation, AccountPoolError> {
        self.attach_refreshed_credentials(
            profile_id,
            &self.codex_home.join("auth.json"),
            read_profile_observation(&self.upstream, profile_id, None).await,
        )
        .await
    }

    async fn attach_refreshed_credentials(
        &self,
        profile_id: &str,
        auth_path: &Path,
        observation: Result<ProfileObservation, AccountPoolError>,
    ) -> Result<ProfileObservation, AccountPoolError> {
        let refreshed_credentials = fs::read(auth_path)
            .await
            .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
        let refreshed_profile_id = profile_id_from_auth(&refreshed_credentials)?;
        if refreshed_profile_id != profile_id {
            return Err(AccountPoolError::Storage(
                "App Server changed account identity during refresh".into(),
            ));
        }
        match observation {
            Ok(mut observation) => {
                observation.refreshed_credentials = Some(refreshed_credentials);
                Ok(observation)
            }
            Err(error) => {
                write_private_atomic(&self.credential_path(profile_id), &refreshed_credentials)
                    .await?;
                Err(error)
            }
        }
    }

    async fn mark_lease_exhausted_from_known_limits_locked(
        &self,
        lease: &AccountLease,
    ) -> Result<(), AccountPoolError> {
        let mut state = self.state.lock().await;
        if active_lease(&state).as_ref() != Some(lease) {
            return Ok(());
        }
        let Some(profile) = state
            .persisted
            .profiles
            .iter_mut()
            .find(|profile| profile.id == lease.profile_id)
        else {
            return Ok(());
        };
        let known_reset = profile.rate_limits.as_ref().and_then(|limits| {
            let snapshot = limits.get("rateLimits").unwrap_or(limits);
            latest_reset(snapshot)
        });
        profile.exhausted_until = known_reset;
        profile.exhausted_indefinitely = known_reset.is_none();
        let persisted = state.persisted.clone();
        drop(state);
        self.persist(&persisted).await?;
        self.emit_updated(&persisted);
        Ok(())
    }

    async fn current_lease(&self) -> Option<AccountLease> {
        active_lease(&*self.state.lock().await)
    }

    async fn reconcile_account_selection_locked(&self) -> Result<bool, AccountPoolError> {
        self.reconcile_account_selection_with_recovered_profile_locked(None)
            .await
    }

    async fn reconcile_refreshed_account_selection_locked(
        &self,
        recovered_profile_id: Option<&str>,
    ) -> Result<bool, AccountPoolError> {
        self.reconcile_account_selection_with_recovered_profile_locked(recovered_profile_id)
            .await
    }

    async fn reconcile_account_selection_with_recovered_profile_locked(
        &self,
        recovered_profile_id: Option<&str>,
    ) -> Result<bool, AccountPoolError> {
        let attempts = self.state.lock().await.persisted.profiles.len().max(1);
        for attempt in 0..attempts {
            let (active, target) = {
                let state = self.state.lock().await;
                (
                    state.persisted.active_profile_id.clone(),
                    select_profile_after_refresh(
                        &state.persisted,
                        unix_time(),
                        (attempt == 0).then_some(recovered_profile_id).flatten(),
                    ),
                )
            };
            let Some(target) = target else {
                return Ok(false);
            };
            if active.as_deref() == Some(target.as_str()) {
                return Ok(true);
            }
            self.activate_profile_locked(&target).await?;
            let _ = self.events.send(json!({
                "method": "companion/accountPool/fallbackActivated",
                "params": {
                    "fromProfileId": active,
                    "profileId": target,
                    "reason": "accountSelectionPolicy"
                }
            }));
        }
        Ok(select_profile(&self.state.lock().await.persisted, unix_time()).is_some())
    }

    async fn capture_current_credentials(&self) -> Result<(), AccountPoolError> {
        let _switch = self.switch_lock.lock().await;
        self.capture_current_credentials_locked().await
    }

    async fn capture_current_credentials_locked(&self) -> Result<(), AccountPoolError> {
        let persisted = self
            .capture_current_credentials_unpublished_locked()
            .await?;
        if let Some(persisted) = persisted {
            self.persist(&persisted).await?;
            self.emit_updated(&persisted);
        }
        Ok(())
    }

    async fn capture_current_credentials_unpublished_locked(
        &self,
    ) -> Result<Option<PersistedAccountPool>, AccountPoolError> {
        let auth_path = self.codex_home.join("auth.json");
        let auth = match fs::read(&auth_path).await {
            Ok(auth) => auth,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let profile_id = profile_id_from_auth(&auth)?;
        write_private_atomic(&self.credential_path(&profile_id), &auth).await?;
        let mut state = self.state.lock().await;
        let before = state.persisted.clone();
        let was_empty = state.persisted.profiles.is_empty();
        if !state
            .persisted
            .profiles
            .iter()
            .any(|profile| profile.id == profile_id)
        {
            let priority = u32::try_from(state.persisted.profiles.len()).unwrap_or(u32::MAX);
            state.persisted.profiles.push(AccountProfile {
                id: profile_id.clone(),
                email: None,
                plan_type: None,
                priority,
                enabled: true,
                active: true,
                exhausted_until: None,
                exhausted_indefinitely: false,
                rate_limits: None,
                rate_limits_updated_at: None,
                rate_limits_error: None,
                last_used_at: Some(unix_time()),
            });
        }
        set_active_profile(&mut state, &profile_id);
        if was_empty {
            normalize_priorities(&mut state.persisted.profiles);
        }
        Ok((state.persisted != before).then(|| state.persisted.clone()))
    }

    async fn activate_profile_locked(&self, profile_id: &str) -> Result<(), AccountPoolError> {
        let credentials = fs::read(self.credential_path(profile_id))
            .await
            .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
        let current_auth = self.codex_home.join("auth.json");
        let previous_credentials = fs::read(&current_auth).await?;
        let plan_type = self
            .state
            .lock()
            .await
            .persisted
            .profiles
            .iter()
            .find(|profile| profile.id == profile_id)
            .and_then(|profile| profile.plan_type.clone());
        self.login_with_credentials(&credentials, plan_type.as_deref())
            .await?;
        if let Err(error) = write_private_atomic(&current_auth, &credentials).await {
            let previous_plan_type = self.plan_type_for_credentials(&previous_credentials).await;
            let rollback = self
                .login_with_credentials(&previous_credentials, previous_plan_type.as_deref())
                .await
                .err();
            return Err(AccountPoolError::Storage(match rollback {
                Some(rollback) => {
                    format!("{error}; in-memory credential rollback also failed: {rollback}")
                }
                None => error.to_string(),
            }));
        }
        let observation = read_profile_observation(&self.upstream, profile_id, None).await;
        let observed_at = unix_time();
        let mut state = self.state.lock().await;
        set_active_profile(&mut state, profile_id);
        if let Some(profile) = state
            .persisted
            .profiles
            .iter_mut()
            .find(|profile| profile.id == profile_id)
        {
            profile.last_used_at = Some(unix_time());
            profile.exhausted_until = None;
            profile.exhausted_indefinitely = false;
            match &observation {
                Ok(observation) => {
                    apply_profile_observation(
                        profile,
                        &observation.account_result,
                        Some(observation.rate_snapshot.clone()),
                        true,
                        observed_at,
                    );
                }
                Err(error) => {
                    mark_profile_refresh_failed(profile, &refresh_error_message(error));
                }
            }
        }
        let persisted = state.persisted.clone();
        drop(state);
        self.persist(&persisted).await?;
        self.emit_updated(&persisted);
        info!(profile_id, "activated Codex account profile");
        if let Err(error) = observation {
            warn!(profile_id, %error, "activated account usage remains stale");
        }
        Ok(())
    }

    async fn login_with_credentials(
        &self,
        credentials: &[u8],
        plan_type: Option<&str>,
    ) -> Result<(), AccountPoolError> {
        let response = self
            .request(external_login_request(credentials, plan_type)?)
            .await?;
        if response.get("error").is_some() {
            return Err(AccountPoolError::Upstream(rpc_error_message(&response)));
        }
        Ok(())
    }

    async fn plan_type_for_credentials(&self, credentials: &[u8]) -> Option<String> {
        let profile_id = profile_id_from_auth(credentials).ok()?;
        self.state
            .lock()
            .await
            .persisted
            .profiles
            .iter()
            .find(|profile| profile.id == profile_id)
            .and_then(|profile| profile.plan_type.clone())
    }

    async fn refresh_external_auth(
        &self,
        previous_account_id: Option<&str>,
    ) -> Result<Value, AccountPoolError> {
        let profiles = self.state.lock().await.persisted.profiles.clone();
        let mut selected = None;
        for profile in profiles {
            let path = self.credential_path(&profile.id);
            let bytes = match fs::read(&path).await {
                Ok(bytes) => bytes,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error.into()),
            };
            let auth: Value = serde_json::from_slice(&bytes).map_err(|error| {
                AccountPoolError::Storage(format!("invalid stored credentials: {error}"))
            })?;
            let account_id = auth.pointer("/tokens/account_id").and_then(Value::as_str);
            if previous_account_id.is_none_or(|expected| account_id == Some(expected)) {
                selected = Some((profile, path, auth));
                break;
            }
        }
        let (profile, path, mut auth) = selected.ok_or(AccountPoolError::CredentialsUnavailable)?;
        let refresh_token = auth
            .pointer("/tokens/refresh_token")
            .and_then(Value::as_str)
            .ok_or(AccountPoolError::CredentialsUnavailable)?
            .to_owned();
        let endpoint = std::env::var("CODEX_REFRESH_TOKEN_URL_OVERRIDE")
            .unwrap_or_else(|_| CHATGPT_TOKEN_ENDPOINT.to_owned());
        let client_id = std::env::var("CODEX_OAUTH_CLIENT_ID_OVERRIDE")
            .unwrap_or_else(|_| CODEX_OAUTH_CLIENT_ID.to_owned());
        let response = self
            .http
            .post(endpoint)
            .json(&json!({
                "client_id": client_id,
                "grant_type": "refresh_token",
                "refresh_token": refresh_token
            }))
            .send()
            .await
            .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
        let status = response.status();
        let refreshed: Value = response
            .json()
            .await
            .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
        if !status.is_success() {
            return Err(AccountPoolError::Upstream(format!(
                "token endpoint returned HTTP {}",
                status.as_u16()
            )));
        }
        let access_token = refreshed
            .get("access_token")
            .and_then(Value::as_str)
            .ok_or_else(|| AccountPoolError::Upstream("token response has no access token".into()))?
            .to_owned();
        let tokens = auth
            .get_mut("tokens")
            .and_then(Value::as_object_mut)
            .ok_or(AccountPoolError::CredentialsUnavailable)?;
        tokens.insert("access_token".into(), Value::String(access_token.clone()));
        if let Some(refresh_token) = refreshed.get("refresh_token").and_then(Value::as_str) {
            tokens.insert(
                "refresh_token".into(),
                Value::String(refresh_token.to_owned()),
            );
        }
        if let Some(id_token) = refreshed.get("id_token").and_then(Value::as_str) {
            tokens.insert("id_token".into(), Value::String(id_token.to_owned()));
        }
        let account_id = tokens
            .get("account_id")
            .and_then(Value::as_str)
            .ok_or(AccountPoolError::CredentialsUnavailable)?
            .to_owned();
        let encoded = serde_json::to_vec_pretty(&auth)
            .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
        write_private_atomic(&path, &encoded).await?;
        if self
            .state
            .lock()
            .await
            .persisted
            .active_profile_id
            .as_deref()
            == Some(profile.id.as_str())
        {
            write_private_atomic(&self.codex_home.join("auth.json"), &encoded).await?;
        }
        Ok(json!({
            "accessToken": access_token,
            "chatgptAccountId": account_id,
            "chatgptPlanType": profile.plan_type
        }))
    }

    async fn request(&self, request: Value) -> Result<Value, AccountPoolError> {
        // A local timeout cannot prove that App Server rejected turn/start: it
        // may accept the request after this future is dropped. Let the caller's
        // durable delivery timeout classify that outcome as uncertain instead
        // of converting it into a definite RPC rejection that invites a retry.
        self.upstream
            .request(request)
            .await
            .map_err(|error| AccountPoolError::Upstream(error.to_string()))
    }

    async fn persist(&self, state: &PersistedAccountPool) -> Result<(), AccountPoolError> {
        let bytes = serde_json::to_vec_pretty(state)
            .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
        write_private_atomic(&self.state_path, &bytes).await
    }

    fn credential_path(&self, profile_id: &str) -> PathBuf {
        self.credentials_dir.join(format!("{profile_id}.json"))
    }

    fn emit_updated(&self, state: &PersistedAccountPool) {
        let _ = self.events.send(json!({
            "method": "companion/accountPool/updated",
            "params": public_snapshot(state)
        }));
        self.refresh_wakeup.notify_one();
    }
}

async fn read_profile_observation(
    upstream: &UpstreamHandle,
    profile_id: &str,
    refreshed_credentials: Option<Vec<u8>>,
) -> Result<ProfileObservation, AccountPoolError> {
    let account = timeout(
        ACCOUNT_PROFILE_REFRESH_TIMEOUT,
        upstream.request(json!({
            "id": format!("account-pool-account-read-{profile_id}"),
            "method": "account/read",
            "params": {"refreshToken": false}
        })),
    )
    .await
    .map_err(|_| AccountPoolError::Upstream("account refresh timed out".into()))?
    .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
    if account.get("error").is_some() {
        return Err(AccountPoolError::Upstream(rpc_error_message(&account)));
    }
    let rate_limits = timeout(
        ACCOUNT_PROFILE_REFRESH_TIMEOUT,
        upstream.request(account_rate_limits_read_request(&format!(
            "account-pool-rate-limits-{profile_id}"
        ))),
    )
    .await
    .map_err(|_| AccountPoolError::Upstream("rate-limit refresh timed out".into()))?
    .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
    if rate_limits.get("error").is_some() {
        return Err(AccountPoolError::Upstream(rpc_error_message(&rate_limits)));
    }
    let rate_snapshot = rate_limits
        .get("result")
        .cloned()
        .ok_or_else(|| AccountPoolError::Upstream("rate-limit result is missing".into()))?;
    Ok(ProfileObservation {
        profile_id: profile_id.to_owned(),
        account_result: account.get("result").cloned().unwrap_or(Value::Null),
        rate_snapshot,
        refreshed_credentials,
    })
}

fn account_rate_limits_read_request(id: &str) -> Value {
    json!({
        "id": id,
        "method": "account/rateLimits/read",
        "params": {"excludeResetCreditDetails": false}
    })
}

fn refresh_profile_ids(state: &PersistedAccountPool) -> Vec<String> {
    state
        .profiles
        .iter()
        .map(|profile| profile.id.clone())
        .collect()
}

async fn consume_rate_limit_reset_credit(
    upstream: &UpstreamHandle,
    credit_id: Option<&str>,
) -> Result<String, AccountPoolError> {
    let nonce = hex::encode(rand::random::<[u8; 16]>());
    let response = upstream
        .request(reset_credit_consume_request(
            credit_id,
            &format!("account-pool-reset-credit-{nonce}"),
            &format!("codewide-{nonce}"),
        ))
        .await
        .map_err(|error| AccountPoolError::Upstream(error.to_string()))?;
    if response.get("error").is_some() {
        return Err(AccountPoolError::Upstream(rpc_error_message(&response)));
    }
    let outcome = response
        .pointer("/result/outcome")
        .and_then(Value::as_str)
        .filter(|outcome| {
            matches!(
                *outcome,
                "reset" | "nothingToReset" | "noCredit" | "alreadyRedeemed"
            )
        })
        .ok_or_else(|| {
            AccountPoolError::Upstream("reset-credit result has an invalid outcome".into())
        })?;
    Ok(outcome.to_owned())
}

fn reset_credit_consume_request(
    credit_id: Option<&str>,
    request_id: &str,
    idempotency_key: &str,
) -> Value {
    json!({
        "id": request_id,
        "method": "account/rateLimitResetCredit/consume",
        "params": {
            "idempotencyKey": idempotency_key,
            "creditId": credit_id
        }
    })
}

fn refresh_error_message(error: &AccountPoolError) -> String {
    error.to_string().chars().take(500).collect()
}

fn active_lease(state: &RuntimeState) -> Option<AccountLease> {
    state
        .persisted
        .active_profile_id
        .as_ref()
        .map(|profile_id| AccountLease {
            profile_id: profile_id.clone(),
            epoch: state.account_epoch,
        })
}

fn set_active_profile(state: &mut RuntimeState, profile_id: &str) {
    if state.persisted.active_profile_id.as_deref() != Some(profile_id) {
        state.account_epoch = state.account_epoch.wrapping_add(1);
        state.last_blocked_probe = None;
    }
    state.persisted.active_profile_id = Some(profile_id.to_owned());
    for profile in &mut state.persisted.profiles {
        profile.active = profile.id == profile_id;
    }
}

fn apply_profile_observation(
    profile: &mut AccountProfile,
    result: &Value,
    rate_snapshot: Option<Value>,
    authoritative: bool,
    observed_at: i64,
) -> Option<BlockingState> {
    let account = result.get("account");
    profile.email = account
        .and_then(|account| account.get("email"))
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| profile.email.clone());
    profile.plan_type = account
        .and_then(|account| account.get("planType"))
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| profile.plan_type.clone());
    let snapshot = rate_snapshot?;
    let normalized = normalize_rate_limits(snapshot);
    let limit_snapshot = normalized.get("rateLimits").unwrap_or(&normalized);
    let permission = normalized.get("ordinaryUsageAllowed");
    let had_block = profile.exhausted_indefinitely || profile.exhausted_until.is_some();
    // Only a full authenticated read carries a current permission. A rolling
    // event merges counters into the previous snapshot, including its old flag.
    let blocking = match (authoritative, permission) {
        (true, Some(Value::Bool(true))) => BlockingState::Available,
        (true, Some(Value::Bool(false))) => BlockingState::Indefinite,
        (true, Some(_)) if had_block => BlockingState::Indefinite,
        (false, Some(_)) if profile.exhausted_indefinitely => BlockingState::Indefinite,
        // A progress notification can describe the window preceding a reset.
        // When the last verified grant is still active, only an explicit
        // limit signal can revoke it; the percentage remains display data.
        (false, Some(Value::Bool(true))) if !had_block => blocking_state(limit_snapshot, false),
        _ => blocking_state(limit_snapshot, true),
    };
    // Older App Servers only report quota windows, including in rolling updates.
    let can_clear = authoritative || permission.is_none();
    profile.rate_limits = Some(normalized);
    profile.rate_limits_updated_at = Some(observed_at);
    profile.rate_limits_error = None;
    match blocking {
        BlockingState::Until(reset) => {
            profile.exhausted_until = Some(reset);
            profile.exhausted_indefinitely = false;
        }
        BlockingState::Indefinite => {
            profile.exhausted_until = None;
            profile.exhausted_indefinitely = true;
        }
        BlockingState::Available if can_clear => {
            profile.exhausted_until = None;
            profile.exhausted_indefinitely = false;
        }
        BlockingState::Available => {}
    }
    Some(blocking)
}

fn apply_refreshed_profile_observation(
    profile: &mut AccountProfile,
    account_result: &Value,
    rate_snapshot: Value,
    observed_at: i64,
    recovered_profile: &mut Option<(u32, String)>,
) -> Option<BlockingState> {
    let was_exhausted = profile.exhausted_until.is_some() || profile.exhausted_indefinitely;
    let blocking = apply_profile_observation(
        profile,
        account_result,
        Some(rate_snapshot),
        true,
        observed_at,
    );
    if was_exhausted && blocking == Some(BlockingState::Available) {
        let candidate = (profile.priority, profile.id.clone());
        if recovered_profile
            .as_ref()
            .is_none_or(|current| candidate.0 < current.0)
        {
            *recovered_profile = Some(candidate);
        }
    }
    blocking
}

fn mark_profile_refresh_failed(profile: &mut AccountProfile, error: &str) {
    profile.rate_limits_error = Some(error.chars().take(500).collect());
}

fn normalize_rate_limits(snapshot: Value) -> Value {
    if snapshot.get("rateLimits").is_some() {
        snapshot
    } else {
        json!({
            "rateLimits": snapshot,
            "rateLimitsByLimitId": null,
            "rateLimitResetCredits": null
        })
    }
}

fn merge_rate_limit_update(previous: Option<&Value>, update: &Value) -> Value {
    let mut merged = previous
        .cloned()
        .unwrap_or_else(|| normalize_rate_limits(update.clone()));
    if let Some(current) = merged.get_mut("rateLimits") {
        merge_available_json(current, update);
    } else {
        merge_available_json(&mut merged, update);
    }
    merged
}

fn merge_available_json(current: &mut Value, update: &Value) {
    if update.is_null() {
        return;
    }
    match (current, update) {
        (Value::Object(current), Value::Object(update)) => {
            for (key, value) in update {
                if value.is_null() {
                    continue;
                }
                match current.get_mut(key) {
                    Some(previous) => merge_available_json(previous, value),
                    None => {
                        current.insert(key.clone(), value.clone());
                    }
                }
            }
        }
        (current, update) => *current = update.clone(),
    }
}

fn select_profile(state: &PersistedAccountPool, now: i64) -> Option<String> {
    let active = state
        .active_profile_id
        .as_ref()
        .and_then(|id| state.profiles.iter().find(|profile| &profile.id == id));
    if let Some(active) = active
        && active.eligible_at(now)
    {
        let reset_primary = state
            .profiles
            .iter()
            .filter(|profile| profile.priority < active.priority)
            .filter(|profile| profile.enabled && !profile.exhausted_indefinitely)
            .filter(|profile| profile.exhausted_until.is_some_and(|reset| reset <= now))
            .min_by_key(|profile| profile.priority);
        return Some(reset_primary.map_or_else(|| active.id.clone(), |profile| profile.id.clone()));
    }
    state
        .profiles
        .iter()
        .filter(|profile| profile.eligible_at(now))
        .min_by_key(|profile| profile.priority)
        .map(|profile| profile.id.clone())
}

fn select_profile_after_refresh(
    state: &PersistedAccountPool,
    now: i64,
    recovered_profile_id: Option<&str>,
) -> Option<String> {
    let recovered = recovered_profile_id.and_then(|profile_id| {
        state
            .profiles
            .iter()
            .find(|profile| profile.id == profile_id && profile.eligible_at(now))
    });
    let active = state.active_profile_id.as_ref().and_then(|profile_id| {
        state
            .profiles
            .iter()
            .find(|profile| &profile.id == profile_id)
    });
    if let (Some(active), Some(recovered)) = (active, recovered)
        && active.eligible_at(now)
        && recovered.priority < active.priority
    {
        return Some(recovered.id.clone());
    }
    select_profile(state, now)
}

fn activation_required(
    state: &PersistedAccountPool,
    profile_id: &str,
) -> Result<bool, AccountPoolError> {
    let profile = state
        .profiles
        .iter()
        .find(|profile| profile.id == profile_id)
        .ok_or_else(|| AccountPoolError::InvalidRequest("account profile not found".into()))?;
    if !profile.enabled {
        return Err(AccountPoolError::InvalidRequest(
            "a disabled account cannot be activated".into(),
        ));
    }
    Ok(state.active_profile_id.as_deref() != Some(profile_id))
}

impl AccountPoolError {
    #[must_use]
    pub fn is_retryable(&self) -> bool {
        matches!(
            self,
            Self::Storage(_) | Self::Upstream(_) | Self::Restart(_)
        )
    }
}

fn blocking_state(snapshot: &Value, count_saturated_windows: bool) -> BlockingState {
    let reached = snapshot
        .get("rateLimitReachedType")
        .is_some_and(|value| !value.is_null())
        || snapshot
            .get("spendControlReached")
            .and_then(Value::as_bool)
            .unwrap_or(false);
    let mut resets = ["primary", "secondary"]
        .into_iter()
        .filter_map(|key| snapshot.get(key))
        .filter(|window| {
            reached
                || count_saturated_windows
                    && window
                        .get("usedPercent")
                        .and_then(Value::as_i64)
                        .is_some_and(|used| used >= 100)
        })
        .filter_map(|window| window.get("resetsAt").and_then(Value::as_i64))
        .collect::<Vec<_>>();
    if let Some(individual) = snapshot.get("individualLimit")
        && individual.get("remainingPercent").and_then(Value::as_i64) == Some(0)
        && let Some(reset) = individual.get("resetsAt").and_then(Value::as_i64)
    {
        resets.push(reset);
    }
    if let Some(reset) = resets.into_iter().max() {
        BlockingState::Until(reset)
    } else if reached {
        BlockingState::Indefinite
    } else {
        BlockingState::Available
    }
}

fn latest_reset(snapshot: &Value) -> Option<i64> {
    ["primary", "secondary"]
        .into_iter()
        .filter_map(|key| snapshot.get(key))
        .filter_map(|window| window.get("resetsAt").and_then(Value::as_i64))
        .chain(
            snapshot
                .get("individualLimit")
                .and_then(|limit| limit.get("resetsAt"))
                .and_then(Value::as_i64),
        )
        .max()
}

fn earliest_reset(snapshot: &Value) -> Option<i64> {
    ["primary", "secondary"]
        .into_iter()
        .filter_map(|key| snapshot.get(key))
        .filter_map(|window| window.get("resetsAt").and_then(Value::as_i64))
        .chain(
            snapshot
                .get("individualLimit")
                .and_then(|limit| limit.get("resetsAt"))
                .and_then(Value::as_i64),
        )
        .min()
}

fn next_refresh_delay_at(state: &PersistedAccountPool, now: i64) -> Duration {
    if state
        .profiles
        .iter()
        .any(|profile| profile.enabled && profile.rate_limits_error.is_some())
    {
        return ACCOUNT_POOL_REFRESH_RETRY;
    }
    let next_reset = state
        .profiles
        .iter()
        .filter(|profile| profile.enabled)
        .filter_map(|profile| profile.rate_limits.as_ref())
        .filter_map(|limits| earliest_reset(limits.get("rateLimits").unwrap_or(limits)))
        .min();
    let Some(next_reset) = next_reset else {
        return ACCOUNT_POOL_REFRESH_INTERVAL;
    };
    let seconds = next_reset.saturating_sub(now);
    if seconds <= 0 {
        return ACCOUNT_POOL_REFRESH_RETRY;
    }
    Duration::from_secs(u64::try_from(seconds).unwrap_or(u64::MAX))
        .saturating_add(ACCOUNT_POOL_RESET_JITTER)
        .min(ACCOUNT_POOL_REFRESH_INTERVAL)
}

fn is_confirmed_usage_limit_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    [
        "you've hit your usage limit",
        "you have hit your usage limit",
        "usage limit reached",
        "quota exceeded",
        "credits depleted",
    ]
    .into_iter()
    .any(|needle| lower.contains(needle))
}

fn is_usage_limit_notification(event: &Value) -> bool {
    event
        .pointer("/params/error/codexErrorInfo")
        .and_then(Value::as_str)
        == Some("usageLimitExceeded")
}

fn public_snapshot(state: &PersistedAccountPool) -> Value {
    let next_reset_at = state
        .profiles
        .iter()
        .filter_map(|profile| profile.exhausted_until)
        .min();
    json!({
        "activeProfileId": state.active_profile_id,
        "profiles": state.profiles,
        "nextResetAt": next_reset_at,
        "allExhausted": select_profile(state, unix_time()).is_none()
    })
}

fn normalize_priorities(profiles: &mut [AccountProfile]) {
    profiles.sort_by_key(|profile| profile.priority);
    for (priority, profile) in profiles.iter_mut().enumerate() {
        profile.priority = u32::try_from(priority).unwrap_or(u32::MAX);
    }
}

fn profile_id_from_auth(auth: &[u8]) -> Result<String, AccountPoolError> {
    let parsed: Value = serde_json::from_slice(auth)
        .map_err(|error| AccountPoolError::Storage(format!("invalid auth.json: {error}")))?;
    let identity = parsed
        .get("tokens")
        .and_then(|tokens| tokens.get("account_id"))
        .and_then(Value::as_str)
        .or_else(|| parsed.get("OPENAI_API_KEY").and_then(Value::as_str))
        .ok_or(AccountPoolError::CredentialsUnavailable)?;
    Ok(format!(
        "acct-{}",
        &blake3::hash(identity.as_bytes()).to_hex()[..16]
    ))
}

fn external_login_request(
    credentials: &[u8],
    plan_type: Option<&str>,
) -> Result<Value, AccountPoolError> {
    let auth: Value = serde_json::from_slice(credentials)
        .map_err(|error| AccountPoolError::Storage(format!("invalid credentials: {error}")))?;
    let tokens = auth
        .get("tokens")
        .ok_or(AccountPoolError::CredentialsUnavailable)?;
    let access_token = tokens
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or(AccountPoolError::CredentialsUnavailable)?;
    let account_id = tokens
        .get("account_id")
        .and_then(Value::as_str)
        .ok_or(AccountPoolError::CredentialsUnavailable)?;
    Ok(json!({
        "id": "account-pool-activate",
        "method": "account/login/start",
        "params": {
            "type": "chatgptAuthTokens",
            "accessToken": access_token,
            "chatgptAccountId": account_id,
            "chatgptPlanType": plan_type
        }
    }))
}

async fn load_state(path: &Path) -> Result<PersistedAccountPool, AccountPoolError> {
    let bytes = match fs::read(path).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(PersistedAccountPool::default());
        }
        Err(error) => return Err(error.into()),
    };
    let state: PersistedAccountPool = serde_json::from_slice(&bytes)
        .map_err(|error| AccountPoolError::Storage(error.to_string()))?;
    if state.version != STATE_VERSION {
        return Err(AccountPoolError::Storage(format!(
            "unsupported account pool state version {}",
            state.version
        )));
    }
    Ok(state)
}

async fn write_private_atomic(path: &Path, bytes: &[u8]) -> Result<(), AccountPoolError> {
    let parent = path
        .parent()
        .ok_or_else(|| AccountPoolError::Storage("state path has no parent".into()))?;
    fs::create_dir_all(parent).await?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AccountPoolError::Storage("state filename is invalid".into()))?;
    let temporary = parent.join(format!(".{name}.tmp"));
    #[cfg(unix)]
    let mut file = {
        fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temporary)
            .await?
    };
    #[cfg(not(unix))]
    let mut file = fs::File::create(&temporary).await?;
    file.write_all(bytes).await?;
    file.sync_all().await?;
    drop(file);
    fs::rename(&temporary, path).await?;
    Ok(())
}

async fn cleanup_isolated_enrollment(child: &mut Child, home: &Path) {
    if let Err(error) = child.kill().await
        && error.kind() != std::io::ErrorKind::InvalidInput
    {
        warn!(%error, "isolated account enrollment process did not stop cleanly");
    }
    if let Err(error) = fs::remove_dir_all(home).await
        && error.kind() != std::io::ErrorKind::NotFound
    {
        warn!(%error, path = %home.display(), "isolated account enrollment home cleanup failed");
    }
}

async fn read_enrollment_auth(home: &Path) -> Result<Vec<u8>, std::io::Error> {
    let path = home.join("auth.json");
    let deadline = Instant::now() + ENROLLMENT_AUTH_WRITE_TIMEOUT;
    loop {
        match fs::read(&path).await {
            Ok(auth) => return Ok(auth),
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound && Instant::now() < deadline =>
            {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            Err(error) => return Err(error),
        }
    }
}

async fn clear_stale_enrollment_homes(root: &Path) -> Result<(), AccountPoolError> {
    let mut entries = fs::read_dir(root).await?;
    while let Some(entry) = entries.next_entry().await? {
        let metadata = entry.file_type().await?;
        if metadata.is_dir() {
            fs::remove_dir_all(entry.path()).await?;
        } else {
            fs::remove_file(entry.path()).await?;
        }
    }
    Ok(())
}

async fn set_private_directory(path: &Path) -> Result<(), AccountPoolError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).await?;
    }
    Ok(())
}

async fn wait_for_live(
    upstream: &UpstreamHandle,
    duration: Duration,
) -> Result<(), AccountPoolError> {
    let deadline = Instant::now() + duration;
    let mut status = upstream.subscribe_status();
    loop {
        if *status.borrow() == ConnectionStatus::Live {
            return Ok(());
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(AccountPoolError::Upstream(
                "timed out waiting for App Server".into(),
            ));
        }
        timeout(remaining, status.changed())
            .await
            .map_err(|_| AccountPoolError::Upstream("timed out waiting for App Server".into()))?
            .map_err(|_| AccountPoolError::Upstream("status channel closed".into()))?;
    }
}

fn required_string(params: &Value, key: &str) -> Result<String, AccountPoolError> {
    params
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| AccountPoolError::InvalidRequest(format!("{key} is required")))
}

fn optional_string(params: &Value, key: &str) -> Result<Option<String>, AccountPoolError> {
    match params.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) if !value.is_empty() => Ok(Some(value.clone())),
        Some(_) => Err(AccountPoolError::InvalidRequest(format!(
            "{key} must be a non-empty string"
        ))),
    }
}

fn rpc_error_message(response: &Value) -> String {
    let error = response.get("error").unwrap_or(response);
    error
        .get("message")
        .and_then(Value::as_str)
        .map_or_else(|| error.to_string(), str::to_owned)
        .chars()
        .take(500)
        .collect()
}

fn exhausted_response() -> Value {
    json!({
        "error": {
            "code": -32041,
            "message": "All configured Codex accounts are exhausted"
        }
    })
}

fn unix_time() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| {
            i64::try_from(duration.as_secs()).unwrap_or(i64::MAX)
        })
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn upstream_error_without_message_preserves_the_bounded_payload() {
        let payload = json!({"code": -32001, "details": "account switch rejected"});
        assert_eq!(
            rpc_error_message(&json!({"error": payload.clone()})),
            payload.to_string()
        );
        assert_eq!(
            rpc_error_message(&json!({"error": {"message": "x".repeat(501)}}))
                .chars()
                .count(),
            500
        );
    }

    #[test]
    fn reset_credit_consume_is_owned_by_the_account_pool() {
        assert!(AccountPoolService::handles(
            "companion/accountPool/profile/resetCredit/consume"
        ));
    }

    #[test]
    fn reset_credit_consume_uses_the_upstream_contract() {
        assert_eq!(
            reset_credit_consume_request(
                Some("banked-reset"),
                "companion-request",
                "stable-attempt"
            ),
            json!({
                "id": "companion-request",
                "method": "account/rateLimitResetCredit/consume",
                "params": {
                    "idempotencyKey": "stable-attempt",
                    "creditId": "banked-reset"
                }
            })
        );
    }

    fn profile(id: &str, priority: u32, reset: Option<i64>, active: bool) -> AccountProfile {
        AccountProfile {
            id: id.into(),
            email: None,
            plan_type: None,
            priority,
            enabled: true,
            active,
            exhausted_until: reset,
            exhausted_indefinitely: false,
            rate_limits: None,
            rate_limits_updated_at: None,
            rate_limits_error: None,
            last_used_at: None,
        }
    }

    #[test]
    fn sticky_fallback_does_not_probe_exhausted_primary() {
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("backup".into()),
            profiles: vec![
                profile("primary", 0, Some(500), false),
                profile("backup", 1, None, true),
            ],
        };
        assert_eq!(select_profile(&state, 100).as_deref(), Some("backup"));
    }

    #[test]
    fn reset_returns_selection_to_primary() {
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("backup".into()),
            profiles: vec![
                profile("primary", 0, Some(500), false),
                profile("backup", 1, None, true),
            ],
        };
        assert_eq!(select_profile(&state, 500).as_deref(), Some("primary"));
    }

    #[test]
    fn active_fallback_stays_sticky_without_a_known_primary_reset() {
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("backup".into()),
            profiles: vec![
                profile("primary", 0, None, false),
                profile("backup", 1, None, true),
            ],
        };
        assert_eq!(select_profile(&state, 500).as_deref(), Some("backup"));
        assert_eq!(
            select_profile_after_refresh(&state, 500, None).as_deref(),
            Some("backup")
        );
    }

    #[test]
    fn manual_activation_can_return_to_the_available_primary() {
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("backup".into()),
            profiles: vec![
                profile("primary", 0, None, false),
                profile("backup", 1, None, true),
            ],
        };
        assert_eq!(activation_required(&state, "primary").ok(), Some(true));
    }

    #[test]
    fn manual_activation_rejects_a_disabled_profile() {
        let mut disabled = profile("primary", 0, None, false);
        disabled.enabled = false;
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("backup".into()),
            profiles: vec![disabled, profile("backup", 1, None, true)],
        };
        assert!(matches!(
            activation_required(&state, "primary"),
            Err(AccountPoolError::InvalidRequest(message))
                if message == "a disabled account cannot be activated"
        ));
    }

    #[test]
    fn no_fallback_is_terminal_when_every_account_is_exhausted() {
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("primary".into()),
            profiles: vec![
                profile("primary", 0, Some(500), true),
                profile("backup", 1, Some(600), false),
            ],
        };
        assert_eq!(select_profile(&state, 100), None);
    }

    #[test]
    fn hard_limit_uses_latest_blocking_reset() {
        let snapshot = json!({
            "rateLimitReachedType": "rate_limit_reached",
            "primary": {"usedPercent": 100, "resetsAt": 200},
            "secondary": {"usedPercent": 100, "resetsAt": 500}
        });
        for count_saturated_windows in [false, true] {
            assert_eq!(
                blocking_state(&snapshot, count_saturated_windows),
                BlockingState::Until(500)
            );
        }
    }

    #[test]
    fn failed_refresh_keeps_the_last_snapshot_but_marks_it_stale() {
        let mut account = profile("backup", 1, None, false);
        account.rate_limits = Some(json!({
            "rateLimits": {"secondary": {"usedPercent": 100, "resetsAt": 500}}
        }));
        account.rate_limits_updated_at = Some(100);
        let previous = account.rate_limits.clone();
        mark_profile_refresh_failed(&mut account, "isolated refresh failed");
        assert_eq!(account.rate_limits, previous);
        assert_eq!(account.rate_limits_updated_at, Some(100));
        assert_eq!(
            account.rate_limits_error.as_deref(),
            Some("isolated refresh failed")
        );
    }

    #[test]
    fn rolling_rate_limit_update_merges_only_available_fields() {
        let previous = json!({
            "rateLimits": {
                "limitId": "codex",
                "limitName": "Codex",
                "primary": {
                    "usedPercent": 25,
                    "windowDurationMins": 300,
                    "resetsAt": 500
                },
                "secondary": {
                    "usedPercent": 40,
                    "windowDurationMins": 10_080,
                    "resetsAt": 900
                }
            },
            "rateLimitsByLimitId": null,
            "rateLimitResetCredits": null
        });
        let merged = merge_rate_limit_update(
            Some(&previous),
            &json!({
                "limitId": null,
                "limitName": null,
                "primary": {
                    "usedPercent": 31,
                    "windowDurationMins": null,
                    "resetsAt": null
                },
                "secondary": null
            }),
        );
        assert_eq!(
            merged.pointer("/rateLimits/limitName"),
            Some(&json!("Codex"))
        );
        assert_eq!(
            merged.pointer("/rateLimits/primary/usedPercent"),
            Some(&json!(31))
        );
        assert_eq!(
            merged.pointer("/rateLimits/primary/windowDurationMins"),
            Some(&json!(300))
        );
        assert_eq!(
            merged.pointer("/rateLimits/secondary/windowDurationMins"),
            Some(&json!(10_080))
        );
    }

    #[test]
    fn scheduler_wakes_after_a_reset_or_retries_a_failed_profile() {
        let mut account = profile("primary", 0, None, true);
        account.rate_limits = Some(json!({
            "rateLimits": {"secondary": {"usedPercent": 25, "resetsAt": 200}}
        }));
        let mut state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("primary".into()),
            profiles: vec![account],
        };
        assert_eq!(next_refresh_delay_at(&state, 100), Duration::from_secs(105));
        state.profiles[0].rate_limits_error = Some("offline".into());
        assert_eq!(
            next_refresh_delay_at(&state, 100),
            ACCOUNT_POOL_REFRESH_RETRY
        );
    }

    #[test]
    fn refresh_includes_disabled_profiles_and_detailed_banked_resets() {
        let state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("primary".into()),
            profiles: vec![
                profile("primary", 0, None, true),
                profile("disabled", 1, None, false),
            ],
        };
        assert_eq!(refresh_profile_ids(&state), ["primary", "disabled"]);
        assert_eq!(
            account_rate_limits_read_request("refresh")
                .pointer("/params/excludeResetCreditDetails"),
            Some(&Value::Bool(false))
        );
    }

    #[test]
    fn classifier_does_not_rotate_on_generic_failures() {
        assert!(!is_confirmed_usage_limit_error("429 upstream unavailable"));
        assert!(!is_confirmed_usage_limit_error("Unauthorized"));
        assert!(!is_confirmed_usage_limit_error("Invalid request"));
        assert!(is_confirmed_usage_limit_error("Usage limit reached."));
    }

    #[test]
    fn profile_identity_does_not_expose_account_id() {
        let auth = br#"{"tokens":{"account_id":"workspace-secret"}}"#;
        let id = match profile_id_from_auth(auth) {
            Ok(id) => id,
            Err(error) => panic!("profile id must be derived: {error}"),
        };
        assert!(id.starts_with("acct-"));
        assert!(!id.contains("workspace-secret"));
    }

    #[test]
    fn account_switch_uses_in_process_external_auth() {
        let auth = br#"{
            "tokens": {
                "access_token": "access-secret",
                "account_id": "workspace-secret"
            }
        }"#;
        let request = external_login_request(auth, Some("pro")).expect("valid credentials");
        assert_eq!(
            request.get("method").and_then(Value::as_str),
            Some("account/login/start")
        );
        assert_eq!(
            request.pointer("/params/type").and_then(Value::as_str),
            Some("chatgptAuthTokens")
        );
        assert_eq!(
            request
                .pointer("/params/chatgptPlanType")
                .and_then(Value::as_str),
            Some("pro")
        );
    }

    #[test]
    fn fresh_healthy_observation_clears_only_the_observed_account() {
        let mut active = profile("primary", 0, None, true);
        active.exhausted_indefinitely = true;
        let backup = profile("backup", 1, Some(900), false);
        let blocking = apply_profile_observation(
            &mut active,
            &json!({"account": {"email": "primary@example.com", "planType": "pro"}}),
            Some(json!({
                "rateLimits": {
                    "primary": {"usedPercent": 42, "resetsAt": 800}
                }
            })),
            true,
            100,
        );
        assert_eq!(blocking, Some(BlockingState::Available));
        assert_eq!(active.email.as_deref(), Some("primary@example.com"));
        assert!(!active.exhausted_indefinitely);
        assert_eq!(active.rate_limits_updated_at, Some(100));
        assert_eq!(backup.exhausted_until, Some(900));
    }

    #[test]
    fn blocked_turn_uses_verified_permission_after_reset_even_if_the_window_lags() {
        let mut active = profile("active", 0, Some(800), true);
        for (allowed, used, eligible) in [
            (json!(true), 100, true),
            (json!(false), 0, false),
            (Value::Null, 0, false),
        ] {
            apply_refreshed_profile_observation(
                &mut active,
                &Value::Null,
                json!({
                    "ordinaryUsageAllowed": allowed,
                    "rateLimits": {"primary": {"usedPercent": used, "resetsAt": 800}}
                }),
                100,
                &mut None,
            );
            assert_eq!(active.eligible_at(100), eligible);
        }
        let rolling = merge_rate_limit_update(
            active.rate_limits.as_ref(),
            &json!({ "primary": {"usedPercent": 100, "resetsAt": 60} }),
        );
        apply_profile_observation(&mut active, &Value::Null, Some(rolling), false, 110);
        assert!(!active.eligible_at(111));
        apply_refreshed_profile_observation(
            &mut active,
            &Value::Null,
            json!({"ordinaryUsageAllowed": null, "rateLimits": {"primary": {"usedPercent": 100, "resetsAt": 60}}}),
            112,
            &mut None,
        );
        assert!(!active.eligible_at(113));
    }

    #[test]
    fn delayed_usage_counters_after_a_confirmed_reset_cannot_reject_a_new_turn() {
        let mut active = profile("active", 0, None, true);
        let full = |allowed, used| {
            json!({
                "ordinaryUsageAllowed": allowed,
                "rateLimits": {"primary": {"usedPercent": used, "resetsAt": 800}}
            })
        };
        apply_refreshed_profile_observation(
            &mut active,
            &Value::Null,
            full(false, 100),
            100,
            &mut None,
        );
        assert!(!active.eligible_at(100));
        apply_refreshed_profile_observation(
            &mut active,
            &Value::Null,
            full(true, 0),
            101,
            &mut None,
        );
        assert!(active.eligible_at(101));
        let delayed = merge_rate_limit_update(
            active.rate_limits.as_ref(),
            &json!({"primary": {"usedPercent": 100, "resetsAt": 800}}),
        );
        apply_profile_observation(&mut active, &Value::Null, Some(delayed), false, 102);
        assert!(
            active.eligible_at(102),
            "a delayed counter must not undo the reset"
        );
        apply_refreshed_profile_observation(
            &mut active,
            &Value::Null,
            full(false, 100),
            103,
            &mut None,
        );
        assert!(
            !active.eligible_at(103),
            "a new confirmed denial still applies"
        );
    }

    #[test]
    fn blocked_admission_rechecks_only_an_enabled_active_account_and_bounds_denials() {
        let mut state = RuntimeState::default();
        state
            .persisted
            .profiles
            .push(profile("active", 0, Some(800), true));
        set_active_profile(&mut state, "active");
        let now = Instant::now();
        assert_eq!(
            state.blocked_profile_to_recheck(now).as_deref(),
            Some("active")
        );
        state.last_blocked_probe = Some(now);
        assert_eq!(state.blocked_profile_to_recheck(now), None);
        let later = now + BLOCKED_ADMISSION_RECHECK;
        assert_eq!(
            state.blocked_profile_to_recheck(later).as_deref(),
            Some("active")
        );
        state.persisted.profiles[0].enabled = false;
        assert_eq!(state.blocked_profile_to_recheck(later), None);
    }

    #[test]
    fn authoritative_refresh_after_reset_reactivates_the_primary_selection() {
        let mut state = PersistedAccountPool {
            version: STATE_VERSION,
            active_profile_id: Some("backup".into()),
            profiles: vec![
                profile("primary", 0, Some(500), false),
                profile("backup", 1, None, true),
            ],
        };
        state.profiles[0].rate_limits = Some(json!({
            "rateLimits": {
                "limitId": "codex",
                "secondary": {"usedPercent": 100, "resetsAt": 500}
            },
            "rateLimitResetCredits": {
                "availableCount": 1,
                "credits": [{
                    "id": "banked-reset",
                    "resetType": "codexRateLimits",
                    "status": "available",
                    "grantedAt": 400,
                    "expiresAt": 900,
                    "title": null,
                    "description": null
                }]
            }
        }));
        let mut recovered_profile = None;
        {
            let primary = state
                .profiles
                .iter_mut()
                .find(|profile| profile.id == "primary")
                .expect("primary profile");
            let blocking = apply_refreshed_profile_observation(
                primary,
                &Value::Null,
                json!({
                    "rateLimitResetCredits": {
                        "availableCount": 0,
                        "credits": []
                    },
                    "rateLimits": {
                        "limitId": "codex",
                        "secondary": {
                            "usedPercent": 0,
                            "windowDurationMins": 10_080,
                            "resetsAt": 1_200
                        }
                    }
                }),
                501,
                &mut recovered_profile,
            );
            assert_eq!(blocking, Some(BlockingState::Available));
        }
        assert_eq!(state.profiles[0].exhausted_until, None);
        assert!(!state.profiles[0].exhausted_indefinitely);
        assert_eq!(
            state.profiles[0]
                .rate_limits
                .as_ref()
                .and_then(|limits| limits.pointer("/rateLimitResetCredits/availableCount")),
            Some(&json!(0))
        );
        assert_eq!(
            recovered_profile.as_ref().map(|(_, id)| id.as_str()),
            Some("primary")
        );
        assert_eq!(
            select_profile_after_refresh(
                &state,
                501,
                recovered_profile.as_ref().map(|(_, id)| id.as_str()),
            )
            .as_deref(),
            Some("primary")
        );
    }

    #[test]
    fn changing_active_account_invalidates_previous_lease() {
        let mut state = RuntimeState {
            persisted: PersistedAccountPool {
                version: STATE_VERSION,
                active_profile_id: Some("primary".into()),
                profiles: vec![
                    profile("primary", 0, None, true),
                    profile("backup", 1, None, false),
                ],
            },
            pending_login: None,
            account_epoch: 3,
            last_blocked_probe: None,
        };
        let previous = active_lease(&state).expect("active lease");
        set_active_profile(&mut state, "backup");
        assert_eq!(state.account_epoch, 4);
        assert_ne!(active_lease(&state).as_ref(), Some(&previous));
    }

    #[test]
    fn only_structured_usage_limit_errors_trigger_reconciliation() {
        assert!(is_usage_limit_notification(&json!({
            "method": "error",
            "params": {"error": {"codexErrorInfo": "usageLimitExceeded"}}
        })));
        assert!(!is_usage_limit_notification(&json!({
            "method": "error",
            "params": {"error": {"message": "socket timeout"}}
        })));
    }

    #[test]
    fn enrolled_profile_metadata_does_not_change_the_active_account() {
        let mut enrolled = profile("backup", 1, None, false);
        let blocking = apply_profile_observation(
            &mut enrolled,
            &json!({"account": {"email": "backup@example.com", "planType": "pro"}}),
            Some(json!({
                "rateLimits": {"primary": {"usedPercent": 12, "resetsAt": 900}}
            })),
            true,
            100,
        );
        assert_eq!(blocking, Some(BlockingState::Available));
        assert!(!enrolled.active);
        assert_eq!(enrolled.email.as_deref(), Some("backup@example.com"));
        assert_eq!(enrolled.plan_type.as_deref(), Some("pro"));
    }

    #[tokio::test]
    #[ignore = "requires an installed Codex binary"]
    async fn isolated_enrollment_server_does_not_touch_the_main_codex_home()
    -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let codex_home = directory.path().join("main-codex-home");
        let account_root = directory.path().join("account-pool");
        let credentials_dir = account_root.join("credentials");
        let enrollment_dir = account_root.join("enrollment");
        fs::create_dir_all(&codex_home).await?;
        fs::create_dir_all(&credentials_dir).await?;
        fs::create_dir_all(&enrollment_dir).await?;
        fs::write(codex_home.join("auth.json"), b"sentinel").await?;
        let (events, _) = broadcast::channel(8);
        let service = AccountPoolService {
            upstream: UpstreamHandle::spawn(directory.path().join("missing.sock")),
            codex_home: codex_home.clone(),
            state_path: account_root.join("state.json"),
            credentials_dir,
            enrollment_dir,
            http: reqwest::Client::new(),
            state: Arc::new(Mutex::new(RuntimeState::default())),
            switch_lock: Arc::new(Mutex::new(())),
            login_lock: Arc::new(Mutex::new(())),
            refresh_wakeup: Arc::new(Notify::new()),
            events,
        };
        let (upstream, mut child, home) = service.spawn_isolated_server(None).await?;
        let response = upstream
            .request(json!({
                "id": "probe",
                "method": "account/read",
                "params": {"refreshToken": false}
            }))
            .await?;
        assert!(response.get("result").is_some());
        cleanup_isolated_enrollment(&mut child, &home).await;
        assert_eq!(fs::read(codex_home.join("auth.json")).await?, b"sentinel");
        Ok(())
    }
}
