//! One completion record per inbound sync RPC, including admission errors and
//! tasks cancelled at disconnect. The write boundary is the application socket
//! flush; the remote client and any tunnel can still have work to do.

use std::{cell::Cell, future::Future, time::Instant};

use serde_json::Value;

use super::{DictationService, ProjectService, WorkspaceService, decode, rpc_is_known_read};

tokio::task_local! { static CURRENT: RpcTiming; }

pub(super) struct RpcTiming {
    received: Instant,
    method: String,
    native_request_id: Option<u64>,
    finished: Cell<bool>,
}

impl RpcTiming {
    pub(super) fn new(received: Instant, request: Option<&Value>) -> Self {
        let method = request
            .and_then(|r| r.get("method"))
            .and_then(Value::as_str);
        let native_request_id = request
            .and_then(|r| r.get("id"))
            .and_then(Value::as_str)
            .and_then(|id| id.strip_prefix("native:"))
            .and_then(|digits| digits.parse().ok());
        Self {
            received,
            method: method.map_or("invalid", method_label).to_owned(),
            native_request_id,
            finished: Cell::new(false),
        }
    }

    pub(super) fn scope<F: Future>(self, future: F) -> impl Future<Output = F::Output> {
        CURRENT.scope(self, future)
    }

    fn finish(
        &self,
        outcome: &str,
        ready: Option<Instant>,
        bytes: Option<usize>,
        error_code: Option<i64>,
    ) {
        if self.finished.replace(true) {
            return;
        }
        let duration_ms = self.received.elapsed().as_secs_f64() * 1000.0;
        let ready_ms = ready.map(|at| at.duration_since(self.received).as_secs_f64() * 1000.0);
        tracing::info!(
            method = %self.method,
            native_request_id = self.native_request_id,
            outcome, duration_ms, ready_ms, response_bytes = bytes, error_code,
            "sync RPC duration"
        );
    }
}

impl Drop for RpcTiming {
    fn drop(&mut self) {
        if !self.finished.get() {
            self.finish("no_response", None, None, None);
        }
    }
}

pub(super) async fn deliver<E>(
    response: &Value,
    bytes: usize,
    write: impl Future<Output = Result<(), E>>,
) -> Result<(), E> {
    let ready = Instant::now();
    let result = write.await;
    let _ = CURRENT.try_with(|timing| {
        let error = response.get("error");
        let outcome = if result.is_err() {
            "write_error"
        } else if error.is_some() {
            "rpc_error"
        } else {
            "ok"
        };
        timing.finish(
            outcome,
            Some(ready),
            Some(bytes),
            error.and_then(|e| e.get("code")).and_then(Value::as_i64),
        );
    });
    result
}

// The protocol forwards arbitrary future method names. Only known operations
// can become log labels: a caller can put arbitrary private text in a method.
fn method_label(method: &str) -> &str {
    if rpc_is_known_read(method)
        || decode::is_thread_resource_method(method)
        || ProjectService::handles(method)
        || WorkspaceService::handles(method)
        || DictationService::handles(method)
        || matches!(
            method,
            "account/rateLimits/read"
                | "thread/start"
                | "thread/resume"
                | "thread/fork"
                | "turn/start"
                | "turn/continue"
                | "turn/steer"
                | "turn/interrupt"
                | "thread/archive"
                | "thread/unarchive"
                | "thread/delete"
                | "thread/name/set"
                | "thread/settings/update"
                | "thread/compact/start"
                | "review/start"
                | "companion/thread/pin/set"
                | "companion/thread/pins/import"
                | "companion/accountPool/list"
                | "companion/accountPool/add/start"
                | "companion/accountPool/add/cancel"
                | "companion/accountPool/profile/activate"
                | "companion/accountPool/profile/remove"
                | "companion/accountPool/profile/update"
                | "companion/accountPool/profile/resetCredit/consume"
                | "companion/accountPool/refresh"
                | "companion/forge/account/disconnect"
                | "companion/forge/account/setEnabled"
                | "companion/forge/auth/cancel"
                | "companion/forge/auth/start"
                | "companion/forge/auth/submitToken"
                | "companion/forge/provider/setEnabled"
                | "companion/pullRequest/action/run"
                | "companion/pullRequest/attention/seen"
                | "companion/pullRequest/chat/ensure"
                | "companion/pullRequest/comment/create"
                | "companion/pullRequest/links/set"
                | "companion/pullRequest/review/submit"
                | "companion/pullRequest/reviewThread/reply"
                | "companion/pullRequest/reviewThread/resolve"
                | "companion/pullRequest/scenario/start"
                | "companion/pullRequest/viewed/set"
                | "companion/review/draft/agentDelivered"
                | "companion/review/draft/delete"
                | "companion/review/draft/put"
                | "companion/review/draft/sendToAgent"
                | "companion/review/guide/request"
                | "companion/review/guide/stop/set"
                | "thread/backgroundTerminals/terminate"
                | "thread/goal/clear"
                | "thread/goal/set"
                | "thread/realtime/appendSpeech"
                | "thread/realtime/appendText"
                | "thread/realtime/listVoices"
                | "thread/realtime/start"
                | "thread/realtime/stop"
                | "companion/providerRateLimits/reset/consume"
                | "companion/queue/list"
                | "companion/queue/put"
                | "companion/queue/steer"
                | "companion/queue/edit"
                | "companion/queue/move"
                | "companion/queue/cancel"
                | "companion/queue/retry"
        )
    {
        method
    } else {
        "other"
    }
}
