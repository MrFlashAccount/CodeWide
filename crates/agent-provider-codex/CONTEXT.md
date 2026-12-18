# Codex provider adapter

## Purpose and owner

The in-process `AgentProvider` implementation for Codex and the Codex-owned storage it wraps. It holds the `UpstreamHandle` connection to the Codex App Server, maps neutral operations to App Server methods and App Server notifications to neutral events, and owns everything that reads Codex's own storage (`CODEX_HOME` rollouts, `state_5.sqlite`, the account pool) and the `OpenAI` price table. It depends on `agent-core`, `agent-transport` and `companion-host`, never on `companion-core`. Code owner: backend. This document: architect. Layer contract: [`crates/companion-core/src/agent/CONTEXT.md`](../companion-core/src/agent/CONTEXT.md).

## Module jobs

Adapter:

- `execution.rs` — converts a frozen inherited execution policy to native thread-start sandbox/config and approval fields; named profiles keep their configuration.
- `execution_authority.rs` — reads the newest valid `thread_settings_applied` record from the canonical rollout as the durable execution authority for a pre-existing Codex thread. It is the fallback when this Companion never observed the thread's live settings and App Server `thread/read` omits `activePermissionProfile`; ambiguous managed settings remain unknown.

- `lib.rs` — `CodexProvider`, the `AgentProvider` implementation over `UpstreamHandle`, the account pool and the Codex storage modules; exposes the `codex.native` `NativeSurface` and the `OpenAI` price table (`usage_pricing`); stamps neutral turns and items with `provenance {provider: "codex", nativeThreadId}` (phase 1: the app thread id).
- `storage.rs` — `CodexStorage`, the only bridge from the sync hub to the Codex storage modules: it implements `NativeThreadStore`, `NativeMessageSearch` and `NativeThreadResources` over `history_service` (rollout catalog and history), message search and `resources`, keeping the error messages and codes the hub forwarded before.
- Cross-provider snapshot provenance: `thread_history_files` asks `HistoryService` for the canonical rollout and its inherited base files, oldest first. `model_context_window` reads an explicit workspace `model_context_window` through `config/read`; absent configuration means unknown, not an inferred model limit.
- `rollout_changes.rs` — watches rollout files written by other App Server processes and turns them into thread invalidations for the sync hub's journal (echoes coalesced, the trailing write never dropped).
- `active_compactions.rs` — context compactions running in a thread's active turn, followed from the App Server's `item/started` / `item/completed` / `turn/completed`. The App Server's active-turn snapshot lists a compaction only once it completes, so the adapter adds the running one (`codewideLifecyclePhase: "started"`) to the `thread/turns/list` pages it serves, until the compaction or its turn ends; a client's sync during a compaction keeps showing it.
- `client_tools.rs` — the installed client tools as `dynamicTools` on `thread/start`, and `item/tool/call` requests for them answered here (with their `serverRequest/resolved`) instead of reaching the client.
- `session_instructions.rs` — the host's session instructions as `developerInstructions` on every `thread/start`, `thread/resume` and `thread/fork` sent upstream (`rpc`, the native surface's `request` / `request_fenced`, the dispatcher's history-free resume). App Server keeps no `developerInstructions` with a thread and the override replaces the configured `developer_instructions`, so each request carries the request's own value (or `config.developer_instructions`), else the effective configured value (`config/read` for its `cwd`), then the host's text, unless already contained. Unchanged: a prediction-mode fork, and a request whose configuration cannot be read (`warn`).
- `model_names.rs` — display names from the connected App Server. Reading thread lists starts one shared paginated catalog discovery per connection, including hidden models. Native and neutral model-list replies update names by both id and model slug. Catalog failures leave thread lists available.
- `mapping.rs` — pure App Server values → neutral model and neutral params → App Server params (`thread.list` asks for all source kinds, state-DB only).
- `dispatch.rs` — thread-mutation dispatch with account admission and one safe resume-retry; a `turn/start` on a thread the current connection is not subscribed to subscribes first with the same history-free resume.
- `subscriptions.rs` — the threads the current App Server connection generation subscribed to (`thread/start`, `thread/resume`, `thread/fork` results and the adapter's own history-free resumes). The App Server delivers a thread's events only to subscribed connections; a new generation forgets them. `turn/start`, `turn/steer` and `AgentProvider::thread_observe` subscribe a thread that is not in it.
- `host.rs` — Codex services the companion host wires in at startup: the catalog metadata warmup (`spawn_catalog_warmup`) and `RolloutThreadMetadata`, the `ThreadMetadataSource` for threads the host index does not know yet.

Codex-owned storage:

- `catalog_access.rs` reads the effective sandbox and approval mode for one list page from the Codex state index. These values describe the access chip and never authorize a command.

- `rollout_store.rs` — the rollout tables inside the companion's index database: `RolloutStore` is the shared `agent_index::IndexStore` attached with the rollout table names, plus the in-memory origins of rollouts (`rollout_origin`) (`ROLLOUT_INDEX_SCHEMA`, `ROLLOUT_LOGIC_VERSION`; `TurnRef`, `RecordRef`, `FileState` re-exported), plus the content locator the content service decodes; thread metadata and pins are written and read through `HostThreadIndex`.
- `rollout.rs`, `rollout_monitor.rs`, `rollout_content.rs` — the rollout record format as an `agent_index::IndexSource` (`CodexRollouts`: record tags, task boundaries, rollbacks, realtime transcript items, `session_meta` metadata, proven command output) with the rollout-named scan and read entry points the rest of the crate uses; the rollout file watcher over `agent_index::monitor`; canonical command output (`RolloutContentSource`, a `CanonicalContentSource`). The index mechanics live in `crates/agent-index`.
- `history.rs`, `history_questions.rs`, `history_service.rs` — turn projection from rollouts and history paging. A paginated fork's pages continue past the start of its own rollout into the history it inherited.
- `rollout_origin.rs` — which records of a rollout are its thread's own, from its first `session_meta`, resolved once per file: a thread's own rollout (all), a paginated fork (all, continued in its `history_base`), or a sub-agent child (`thread_spawn`), whose own turns start at `subagent_history_start_ordinal` (else, after a copy with `forked_from_id`, at the child's UUIDv7 time). `HistoryReader` serves only own turns; a child never continues a base. See [Codex sub-agent threads](../../docs/agent-providers.md#codex-sub-agent-threads).
- `history_base.rs` — the `session_meta.history_base` of a paginated fork: the base rollout and the byte offset of the fork point in it. The field Codex calls `thread_id` names a rollout id (`SessionCatalog::resolve_rollout`): after `thread/revert` a thread's newer rollout `<thread>_<rollout>.jsonl` continues its older one. The inherited prefix is read from the base rollout, bounded at that offset; a turn the fork point cut ends there as interrupted. A base that is gone for good ends the history; a retryable read failure is returned to the caller. A sync headed by the fork point answers with the fork's own turns, not a reset. The inherited prefix is paged from the base rollout's own index (shared with the base thread): `frozen_indexed_*` trust indexed bytes up to the fork point while the base keeps growing. Without that index a page is scanned, and a thread's background index job eagerly indexes every base in its chain after its own rollout.
- `catalog.rs`, `catalog_visibility.rs`, `catalog_summary.rs` — the session catalog over `CODEX_HOME` rollouts and `state_5.sqlite`.
- `resources.rs` — thread resources of Codex threads: the shared `agent-resources` reads over projections built from rollout records (compact redb store), plus `companion/threadChangeOutput/read` from the rollout.
- `message_search/` — full-text search over stored messages: incremental rollout indexing into the shared `agent-search` schema, read through its `query` and `context`.
- `account_pool.rs` — the `OpenAI` account pool. Usage snapshots guide account selection and the `allExhausted` indicator. When all included allowances are depleted, keep the active enabled account or select the highest-priority enabled one. App Server decides whether `turn/start` can use credits. Only a confirmed pre-acceptance usage-limit rejection permits retry on a different profile. A new message gets a fresh attempt.
- `pricing.rs` — the `OpenAI` API-equivalent rates (data for the shared `CatalogPricing`, published as `catalog.models` `prices` and served as `OpenAiPricing`) and the usage projection of turns read back from rollouts.
- `user_text.rs` — `CodexUserText`, Codex's own formats in user text: model-only context the App Server sends as user input and Codex Desktop's envelopes (request heading, browser context, image tags, realtime delegation, question replies). Declared through `AgentProvider::user_text_cleaner` and used by thread-list previews.

Host construction (`apps/companion-linux/src/main.rs`, `crates/companion-core/src/managed_runtime.rs`): open the host index with `IndexStore::open_with(path, &[&ROLLOUT_INDEX_SCHEMA])`, attach `RolloutStore::attach(index.database(), index)`, then `CodexProvider::new(upstream).with_storage(CodexStorage::new(history).with_resources(resources))`. The Codex-only `SyncHub` constructors in `companion-core` (`agent/providers/codex_hub.rs`) attach `CodexStorage::new(history)` without resources. The golden replay of recorded App Server streams through this adapter and the wire projector lives in `companion-core` (`agent/providers/codex_golden_tests.rs`), next to the projector.

AccountPool runs only inside this adapter's `turn.start` and `thread.update(settings)`. That is how every other provider bypasses it, with no provider-name check anywhere. SyncHub reaches the Codex storage modules only through this adapter: storage through `CodexStorage` behind the `NativeSurface` storage traits, the account pool inside `turn.start` and `thread.update(settings)`, prices through `usage_pricing`.

## Declared behavior

- Capabilities: the Codex column of the table in [`docs/agent-providers.md`](../../docs/agent-providers.md#capabilities), including `threads.externalDiscovery` (CLI and VS Code threads), `turns.startWhileActive: nativeJoin` and `codex.native`.
- As the only `threads.externalDiscovery` provider on a Codex + Claude host, it receives unbound thread ids provisionally; the companion writes the `discovered` binding only after this adapter accepts the call. `thread.owns` (a `thread/read` probe) is used only when several providers declare discovery. It is also the backfill source (see [thread bindings](../../docs/agent-providers.md#thread-bindings)).
- `turns.startWhileActive: nativeJoin` — the App Server itself joins an active turn; the adapter reports `started` with that turn id, so Codex client-wire behavior is unchanged.
- Codex mints its own thread ids; the binding takes the returned id.

## Background commands (not mapped)

TODO: Codex `commandExecution` items carry no neutral `background` marker yet (`mapping.rs` sets `None`), so the client shows no background chip for Codex. Evidence: the App Server notifies no exit of a unified-exec process (`process/exited` is only for client `process/spawn`), and the item's own fields (`processId`, `source`, `status`, `exitCode`) do not say that the exec call returned while the process continues; rollouts write the item only on completion, always with an exit code. The live sources are `thread/backgroundTerminals/list` (`ThreadBackgroundTerminal {itemId, processId, …}`, which names the launching item) and, inferred from another client and not verified against this App Server, a command item still `inProgress` at `turn/completed` whose `item/completed` arrives after the turn. Mapping it needs that behavior confirmed on the pinned runtime and a CodeWide marker added to the native passthrough (`thread/turns/list` pages and late `item/*` events) without changing the golden replay; after a restart, a launch absent from the live list is `unknown`.

## `codex.native` surface

Codex notifications and request params with no neutral or capability mapping pass through unchanged as `capability.event` or `providerOptions["codex.native"]`, so phase 1 cannot regress unmapped Codex features. `keep_temporarily`, owner backend. Removal condition: every Codex method the client uses has a neutral or capability mapping and the client speaks the neutral protocol. Negative check: no other provider emits it.

## Invariants

- Without a model call of an installed client tool the client wire is unchanged; installed tools change only the `thread/start` request sent upstream.

- A golden replay of recorded App Server streams and RPC exchanges through this adapter and the wire projector is byte-identical to today's client wire, including request ids, cursors, `codewideCatalogSummary`, pins and extension fields.
- With only Codex enabled, no client-wire extension is attached and `thread/list` cursors pass through byte-for-byte. With several providers the only golden-replay difference is the additive `codewideAgent` extension on projected threads.
- This adapter never emits client-wire JSON; projection belongs to `agent/client_wire`.

## Boundary

- A Codex thread that continues another app thread (a non-first binding segment) is hidden by the companion, not by this adapter.
- Must not depend on `companion-core` or `agent-provider-claude`; companion infrastructure is reached only through `companion-host` contracts and the `agent-core` provider contract.
