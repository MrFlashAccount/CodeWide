import { isCatalogExcluded } from "./threadCatalogMembership";
import type {
  AccountRateLimitsUpdatedNotification,
  Thread,
} from "@codewide/codex-protocol/v0.155.1/v2";
import { threadIdFromEvent, threadProjectionPatchFromEvent } from "@codewide/sync-client";
import { appLogger } from "../observability/logger";
import type { AccountPoolSnapshot } from "./account-pool";
import { AGENT_PROVIDERS_CHANGED_METHOD } from "./agentProviders";
import { terminalOutputEvents } from "./terminalOutputEvents";
import { backgroundTaskInvalidationBus } from "./backgroundTaskInvalidationBus";
import { forgeInvalidationBus } from "./forgeInvalidationBus";
import type { AgentProvidersResource } from "./agentProvidersResource";
import type { AccountRateLimitsDatabase } from "./account-rate-limits-database";
import type { createCatalogRuntime } from "./catalog-runtime";
import { reconcileDeliveredCommandReceipts } from "./command-delivery";
import type { RemoteProjectCatalogModel } from "./remote-project-catalog-model";
import { parseAddedRemoteProject, PROJECT_CHANGED_METHOD } from "./remote-projects";
import { operationConfirmsDeliveredCommand } from "./command-receipt-evidence";
import { hasAppServerAcceptedPendingDelivery, parseHostQueueSnapshot } from "./queue-event";
import { subagentRefreshRoot } from "./subagent-loader";
import type { ThreadDetailDatabase } from "./thread-detail-database";
import { threadPatchRequiresAuthoritativeRefresh } from "./thread-detail-refresh-policy";
import type { ThreadProjectionStore } from "./thread-projection-store";
import { createThreadProjectionStore } from "./thread-projection-store";
import { projectThreadResourcePatch } from "./thread-resource-projection";
import type { ThreadSummaryDatabase } from "./thread-summary-database";
import type { createThreadSyncRuntime } from "./thread-sync-runtime";
import type { WorkspaceResourceDatabase } from "./workspace-resource-database";
import { threadResourceKey } from "./workspace-resource-keys";
/** Applies native projection effects without awaiting fallback network repair in the ordered lane. */
export function createThreadSyncProjection({
  accountRateLimits,
  agentProviders,
  catalog,
  details,
  projects,
  resources,
  summaries,
  sync,
}: {
  accountRateLimits: AccountRateLimitsDatabase;
  agentProviders: Pick<AgentProvidersResource, "applyChanged">;
  catalog: ReturnType<typeof createCatalogRuntime>;
  details: ThreadDetailDatabase;
  /** The project catalog every device's project lists read. */
  projects: Pick<RemoteProjectCatalogModel, "mergeProject">;
  resources: WorkspaceResourceDatabase;
  summaries: ThreadSummaryDatabase;
  sync: ReturnType<typeof createThreadSyncRuntime>;
}): ThreadProjectionStore {
  // Catalog membership and server row fields arrive in the thread-list stream;
  // events project only device-owned summary fields here.
  const projection = createThreadProjectionStore({ details, summaries });
  return {
    async applyEvents(connectionId, events) {
      const projected = await projection.applyEvents(connectionId, events);
      const projectedThreads = projected.threads;
      const receiptThreadIds = new Set<string>();
      const deliveredReceiptThreads = new Set<string>();
      const subagentRoots = new Set<string>();
      const changedGoals = new Set<string>();
      for (const event of events) {
        const params = asRecord(event.payload["params"]);
        const patch = threadProjectionPatchFromEvent(event.payload);
        if (event.payload["method"] === "account/rateLimits/updated" && params !== null) {
          // WHY: The pre-migration V1 contract forwarded every non-null method-qualified payload.
          // The generic event envelope cannot narrow params statically, and validating here would
          // reject updates previously accepted by the account database.
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          const update = params as AccountRateLimitsUpdatedNotification;
          accountRateLimits.mergeUpdate(connectionId, update);
        }
        if (event.payload["method"] === "companion/accountPool/updated" && params !== null) {
          // WHY: The pre-migration V1 contract forwarded every non-null method-qualified payload.
          // This companion event is outside the generated union, so no safe static narrowing is
          // available without adding runtime rejection or normalization that changes behavior.
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          const accountPool = params as AccountPoolSnapshot;
          accountRateLimits.putAccountPool(connectionId, accountPool);
        }
        if (event.payload["method"] === PROJECT_CHANGED_METHOD) {
          applyProjectChange(projects, connectionId, event.payload["params"]);
        }
        if (
          event.payload["method"] === AGENT_PROVIDERS_CHANGED_METHOD &&
          !agentProviders.applyChanged(connectionId, event.payload["params"])
        ) {
          appLogger.warn({ event: "agent_providers.changed.invalid" });
        }
        // Replay can include older goals. Read the current value only for observed threads.
        if (
          (event.payload["method"] === "thread/goal/updated" ||
            event.payload["method"] === "thread/goal/cleared") &&
          typeof params?.["threadId"] === "string" &&
          params["threadId"] !== ""
        ) {
          changedGoals.add(params["threadId"]);
        }
        // Content-free forge/review invalidations; resource owners re-read their own data.
        forgeInvalidationBus.publish(
          connectionId,
          event.payload["method"],
          event.payload["params"],
        );
        // Content-free: a thread whose running background commands may have changed.
        backgroundTaskInvalidationBus.publish(connectionId, event.payload["params"]);
        terminalOutputEvents.publish(
          connectionId,
          event.payload["method"],
          event.payload["params"],
        );
        if (
          event.payload["method"] === "companion/queue/changed" &&
          params !== null &&
          "threadId" in params &&
          "data" in params &&
          typeof params["threadId"] === "string"
        ) {
          const queueThreadId = params["threadId"];
          const commands = parseHostQueueSnapshot(params["data"]);
          if (commands !== null) {
            // A host acceptance receipt starts bounded canonical repair,
            // but does not retire the durable optimistic row. Only the
            // matching stable client id in thread history owns that handoff.
            await details.replaceQueued(connectionId, queueThreadId, commands);
            const appServerAcceptedPendingDelivery = hasAppServerAcceptedPendingDelivery(
              commands,
              (commandId) => details.hasPendingDelivery(connectionId, queueThreadId, commandId),
            );
            if (appServerAcceptedPendingDelivery) {
              deliveredReceiptThreads.add(queueThreadId);
            }
          }
        }
        if (
          !isCatalogExcluded(event.payload) &&
          patch !== null &&
          threadPatchRequiresAuthoritativeRefresh(patch.operation.kind)
        ) {
          catalog.refreshInvalidatedThread(
            connectionId,
            patch.threadId,
            patch.operation["archived"] === true,
          );
        }
        const subagentRoot = subagentRefreshRoot(event.payload);
        if (subagentRoot !== null) {
          subagentRoots.add(subagentRoot);
        }
        const threadId = threadIdFromEvent(event.payload);
        if (threadId === null) {
          continue;
        }
        if (patch !== null) {
          if (operationConfirmsDeliveredCommand(patch.operation)) {
            receiptThreadIds.add(threadId);
          }
          const key = threadResourceKey(connectionId, threadId);
          const current = resources.threadResources.get(key);
          const cwd = projectedThreads.get(threadId)?.after.cwd;
          if (current?.value !== null && current?.value !== undefined && typeof cwd === "string") {
            const value = projectThreadResourcePatch(current.value, cwd, patch, event.cursor);
            if (value !== current.value) {
              resources.putThreadResources({
                connectionId,
                error: current.error,
                id: key,
                status: current.status,
                threadId,
                value,
                ...(current.pendingKinds === undefined
                  ? {}
                  : { pendingKinds: current.pendingKinds }),
                ...(current.readyKinds === undefined ? {} : { readyKinds: current.readyKinds }),
                ...(current.resourceErrors === undefined
                  ? {}
                  : { resourceErrors: current.resourceErrors }),
              });
            }
          }
        }
      }
      for (const id of changedGoals) {
        resources.threadGoals.refreshThread(connectionId, id);
      }
      const receiptThreads: Thread[] = [];
      for (const threadId of receiptThreadIds) {
        const thread = projectedThreads.get(threadId)?.after;
        if (thread !== undefined) {
          receiptThreads.push(thread);
        }
      }
      await reconcileDeliveredCommandReceipts(connectionId, receiptThreads);
      for (const threadId of deliveredReceiptThreads) {
        // `queue/changed: delivered` should be followed by the canonical
        // `turn/started` frame. Do not put an authoritative network read in
        // the ordered projection lane: doing so holds that lifecycle frame
        // (and the visible Running state) behind thread/resume. The repair
        // remains a fallback for a genuinely missed canonical frame, but
        // it runs independently of live event publication.
        void sync
          .repairThreadProjection(connectionId, threadId)
          .then(async (repaired) => {
            if (repaired === null) {
              throw new Error(`Accepted message receipt repair returned no thread for ${threadId}`);
            }
            await reconcileDeliveredCommandReceipts(connectionId, [repaired.thread]);
          })
          .catch(() => {
            appLogger.warn({
              event: "command_receipt.background_repair.failed",
              fields: { connectionId, threadId },
            });
          });
      }
      // Also for a root that is not open: its thread-list row shows whether its agents work.
      for (const rootThreadId of subagentRoots) {
        void catalog.refreshSubagents(connectionId, rootThreadId).catch(() => {
          appLogger.warn({
            event: "subagent.event_refresh.failed",
            fields: { connectionId, threadId: rootThreadId },
          });
        });
      }
      return projected;
    },
    async applySnapshot(connectionId, snapshots, cursor) {
      sync.invalidateHistoryReads(connectionId);
      details.invalidateHistoryExhaustion(connectionId);
      await projection.applySnapshot(connectionId, snapshots, cursor);
      await catalog.refreshThreadPins(connectionId);
      // Catalog snapshots persist receipt evidence, but not canonical turn
      // content. Retain the native receipt until detail persistence takes over.
    },
  };
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

/** Merges a project another device (or this one) added, pinned or unpinned. */
function applyProjectChange(
  projects: Pick<RemoteProjectCatalogModel, "mergeProject">,
  connectionId: string,
  params: unknown,
): void {
  try {
    projects.mergeProject(connectionId, parseAddedRemoteProject(params));
  } catch {
    // The parser's message names only the invalid field; the payload stays out of logs.
    appLogger.warn({ event: "project.changed.invalid" });
  }
}
