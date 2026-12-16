/**
 * Process-lifetime forge and review read models bound to the existing V1
 * session authority. Constructed once at module evaluation, like the other
 * runtime owners; feature adapters and route composition consume them.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";

import { appLogger } from "../observability/logger";
import type { ForgeLinkAuthority } from "./forgeLinkTargets";
import { configureForgeQueryConnectivity } from "./forgeQueryConnectivity";
import { createForgeResources } from "./forgeResources";
import { createPullRequestLinkResources } from "./pullRequestLinkResources";
import { createReviewResources } from "./reviewResources";
import { rpcAfterAttach, workspaceQueryClient, workspaceRuntime } from "./workspace-runtime";

const QUERY_CACHE_WRITE_THROTTLE_MS = 1000;
const getSession = (connectionId: string) => workspaceRuntime.supervisor?.session(connectionId);

configureForgeQueryConnectivity();

/** Reports a catalog descriptor dropped by the contract; only its opaque id is logged. */
export function reportDroppedForgeAction(actionId: string): void {
  appLogger.warn({ event: "forge.action.dropped", fields: { actionId } });
}

/** Forge accounts, PR lists, overviews, files and activity. */
export const forgeResources = createForgeResources({
  getSession,
  persister: createAsyncStoragePersister({
    key: "CODEWIDE_FORGE_QUERY_CACHE_V1",
    storage: AsyncStorage,
    throttleTime: QUERY_CACHE_WRITE_THROTTLE_MS,
  }),
  queryClient: workspaceQueryClient,
  reportDroppedAction: reportDroppedForgeAction,
  rpcAfterAttach,
});

/** Drafts, guides and hunk catalogs keyed by diff source. */
export const reviewResources = createReviewResources({
  getSession,
  queryClient: forgeResources.queryClient,
  rpcAfterAttach,
});

/** PR badges of visible thread rows. */
export const pullRequestLinkResources = createPullRequestLinkResources({
  getSession,
  rpcAfterAttach,
});

/** Resolve URLs using the same account directory and attached transport as the catalog. */
export const forgeLinkAuthority: ForgeLinkAuthority = {
  directory: async (connectionId) => {
    await forgeResources.restored;
    return forgeResources.queryClient.query(forgeResources.accounts.options({ connectionId }));
  },
  resolve: async (connectionId, pluginId, url) => {
    const session = getSession(connectionId);
    if (session === undefined) {
      throw new Error("Server is unavailable");
    }
    return rpcAfterAttach<unknown>(session, "companion/pullRequest/resolveLink", { pluginId, url });
  },
};
