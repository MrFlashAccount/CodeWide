import { QueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { randomUUID } from "expo-crypto";
import { Platform } from "react-native";
import { appLogger } from "../observability/logger";
import { createGlobalSupervisorWebRtcSession } from "../native/globalSupervisorWebRtcSession";
import type { GlobalSupervisorWebRtcSessionFactory } from "../native/globalSupervisorWebRtcSessionContract";
import { acquireGlobalVoiceForegroundLease } from "../native/globalVoiceForegroundLease.native";
import { NativeEngineSupervisor } from "../native/native-engine";
import { purgeCachedConnectionAttachments } from "../native/attachment-cache/cached-transfer";
import { companionConnectionTransport } from "../native/companionTransport";
import {
  enqueueNativeCommand,
  listNativeCommands,
  mintNativeSession,
  getMicrophonePermission,
  requestMicrophonePermission,
} from "../native/native-transport";
import { assertSecureCryptoRuntime } from "../polyfills/secure-crypto";
import {
  createAccountRateLimitsDatabase,
  type AccountRateLimitsDatabase,
} from "./account-rate-limits-database";
import { createAccountRateLimitsLoader } from "./account-rate-limits-loader";
import { createCatalogRuntime } from "./catalog-runtime";
import { createCommandDelivery, createCommandDeliveryProjection } from "./command-delivery";
import { nativeCommandSettlements } from "./nativeCommandSettlement";
import {
  createConnectionProfileDatabase,
  type ConnectionProfileDatabase,
} from "./connection-profile-database";
import { connectionStateSeed, migrateConnectionProfiles } from "./connection-runtime";
import { createConnectionStateModel, type ConnectionStateModel } from "./connection-state-model";
import { FileTransferController } from "./file-transfer-controller";
import {
  createPendingRequestDatabase,
  type PendingRequestDatabase,
} from "./pending-request-database";
import { createPrivateTransferAccess, readPrivateAssetText } from "./private-transfer";
import { deleteConnectionQuestionDrafts } from "./questionDraftStorage";
import {
  configureTelemetryAppVersion,
  configureTelemetryTransport,
  recordOperationalTelemetryEvent,
} from "./telemetry";
import { createThreadDetailDatabase, type ThreadDetailDatabase } from "./thread-detail-database";
import { createThreadResourceLoader } from "./thread-resource-loader";
import { createThreadSummaryDatabase, type ThreadSummaryDatabase } from "./thread-summary-database";
import type { GlobalSupervisorBindingOwner } from "./globalSupervisorBinding";
import { createGlobalSupervisorAttentionOwner } from "./globalSupervisorAttention";
import { createGlobalSupervisorAttentionProjection } from "./globalSupervisorAttentionProjection";
import { createGlobalSupervisorAttentionStorage } from "./globalSupervisorAttentionStorage";
import { createGlobalSupervisorRuntime } from "./globalSupervisorRuntime";
import { createGlobalSupervisorRuntimeIngress } from "./globalSupervisorRuntimeIngress";
import { createGlobalVoicePreviewRuntime } from "./globalVoicePreviewRuntime";
import { hydrateGlobalVoiceOrbStylePreference } from "./globalVoiceOrbStylePreference";
import { decodeGlobalVoicePreference, GLOBAL_VOICE_PREFERENCE_ID } from "./globalVoicePreferences";
import {
  decodePersonalVoiceFilterPreferences,
  PERSONAL_VOICE_FILTER_PREFERENCE_ID,
} from "./personalVoiceFilterPreferences";
import {
  createGlobalSupervisorWorkspaceBinding,
  createGlobalSupervisorWorkspaceSystemRequests,
} from "./globalSupervisorWorkspaceRuntime";
import {
  deliverServerRequestResponse,
  respondToPendingServerRequest,
} from "./serverRequestDelivery";
import { readGlobalSupervisorWorkCatalog } from "./globalSupervisorWorkCatalog";
import { createThreadSyncProjection } from "./thread-sync-projection";
import { remoteProjectCatalogModel } from "./remoteProjectCatalog";
import { applyServerRowLiveActivity, clearConnectionLiveActivity } from "./threadLiveActivity";
import { createThreadListStream } from "./threadListStream";
import { createThreadSyncReconnect } from "./thread-sync-reconnect";
import { createThreadSyncRemoteLoader } from "./thread-sync-remote-loader";
import { createThreadSyncRuntime } from "./thread-sync-runtime";
import { hydratePeleDiagramRendererPreference } from "./peleDiagramRendererPreference";
import { hydratePaneSplitPreferences } from "./paneSplitPreferences";
import { hydrateTimelineRowPremeasurementPreference } from "./timelineRowPremeasurementPreference";
import {
  createThreadUiStateDatabase,
  type ThreadUiStateDatabase,
} from "./thread-ui-state-database";
import { createTurnControlsLoader } from "./turn-controls-loader";
import type { TurnControlsRow, TurnControlsValue } from "./turn-controls-types";
import { VoiceInputController } from "./voice-input-controller";
import { createV1MicrophoneLeaseRegistry } from "./v1MicrophoneLease";
import { getUserPreferencesDatabase } from "./user-preferences-database";
import {
  decodeVoiceAssistantPersonality,
  VOICE_ASSISTANT_PERSONALITY_PREFERENCE_ID,
} from "./voiceAssistantPersonality";
import { createVoiceTransport } from "./voice-transport";
import { hydrateVoiceHandoffPreference } from "./voiceHandoffPreference";
import { globalSupervisorConnectionReadiness } from "./globalSupervisorConnectionReadiness";
import {
  decodeVoiceAssistantBackgroundModelPreference,
  resolveVoiceAssistantBackgroundModel,
  VOICE_ASSISTANT_BACKGROUND_MODEL_PREFERENCE_ID,
} from "./voiceAssistantBackgroundModel";
import { createVoiceAssistantModelCatalog } from "./voiceAssistantModelCatalog";
import { hostDeclaresCapability } from "./agentProviders";
import { createAgentProvidersResource } from "./agentProvidersResource";
import { forgeSnapshotCache } from "./forgeSnapshotCache";
import {
  createWorkspaceResourceDatabase,
  type WorkspaceResourceDatabase,
} from "./workspace-resource-database";
import type { WorkspaceSyncSupervisor } from "./workspace-session";
import { createWorkspaceSession } from "./workspace-session";
import { createWorkspaceTelemetryUpload } from "./workspace-telemetry";

export type WorkspaceRuntimeSnapshot = {
  accountRateLimits: AccountRateLimitsDatabase | null;
  connectionProfiles: ConnectionProfileDatabase | null;
  connectionState: ConnectionStateModel | null;
  error: string | null;
  pendingRequests: PendingRequestDatabase | null;
  ready: boolean;
  resources: WorkspaceResourceDatabase | null;
  threadDetails: ThreadDetailDatabase | null;
  threadSummaries: ThreadSummaryDatabase | null;
  threadUiState: ThreadUiStateDatabase | null;
};

class WorkspaceRuntime {
  readonly native = Platform.OS === "android";
  snapshot: WorkspaceRuntimeSnapshot = {
    accountRateLimits: null,
    connectionProfiles: null,
    connectionState: null,
    error: null,
    pendingRequests: null,
    ready: !this.native,
    resources: null,
    threadDetails: null,
    threadSummaries: null,
    threadUiState: null,
  };
  readonly listeners = new Set<() => void>();
  supervisor: WorkspaceSyncSupervisor | null = null;
  globalSupervisorBinding: GlobalSupervisorBindingOwner | null = null;
  voiceController: VoiceInputController | null = null;
  fileTransferController: FileTransferController | null = null;
  startPromise: Promise<void> | null = null;
  profileSubscription: { unsubscribe: () => void } | null = null;
  connectionStateSubscription: { unsubscribe: () => void } | null = null;

  get resourceDatabase(): WorkspaceResourceDatabase {
    const database = this.snapshot.resources;
    if (database === null) {
      throw new Error("Workspace resources are not ready");
    }
    return database;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): WorkspaceRuntimeSnapshot => this.snapshot;

  update(patch: Partial<WorkspaceRuntimeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  enabledConnectionIds(): string[] {
    return (
      this.snapshot.connectionProfiles?.collection.toArray
        .filter((row) => row.enabled)
        .map((row) => row.id) ?? []
    );
  }
}

/** One client for process-owned workspace queries, mounted by the application provider. */
export const workspaceQueryClient = new QueryClient();

async function ensureWorkspaceRuntimeStarted(): Promise<void> {
  if (!workspaceRuntime.native) {
    return;
  }
  if (workspaceRuntime.startPromise !== null) {
    return workspaceRuntime.startPromise;
  }
  workspaceRuntime.startPromise = startWorkspaceRuntime().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "unknown startup error";
    workspaceRuntime.update({ error: message, ready: true });
    workspaceRuntime.startPromise = null;
  });
  return workspaceRuntime.startPromise;
}

async function startWorkspaceRuntime(): Promise<void> {
  let startupStage = "secure runtime";
  let createdThreadDetails: ThreadDetailDatabase | null = null;
  try {
    assertSecureCryptoRuntime();
    startupStage = "local database";
    const profiles = createConnectionProfileDatabase();
    const connectionState = createConnectionStateModel();
    const globalSupervisor = await createGlobalSupervisorWorkspaceBinding({
      backgroundSettings: readVoiceAssistantBackgroundModel,
      getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
      personality: readVoiceAssistantPersonality,
      randomUUID,
      rpcAfterAttach,
    });
    workspaceRuntime.globalSupervisorBinding = globalSupervisor.binding;
    const summaries = createThreadSummaryDatabase({
      listRace: threadListStream.race,
      onServerRows: applyServerRowLiveActivity,
    });
    const details = createThreadDetailDatabase();
    details.setRemoteLoader(createThreadSyncRemoteLoader(details, workspaceThreadSync));
    createdThreadDetails = details;
    const pendingRequests = createPendingRequestDatabase();
    const threadUiState = createThreadUiStateDatabase();
    const resources = createWorkspaceResourceDatabase(workspaceQueryClient);
    const accountRateLimits = createAccountRateLimitsDatabase();
    workspaceRuntime.voiceController = new VoiceInputController(resources, v1MicrophoneLeases);
    workspaceRuntime.fileTransferController = new FileTransferController(resources);
    // Publish the local-first stores before hydration, migrations and the
    // connection engine finish. The workspace can paint immediately while
    // its reactive stores fill from disk in the background.
    workspaceRuntime.update({
      accountRateLimits,
      connectionProfiles: profiles,
      connectionState,
      error: null,
      pendingRequests,
      ready: false,
      resources,
      threadDetails: details,
      threadSummaries: summaries,
      threadUiState,
    });
    summaries.setRenameHandler(async (connectionId, threadId, name) => {
      await enqueueNativeCommand(connectionId, `thread-name-${randomUUID()}`, "thread/name/set", {
        name,
        threadId,
      });
    });
    await Promise.all([
      globalSupervisorAttention.ready,
      hydrateGlobalVoiceOrbStylePreference(),
      hydratePeleDiagramRendererPreference(),
      hydratePaneSplitPreferences(),
      hydrateTimelineRowPremeasurementPreference(),
      hydrateVoiceHandoffPreference(),
      details.prepare(),
      profiles.collection.preload(),
      pendingRequests.collection.preload(),
      threadUiState.ready,
      resources.turnControls.preload(),
      accountRateLimits.collection.preload(),
    ]);
    startupStage = "profile migration";
    const initialProfiles = await migrateConnectionProfiles(profiles, () => {
      startupStage = "native credential projection";
    });

    startupStage = "connection engine";
    const systemRequests = createGlobalSupervisorWorkspaceSystemRequests({
      attention: globalSupervisorAttention,
      binding: globalSupervisor.binding,
      currentConnections: () => currentConnections(),
      currentPendingRequests: () => pendingRequests.collection.toArray,
      getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
      isRpcAvailable: (connectionId) =>
        connectionState.rows$.peek().find((candidate) => candidate.connectionId === connectionId)
          ?.rpcAvailable === true,
      isSupervisorActive: () => globalSupervisorRuntime.isActive(),
      now: () => Date.now(),
      readAttachmentText: async ({ connectionId, limit, offset, path }) =>
        readPrivateAssetText(
          { kind: "path", path },
          async (forceRefresh = false) => transferAccess(connectionId, forceRefresh),
          {
            accept:
              "text/markdown, text/plain;q=0.9, application/json;q=0.8, application/xml;q=0.7, */*;q=0.1",
            limit,
            offset,
          },
        ),
      readWorkCatalog: async () => readGlobalSupervisorWorkCatalog(summaries),
      respond: async (request) => deliverServerRequestResponse(request),
      respondToPendingRequest: async (request, result) =>
        respondToPendingServerRequest({ database: pendingRequests, pending: request, result }),
      rpcAfterAttach,
      sendSystemText: async (request) => commandDelivery.sendSystemTextWithCommandId(request),
      targetPolicy: globalSupervisor.targetPolicy,
    });
    const projectCommandDelivery = createCommandDeliveryProjection(details, summaries);
    // Assigned below once connection state exists; generations seen earlier need no repair.
    let reconnect: ReturnType<typeof createThreadSyncReconnect> | null = null;
    const nativeSupervisorOptions: ConstructorParameters<typeof NativeEngineSupervisor>[0] = {
      connectionState: {
        setConnectionPath: connectionState.setPath,
        setConnectionState(connectionId, state, diagnostic, rpcAvailable) {
          connectionState.setState(connectionId, state, diagnostic, rpcAvailable);
        },
      },
      desiredInterest: (connectionId) => workspaceThreadSync.interest.threadIds(connectionId),
      onEvents: (connectionId, events) => {
        globalSupervisorIngress.publishThreadEvents(connectionId, events);
      },
      onLiveRealtime: (connectionId, event) => {
        globalSupervisorIngress.publishLive(connectionId, event);
      },
      onOutboxChange: (delivery) => {
        projectCommandDelivery(delivery);
        nativeCommandSettlements.observe(delivery);
      },
      onPendingRequests: (connectionId, requests) => {
        pendingRequests.replace(connectionId, requests);
        void globalSupervisorAttention
          .ingestPendingRequests(connectionId, requests)
          .catch((error: unknown) => {
            appLogger.warnCaught({
              error,
              event: "global_supervisor.attention_request_ingest.failed",
            });
          });
        void systemRequests.replace(connectionId, requests).catch(() => {
          appLogger.warn({
            event: "global_supervisor.tool_dispatch.failed",
            fields: { failureKind: "boundedDispatchFailure" },
          });
        });
      },
      onThreadListStream: (connectionId, signal) => {
        const acceptance = threadListStream.accept(connectionId, signal);
        if (signal.kind === "generation") {
          reconnect?.observeGeneration(connectionId, signal.generation);
        }
        return acceptance;
      },
      projection: createGlobalSupervisorAttentionProjection(
        createThreadSyncProjection({
          accountRateLimits,
          agentProviders,
          catalog: workspaceCatalog,
          details,
          projects: remoteProjectCatalogModel,
          resources,
          summaries,
          sync: workspaceThreadSync,
        }),
        globalSupervisorAttention,
      ),
    };
    const supervisor: WorkspaceSyncSupervisor = new NativeEngineSupervisor(nativeSupervisorOptions);
    workspaceRuntime.supervisor = supervisor;
    workspaceCatalog.bindSummaryDemand(summaries);
    connectionState.reconcileProfiles(
      initialProfiles.map((connection) => ({
        connectionId: connection.id,
        enabled: connection.enabled,
        id: connection.id,
      })),
    );
    supervisor.replaceConnections(initialProfiles);
    startupStage = "global supervisor binding recovery";
    try {
      await globalSupervisor.binding.reconcile();
    } catch {
      appLogger.warn({
        event: "global_supervisor.binding_reconcile.deferred",
        fields: { failureKind: "homeUnavailable" },
      });
    }
    startupStage = "thread summary projection";
    await summaries.prepare();
    // Kotlin owns the only durable command ledger. The UI cache is a reconstructable
    // read model, so startup reads the native snapshot only for state that is
    // already active (thread deletion) and never persists a second outbox copy.
    try {
      await summaries.reconcileCommands(await listNativeCommands());
    } catch (error) {
      appLogger.warnCaught({ error, event: "workspace.native_command.reconcile.failed" });
    }
    workspaceRuntime.profileSubscription?.unsubscribe();
    workspaceRuntime.profileSubscription = profiles.collection.subscribeChanges(() => {
      const currentProfiles = profiles.project();
      globalSupervisor.binding
        .invalidateDeletedConnections(new Set(currentProfiles.map((profile) => profile.id)))
        .catch((error: unknown) => {
          appLogger.warnCaught({ error, event: "global_supervisor.binding_invalidation.failed" });
        });
      connectionState.reconcileProfiles(currentProfiles.map(connectionStateSeed));
      supervisor.replaceConnections(currentProfiles);
    });
    workspaceRuntime.connectionStateSubscription?.unsubscribe();
    const reconnectOwner = createThreadSyncReconnect({
      catalog: workspaceCatalog,
      details,
      readConnection: (connectionId) =>
        connectionState.rows$.peek().find((row) => row.connectionId === connectionId),
      refreshAccountRateLimits,
      refreshAgentProviders: async (connectionId) => agentProviders.refresh(connectionId),
      refreshGoals: resources.threadGoals.refreshConnection,
      sync: workspaceThreadSync,
    });
    reconnect = reconnectOwner;
    const connectionChanges = connectionState.subscribeChanges(reconnectOwner.accept, {
      includeInitialState: true,
    });
    workspaceRuntime.connectionStateSubscription = {
      unsubscribe() {
        connectionChanges.unsubscribe();
        reconnectOwner.close();
      },
    };
    workspaceRuntime.update({
      accountRateLimits,
      connectionProfiles: profiles,
      connectionState,
      error: null,
      pendingRequests,
      ready: true,
      resources,
      threadDetails: details,
      threadSummaries: summaries,
      threadUiState,
    });
    workspaceCatalog.registerLifecycle(workspaceThreadSync.bindForegroundRepair(supervisor));
  } catch (error) {
    if (createdThreadDetails !== null) {
      if (workspaceRuntime.snapshot.threadDetails === createdThreadDetails) {
        workspaceRuntime.update({ threadDetails: null });
      }
      try {
        await createdThreadDetails.close();
      } catch (error) {
        appLogger.warnCaught({ error: error, event: "workspace.thread_detail.close_failed" });
      }
    }
    const message = error instanceof Error ? error.message : "unknown startup error";
    throw new Error(`Local runtime startup failed (${startupStage}): ${message}`, { cause: error });
  }
}

const workspaceRuntime = new WorkspaceRuntime();
const v1MicrophoneLeases = createV1MicrophoneLeaseRegistry(randomUUID);
const { currentConnections, forgetHttpAuthorization, rpcAfterAttach, scopedHttpAuthorization } =
  createWorkspaceSession({
    mintNativeSession,
    projectConnections: () => workspaceRuntime.snapshot.connectionProfiles?.project() ?? [],
    randomUUID,
  });
const globalSupervisorIngress = createGlobalSupervisorRuntimeIngress();
/** Owns pushed thread-list rows and the cursor race shared with catalog pages. */
const threadListStream = createThreadListStream({
  applyRows: async (connectionId, generation, frame) => {
    await workspaceRuntime.snapshot.threadSummaries?.applyServerRows(
      connectionId,
      generation,
      frame,
    );
  },
});
const globalSupervisorAttention = createGlobalSupervisorAttentionOwner({
  now: () => Date.now(),
  storage: createGlobalSupervisorAttentionStorage(),
});

/** Settles the existing home-deletion contract against the saved local profiles. */
export async function invalidateDeletedConnectionBindings(): Promise<void> {
  const binding = workspaceRuntime.globalSupervisorBinding;
  if (binding === null) {
    throw new Error("Global Voice binding is not ready");
  }
  await binding.invalidateDeletedConnections(
    new Set(currentConnections().map((profile) => profile.id)),
  );
}

/** Erases the removed connection's local data before its saved profile disappears. */
export async function deleteLocalConnectionData(connectionId: string): Promise<void> {
  const snapshot = workspaceRuntime.snapshot;
  requireConnectionDataReady(snapshot);
  workspaceRuntime.fileTransferController?.deleteConnection(connectionId);
  await globalSupervisorAttention.deleteConnection(connectionId);
  await snapshot.pendingRequests?.deleteConnection(connectionId);
  await snapshot.threadDetails?.deleteConnection(connectionId);
  await snapshot.threadSummaries?.deleteConnection(connectionId);
  clearConnectionLiveActivity(connectionId);
  threadListStream.forgetConnection(connectionId);
  await snapshot.threadUiState?.deleteConnection(connectionId);
  await snapshot.accountRateLimits?.deleteConnection(connectionId);
  await snapshot.resources?.deleteConnection(connectionId);
  await deleteConnectionQuestionDrafts(connectionId);
  await purgeCachedConnectionAttachments(connectionId);
  await forgeSnapshotCache.deleteConnection(connectionId);
}

function requireConnectionDataReady(snapshot: WorkspaceRuntimeSnapshot): void {
  const stores = [
    snapshot.pendingRequests,
    snapshot.threadDetails,
    snapshot.threadSummaries,
    snapshot.threadUiState,
    snapshot.accountRateLimits,
    snapshot.resources,
  ];
  if (stores.some((store) => store === null)) {
    throw new Error("Local server data is not ready for deletion");
  }
}
const userPreferences = getUserPreferencesDatabase();

async function readVoiceAssistantPersonality() {
  await userPreferences.ready;
  return decodeVoiceAssistantPersonality(
    userPreferences.collection.get(VOICE_ASSISTANT_PERSONALITY_PREFERENCE_ID)?.value,
  );
}

async function readVoiceAssistantBackgroundModel(connectionId: string) {
  await userPreferences.ready;
  const preference = decodeVoiceAssistantBackgroundModelPreference(
    userPreferences.collection.get(VOICE_ASSISTANT_BACKGROUND_MODEL_PREFERENCE_ID)?.value,
  );
  const controls = await loadTurnControls(connectionId, "", {
    mode: "refresh",
    sections: ["models"],
  });
  const resolved = resolveVoiceAssistantBackgroundModel(preference, controls.models);
  return resolved;
}

const startConfiguredGlobalVoiceWebRtc: GlobalSupervisorWebRtcSessionFactory = async (options) => {
  if (options.mode === "preview") {
    return createGlobalSupervisorWebRtcSession(options);
  }
  await userPreferences.ready;
  const personalVoiceFilterEnabled = decodePersonalVoiceFilterPreferences(
    userPreferences.collection.get(PERSONAL_VOICE_FILTER_PREFERENCE_ID)?.value,
  ).enabled;
  return createGlobalSupervisorWebRtcSession({
    initiallyMuted: options.initiallyMuted,
    mode: "interactive",
    onPlaybackLevel: options.onPlaybackLevel,
    onTerminal: options.onTerminal,
    personalVoiceFilterEnabled,
  });
};

export const globalSupervisorRuntime = createGlobalSupervisorRuntime({
  acquireForegroundLease: acquireGlobalVoiceForegroundLease,
  attention: globalSupervisorAttention,
  backgroundSettings: readVoiceAssistantBackgroundModel,
  binding() {
    const binding = workspaceRuntime.globalSupervisorBinding;
    if (binding === null) {
      throw new Error("Global Voice binding is not ready");
    }
    return binding;
  },
  connectionReadiness: (connectionId) =>
    globalSupervisorConnectionReadiness(workspaceRuntime.snapshot.connectionState, connectionId),
  enabledConnectionIds: () => workspaceRuntime.enabledConnectionIds(),
  ensureStarted: ensureWorkspaceRuntimeStarted,
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  getSupervisor: () => workspaceRuntime.supervisor,
  hostDeclaresCapability: (connectionId, capability) =>
    hostDeclaresCapability(agentProviders.state$[connectionId]?.peek(), capability),
  ingress: globalSupervisorIngress,
  isRpcAvailable: (connectionId) =>
    workspaceRuntime.snapshot.connectionState?.rows$
      .peek()
      .find((candidate) => candidate.connectionId === connectionId)?.rpcAvailable === true,
  microphoneLeases: v1MicrophoneLeases,
  now: () => Date.now(),
  personality: readVoiceAssistantPersonality,
  preferredVoice: async () => {
    await userPreferences.ready;
    return decodeGlobalVoicePreference(
      userPreferences.collection.get(GLOBAL_VOICE_PREFERENCE_ID)?.value,
    );
  },
  randomUUID,
  recordStartupStage: (event) => {
    recordOperationalTelemetryEvent(event.connectionId, {
      name: "global_voice.startup_stage",
      sessionId: event.activationId,
      tags: { stage: event.stage },
      threadId: event.threadId,
    });
  },
  requestMicrophonePermission: async () =>
    getMicrophonePermission() === "granted" ? "granted" : requestMicrophonePermission(),
  rpcAfterAttach,
  startWebRtc: startConfiguredGlobalVoiceWebRtc,
});

export const globalVoicePreviewRuntime = createGlobalVoicePreviewRuntime({
  binding() {
    const binding = workspaceRuntime.globalSupervisorBinding;
    if (binding === null) {
      throw new Error("Global Voice binding is not ready");
    }
    return binding;
  },
  enabledConnectionIds: () => workspaceRuntime.enabledConnectionIds(),
  ensureStarted: ensureWorkspaceRuntimeStarted,
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  getSupervisor: () => workspaceRuntime.supervisor,
  ingress: globalSupervisorIngress,
  isRpcAvailable: (connectionId) =>
    workspaceRuntime.snapshot.connectionState?.rows$
      .peek()
      .find((candidate) => candidate.connectionId === connectionId)?.rpcAvailable === true,
  microphoneLeases: v1MicrophoneLeases,
  randomUUID,
  rpcAfterAttach,
  startWebRtc: createGlobalSupervisorWebRtcSession,
});

const uploadTelemetryBatch = createWorkspaceTelemetryUpload({
  connectionTransport: companionConnectionTransport,
  currentConnections,
  isRpcAvailable: (connectionId) =>
    workspaceRuntime.snapshot.connectionState?.rows$
      .peek()
      .find((candidate) => candidate.connectionId === connectionId)?.rpcAvailable === true,
  scopedHttpAuthorization,
});
configureTelemetryTransport(uploadTelemetryBatch);
configureTelemetryAppVersion(Constants.expoConfig?.version);
const workspaceThreadSync = createThreadSyncRuntime({
  clearInvalidationArchived: (key) => {
    workspaceCatalog.clearInvalidationArchived(key);
  },
  declareInterest: async (connectionId, threadIds) => {
    const supervisor = workspaceRuntime.supervisor;
    if (supervisor === null) {
      throw new Error("Workspace sync supervisor is not running");
    }
    await supervisor.interest(connectionId, threadIds);
  },
  getDetails: () => workspaceRuntime.snapshot.threadDetails,
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  getSummaries: () => workspaceRuntime.snapshot.threadSummaries,
  readInvalidationArchived: (key) => workspaceCatalog.readInvalidationArchived(key),
  refreshSubagents: async (connectionId, threadId) =>
    workspaceCatalog.refreshSubagents(connectionId, threadId),
  refreshThreadCatalog: async (connectionId) => workspaceCatalog.refreshThreadCatalog(connectionId),
  rpcAfterAttach,
  transferAccess: async (connectionId, forceRefresh) => transferAccess(connectionId, forceRefresh),
});

const workspaceCatalog = createCatalogRuntime({
  desiredThreadId: (connectionId) => workspaceThreadSync.desiredThreadId(connectionId),
  enabledConnectionIds: () => workspaceRuntime.enabledConnectionIds(),
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  getSummaries: () => workspaceRuntime.snapshot.threadSummaries,
  listGeneration: (connectionId) => threadListStream.race.generation(connectionId),
  readThread: async (connectionId, threadId, cached, authoritative, repairShortWindow) =>
    workspaceThreadSync.readThread(
      connectionId,
      threadId,
      cached,
      authoritative,
      repairShortWindow,
    ),
  setListStreamVisible: async (connectionId, visible) => {
    const supervisor = workspaceRuntime.supervisor;
    if (supervisor === null) {
      throw new Error("Workspace sync supervisor is not running");
    }
    await supervisor.listStreamVisible(connectionId, visible);
  },
});

// Runtime startup belongs to the application module, not to the lifetime of a
// React screen. Android keeps the native connection service alive while the
// UI observes the resulting local-first collections.

const retryStartup = async (): Promise<void> => {
  if (!workspaceRuntime.native || workspaceRuntime.snapshot.error === null) {
    return;
  }
  workspaceRuntime.startPromise = null;
  workspaceRuntime.update({ error: null, ready: false });
  await ensureWorkspaceRuntimeStarted();
};

const startVoiceTranscription = createVoiceTransport({
  getEnabledSession(connectionId) {
    const connection = currentConnections().find((candidate) => candidate.id === connectionId);
    if (connection === undefined || !connection.enabled) {
      return undefined;
    }
    return workspaceRuntime.supervisor?.session(connectionId);
  },
  rpcAfterAttach,
});

const loadTurnControls = createTurnControlsLoader({
  getResources: () => workspaceRuntime.snapshot.resources,
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  rpcAfterAttach,
});

/** Provider status, sign-in state and host capabilities of every server. */
export const agentProviders = createAgentProvidersResource({
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  rpcAfterAttach,
});

async function voiceAssistantModelConnectionId(): Promise<string> {
  await ensureWorkspaceRuntimeStarted();
  const binding = await workspaceRuntime.globalSupervisorBinding?.read();
  if (binding?.status === "ready") {
    return binding.home.connectionId;
  }
  if (binding?.status === "creating") {
    return binding.homeConnectionId;
  }
  const connectionId = workspaceRuntime.enabledConnectionIds()[0];
  if (connectionId === undefined) {
    throw new Error("Connect a server before choosing a Voice Assistant model");
  }
  return connectionId;
}

function latestVoiceAssistantModels(
  rows: readonly TurnControlsRow[] | undefined,
  connectionId: string,
): readonly TurnControlsValue["models"][number][] | null {
  if (rows === undefined) {
    return null;
  }
  let latest: (typeof rows)[number] | null = null;
  for (const row of rows) {
    if (isUsableVoiceAssistantModelRow(row, connectionId) && isNewerRow(row, latest)) {
      latest = row;
    }
  }
  return modelListFromRow(latest);
}

function isUsableVoiceAssistantModelRow(row: TurnControlsRow, connectionId: string): boolean {
  return row.connectionId === connectionId && row.value !== null && row.value.models.length > 0;
}

function isNewerRow(candidate: TurnControlsRow, current: TurnControlsRow | null): boolean {
  return current === null || candidate.updatedAt > current.updatedAt;
}

function modelListFromRow(
  row: TurnControlsRow | null,
): readonly TurnControlsValue["models"][number][] | null {
  if (row === null || row.value === null) {
    return null;
  }
  return row.value.models;
}

export const globalVoiceModelCatalog = createVoiceAssistantModelCatalog(
  voiceAssistantModelConnectionId,
  async (connectionId) => {
    const cached = latestVoiceAssistantModels(
      workspaceRuntime.snapshot.resources?.turnControls.toArray,
      connectionId,
    );
    if (cached !== null) {
      return cached;
    }
    const controls = await loadTurnControls(connectionId, "", {
      mode: "refresh",
      sections: ["models"],
    });
    return controls.models;
  },
);

const refreshAccountRateLimits = createAccountRateLimitsLoader({
  getDatabase: () => workspaceRuntime.snapshot.accountRateLimits,
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  rpcAfterAttach,
});

const transferAccess = createPrivateTransferAccess({
  connectionTransport: companionConnectionTransport,
  currentConnections,
  scopedHttpAuthorization,
});

export {
  currentConnections,
  forgetHttpAuthorization,
  loadTurnControls,
  refreshAccountRateLimits,
  retryStartup,
  rpcAfterAttach,
  scopedHttpAuthorization,
  startVoiceTranscription,
  transferAccess,
  workspaceCatalog,
  workspaceRuntime,
  workspaceThreadSync,
};
export const commandDelivery = createCommandDelivery(
  () => workspaceRuntime.snapshot.threadDetails,
  randomUUID,
);
export const workspaceThreadResources = createThreadResourceLoader({
  getResources: () => workspaceRuntime.resourceDatabase,
  getSession: (connectionId) => workspaceRuntime.supervisor?.session(connectionId),
  readRecencyAt: async (connectionId, threadId) =>
    (await workspaceRuntime.snapshot.threadSummaries?.get(connectionId, threadId))?.recencyAt ??
    null,
  rpcAfterAttach,
});
function startWorkspaceRuntimeInBackground(): void {
  ensureWorkspaceRuntimeStarted().catch((error: unknown) => {
    workspaceRuntime.update({
      error: error instanceof Error ? error.message : "unknown startup error",
      ready: true,
    });
  });
}
startWorkspaceRuntimeInBackground();
