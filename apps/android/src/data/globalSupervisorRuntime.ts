import { RpcResponseError } from "@codewide/sync-client";
import { isAgentCapabilityUnsupported } from "./agentCapabilityError";

import type { NativeLiveRealtimeEvent } from "../native/native-engine-contract";
import type { MicrophonePermission } from "../native/native-transport";
import { appLogger } from "../observability/logger";
import type {
  GlobalSupervisorWebRtcSession,
  GlobalSupervisorWebRtcSessionFactory,
} from "../native/globalSupervisorWebRtcSessionContract";
import {
  globalSupervisorQualifiedChatRef,
  type GlobalSupervisorBinding,
  type GlobalSupervisorBindingOwner,
  type GlobalSupervisorQualifiedChatRef,
} from "./globalSupervisorBinding";
import {
  createGlobalSupervisorAttentionDeliverySession,
  type GlobalSupervisorAttentionDeliverySession,
} from "./globalSupervisorAttentionDelivery";
import type { GlobalSupervisorAttentionOwner } from "./globalSupervisorAttention";
import { createGlobalSupervisorEventSignalSession } from "./globalSupervisorEventSignals";
import { globalSupervisorLimitsV1 } from "./globalSupervisorLimitsV1";
import { createGlobalSupervisorSpeechState } from "./globalSupervisorSpeechState";
import {
  appendGlobalSupervisorUnsolicited,
  createGlobalSupervisorUnsolicitedAdmission,
  type GlobalSupervisorUnsolicitedAdmission,
} from "./globalSupervisorUnsolicitedAdmission";
import {
  createGlobalSupervisorStartupContextOwner,
  type GlobalSupervisorStartupContextOwner,
} from "./globalSupervisorStartupContext";
import { createGlobalSupervisorMediaOwner } from "./globalSupervisorMediaOwner";
import { createGlobalSupervisorRecoveryNotice } from "./globalSupervisorRecoveryNotice";
import { assertVoiceStartActive } from "./globalVoiceCancellation";
import {
  createGlobalSupervisorReconnectOwner,
  type GlobalSupervisorReconnectController,
  type GlobalSupervisorTransportStart,
} from "./globalSupervisorReconnectOwner";
import {
  GLOBAL_SUPERVISOR_RECONNECT_POLICY,
  type GlobalSupervisorReadiness,
  type GlobalSupervisorReconnectPolicy,
} from "./globalSupervisorRecoveryPolicy";
import { resolveAvailableGlobalVoice, type GlobalVoiceName } from "./globalVoicePreferences";
import type { GlobalSupervisorRuntimeIngress } from "./globalSupervisorRuntimeIngress";
import {
  globalSupervisorActivationGreetingPrompt,
  globalSupervisorRealtimeStartInstructions,
} from "./globalSupervisorThreadProfile";
import { GLOBAL_SUPERVISOR_THREAD_UNAVAILABLE_RPC_CODE } from "./globalSupervisorThreadRemote";
import { recordOperationalTelemetryEvent } from "./telemetry";
import { unknownRecord } from "./unknownRecord";
import type { VoiceAssistantBackgroundModelResolution } from "./voiceAssistantBackgroundModel";
import type { VoiceAssistantPersonality } from "./voiceAssistantPersonality";
import type { V1MicrophoneLeaseRegistry } from "./v1MicrophoneLease";
import type { WorkspaceSyncSession, WorkspaceSyncSupervisor } from "./workspace-session";

export type GlobalSupervisorRuntimeFailureKind =
  | "bindingUnavailable"
  | "capabilityUnavailable"
  | "homeUnavailable"
  | "microphoneBusy"
  | "microphonePermissionDenied"
  | "realtimeFailed"
  | "sessionAmbiguous";

export type GlobalSupervisorRuntimeRecoveryAction =
  | "chooseHome"
  | "reconnectHome"
  | "retryCapabilityProbe"
  | "retryMicrophoneBusy"
  | "reconcileBinding"
  | "recreateBinding";

function recoveryFailure(
  reason: "accessRequired" | "transportFailed",
): GlobalSupervisorRuntimeFailureKind {
  return reason === "accessRequired" ? "homeUnavailable" : "realtimeFailed";
}

/** Fixed, content-free startup rejection that preserves an actionable failure class. */
export class GlobalSupervisorLowerRuntimeStartError extends Error {
  readonly failure: GlobalSupervisorRuntimeFailureKind;
  readonly recovery: GlobalSupervisorRuntimeRecoveryAction;

  constructor(
    failure: GlobalSupervisorRuntimeFailureKind,
    recovery: GlobalSupervisorRuntimeRecoveryAction,
  ) {
    super("Global Voice runtime could not start");
    this.name = "GlobalSupervisorLowerRuntimeStartError";
    this.failure = failure;
    this.recovery = recovery;
  }
}

type GlobalSupervisorLowerRuntimeEvent = { readonly activationId: string } & (
  | { readonly event: "listening" | "reconnecting" | "speaking" | "thinking" }
  | {
      readonly event: "transcript";
      readonly item: {
        readonly id: string;
        readonly role: "supervisor" | "user";
        readonly text: string;
      };
    }
  | {
      readonly event: "failed";
      readonly failure: GlobalSupervisorRuntimeFailureKind;
      readonly recovery: GlobalSupervisorRuntimeRecoveryAction;
    }
);

export type GlobalSupervisorLowerRuntime = {
  readonly isActive: () => boolean;
  readonly prepare: (publish: (homeConnectionId: string) => void) => Promise<
    | { readonly home: GlobalSupervisorQualifiedChatRef; readonly status: "ready" }
    | { readonly recovery: GlobalSupervisorRuntimeRecoveryAction; readonly status: "unbound" }
    | {
        readonly failure: GlobalSupervisorRuntimeFailureKind;
        readonly recovery: GlobalSupervisorRuntimeRecoveryAction;
        readonly status: "failed";
      }
  >;
  readonly recover: (action: GlobalSupervisorRuntimeRecoveryAction) => Promise<void>;
  readonly start: (
    home: GlobalSupervisorQualifiedChatRef,
    publish: (event: GlobalSupervisorLowerRuntimeEvent) => void,
  ) => Promise<{
    readonly activationId: string;
    readonly home: GlobalSupervisorQualifiedChatRef;
    readonly pause: () => Promise<void>;
    readonly resume: () => Promise<void>;
    readonly setMicrophoneMuted: (muted: boolean) => Promise<void>;
    readonly stop: () => Promise<void>;
  }>;
};

async function settledReconnectOperation(): Promise<void> {
  await Promise.resolve();
}

type GlobalSupervisorRuntimeAuthority = {
  readonly acquireForegroundLease: () => Promise<{
    readonly release: () => Promise<void>;
    readonly setPlaybackLevel: (level: number) => void;
  }>;
  readonly attention: GlobalSupervisorAttentionOwner;
  readonly backgroundSettings: (
    connectionId: string,
  ) => Promise<VoiceAssistantBackgroundModelResolution>;
  readonly binding: () => GlobalSupervisorBindingOwner;
  readonly connectionReadiness: (connectionId: string) => GlobalSupervisorReadiness;
  readonly enabledConnectionIds: () => readonly string[];
  readonly ensureStarted: () => Promise<void>;
  readonly getSession: (connectionId: string) => WorkspaceSyncSession | undefined;
  readonly getSupervisor: () => WorkspaceSyncSupervisor | null;
  /**
   * Whether the server declares a host capability (`companion/agentProviders/read`);
   * `null` while unknown (older Companion, list not loaded), which keeps the probe.
   */
  readonly hostDeclaresCapability?: (connectionId: string, capability: string) => boolean | null;
  readonly ingress: GlobalSupervisorRuntimeIngress;
  readonly isRpcAvailable: (connectionId: string) => boolean;
  readonly microphoneLeases: V1MicrophoneLeaseRegistry;
  readonly now: () => number;
  readonly personality: () => Promise<VoiceAssistantPersonality>;
  readonly preferredVoice: () => Promise<GlobalVoiceName>;
  readonly randomUUID: () => string;
  readonly reconnectPolicy?: GlobalSupervisorReconnectPolicy;
  readonly recordStartupStage: (event: GlobalSupervisorStartupStageEvent) => void;
  readonly requestMicrophonePermission: () => Promise<MicrophonePermission>;
  readonly rpcAfterAttach: <Result>(
    session: WorkspaceSyncSession,
    method: string,
    params: unknown,
  ) => Promise<Result>;
  readonly startWebRtc: GlobalSupervisorWebRtcSessionFactory;
};

type GlobalSupervisorStartupStage =
  | "activationCreated"
  | "offerReady"
  | "peerConnected"
  | "realtimeStarted"
  | "sdpReceived"
  | "startAccepted"
  | "subscriptionReady";

type GlobalSupervisorStartupStageEvent = {
  readonly activationId: string;
  readonly connectionId: string;
  readonly stage: GlobalSupervisorStartupStage;
  readonly threadId: string;
};

type LiveSessionState = {
  readonly activationId: string;
  attentionDelivery: GlobalSupervisorAttentionDeliverySession | null;
  readonly channelId: string;
  channelTerminal: boolean;
  readonly closedWaiters: Set<() => void>;
  failurePublished: boolean;
  nextSequence: number;
  readonly onFailure: (failure: GlobalSupervisorRuntimeFailureKind) => void;
  readonly publish: (event: GlobalSupervisorLowerRuntimeEvent) => void;
  realtimeClosed: boolean;
  realtimeSdpReceived: boolean;
  realtimeStarted: boolean;
  realtimeStartRequested: boolean;
  readonly speech: ReturnType<typeof createGlobalSupervisorSpeechState>;
  readonly startupContext: GlobalSupervisorStartupContextOwner;
  stopping: boolean;
  transcriptSequence: number;
  readonly unsolicitedAdmission: GlobalSupervisorUnsolicitedAdmission;
  readonly webRtc: GlobalSupervisorWebRtcSession;
};

function liveSessionOrNull(
  authority: GlobalSupervisorRuntimeAuthority,
  connectionId: string,
): WorkspaceSyncSession | null {
  const session = authority.getSession(connectionId);
  if (session === undefined || !authority.isRpcAvailable(connectionId)) {
    return null;
  }
  return session;
}

function requireLiveSession(
  authority: GlobalSupervisorRuntimeAuthority,
  connectionId: string,
): WorkspaceSyncSession {
  const session = liveSessionOrNull(authority, connectionId);
  if (session === null) {
    throw new GlobalSupervisorLowerRuntimeStartError("homeUnavailable", "reconnectHome");
  }
  return session;
}

/**
 * Voice Mode requires the host's `realtimeVoice` capability. A server whose provider
 * list says no enabled provider declares it is unavailable without a probe; otherwise
 * the Companion rejects the realtime catalog with `-32072` and preparation reports
 * `capabilityUnavailable` instead of a generic failure.
 */
async function prepareReadyHome(
  authority: GlobalSupervisorRuntimeAuthority,
  home: GlobalSupervisorQualifiedChatRef,
): Promise<
  | { readonly home: GlobalSupervisorQualifiedChatRef; readonly status: "ready" }
  | {
      readonly failure: "capabilityUnavailable" | "homeUnavailable";
      readonly recovery: "reconnectHome" | "retryCapabilityProbe";
      readonly status: "failed";
    }
> {
  const session = liveSessionOrNull(authority, home.connectionId);
  if (session === null) {
    return {
      failure: "homeUnavailable",
      recovery: "reconnectHome",
      status: "failed",
    };
  }
  if (authority.hostDeclaresCapability?.(home.connectionId, "realtimeVoice") === false) {
    return {
      failure: "capabilityUnavailable",
      recovery: "retryCapabilityProbe",
      status: "failed",
    };
  }
  let voices: unknown;
  try {
    voices = await authority.rpcAfterAttach<unknown>(session, "thread/realtime/listVoices", {});
  } catch (error) {
    if (isAgentCapabilityUnsupported(error)) {
      return {
        failure: "capabilityUnavailable",
        recovery: "retryCapabilityProbe",
        status: "failed",
      };
    }
    throw error;
  }
  resolveAvailableGlobalVoice(voices, await authority.preferredVoice());
  return { home, status: "ready" };
}

async function withTimeout<Result>(operation: Promise<Result>, timeoutMs: number): Promise<Result> {
  return new Promise<Result>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Global Voice realtime startup timed out"));
    }, timeoutMs);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("Global Voice operation failed"));
      },
    );
  });
}

function failLiveState(state: LiveSessionState, failure: GlobalSupervisorRuntimeFailureKind): void {
  if (state.stopping || state.failurePublished) {
    return;
  }
  state.failurePublished = true;
  state.unsolicitedAdmission.stop();
  state.speech.stop();
  state.onFailure(failure);
}

function closeRealtime(state: LiveSessionState): void {
  state.realtimeClosed = true;
  for (const resolve of state.closedWaiters) {
    resolve();
  }
  state.closedWaiters.clear();
  if (!state.stopping) {
    failLiveState(state, "realtimeFailed");
  }
}

function acceptStarted(
  context: LiveEventContext,
  params: Readonly<Record<string, unknown>> | null,
): void {
  const { home, state } = context;
  if (
    !state.realtimeStartRequested ||
    state.realtimeStarted ||
    params?.["threadId"] !== home.threadId ||
    params["version"] !== "v3"
  ) {
    failLiveState(state, "sessionAmbiguous");
    return;
  }
  state.realtimeStarted = true;
  context.recordStartupStage("realtimeStarted");
}

function acceptTranscript(
  state: LiveSessionState,
  params: Readonly<Record<string, unknown>>,
): void {
  const text = params["text"];
  const role = params["role"];
  if (typeof text !== "string" || (role !== "user" && role !== "assistant")) {
    failLiveState(state, "realtimeFailed");
    return;
  }
  state.transcriptSequence += 1;
  state.startupContext.acceptTranscript(role, text);
  appLogger.info({
    event: "global_voice.realtime.transcript_accepted",
    fields: { role, sequence: state.transcriptSequence },
  });
  state.publish({
    activationId: state.activationId,
    event: "transcript",
    item: {
      id: `${state.activationId}-${String(state.transcriptSequence)}`,
      role: role === "user" ? "user" : "supervisor",
      text,
    },
  });
  state.speech.acceptTranscript(role, true);
  if (role === "assistant") {
    state.unsolicitedAdmission.completeExchange();
  }
}

function acceptActivePayload(
  state: LiveSessionState,
  method: unknown,
  params: Readonly<Record<string, unknown>>,
): void {
  switch (method) {
    case "thread/realtime/outputAudio/delta":
      // GPT Live WebRTC carries generated speech on the negotiated media track.
      failLiveState(state, "sessionAmbiguous");
      return;
    case "thread/realtime/transcript/delta":
      if (params["role"] === "user" || params["role"] === "assistant") {
        state.speech.acceptTranscript(params["role"], false);
      }
      return;
    case "thread/realtime/transcript/done":
      acceptTranscript(state, params);
      return;
    case "thread/realtime/itemAdded":
      state.speech.acceptItem(params["item"]);
      return;
    case "thread/realtime/error":
    case "thread/realtime/closed":
      closeRealtime(state);
  }
}

type StartupControl = {
  acknowledged: boolean;
  reject: (error: Error) => void;
  resolve: () => void;
  settled: boolean;
};

type LiveEventContext = {
  readonly control: StartupControl;
  readonly home: GlobalSupervisorQualifiedChatRef;
  readonly recordStartupStage: (stage: GlobalSupervisorStartupStage) => void;
  readonly state: LiveSessionState;
};

function acceptSdp(
  context: LiveEventContext,
  params: Readonly<Record<string, unknown>> | null,
): void {
  const { control, home, state } = context;
  const sdp = params?.["sdp"];
  if (
    !state.realtimeStarted ||
    state.realtimeSdpReceived ||
    params?.["threadId"] !== home.threadId ||
    typeof sdp !== "string"
  ) {
    const error = new Error("The Global Voice WebRTC answer is ambiguous");
    control.reject(error);
    failLiveState(state, "sessionAmbiguous");
    return;
  }
  state.realtimeSdpReceived = true;
  context.recordStartupStage("sdpReceived");
  void state.webRtc.acceptAnswer(sdp).then(
    () => {
      if (state.failurePublished || state.realtimeClosed) {
        control.reject(new Error("The realtime session failed during WebRTC startup"));
        return;
      }
      context.recordStartupStage("peerConnected");
      state.speech.start();
      control.resolve();
    },
    (error: unknown) => {
      control.reject(
        error instanceof Error ? error : new Error("Global Voice WebRTC negotiation failed"),
      );
      failLiveState(state, "realtimeFailed");
    },
  );
}

function acceptEstablishedPayload(
  context: LiveEventContext,
  method: unknown,
  params: Readonly<Record<string, unknown>> | null,
): void {
  const { control, home, state } = context;
  if (!state.realtimeStarted || params?.["threadId"] !== home.threadId) {
    failLiveState(state, "sessionAmbiguous");
    return;
  }
  acceptActivePayload(state, method, params);
  if (state.failurePublished && !control.settled) {
    control.reject(new Error("The realtime session failed during WebRTC startup"));
  }
}

function acceptPayloadMethod(
  context: LiveEventContext,
  method: unknown,
  params: Readonly<Record<string, unknown>> | null,
): void {
  if (method === "thread/realtime/started") {
    acceptStarted(context, params);
    return;
  }
  if (method === "thread/realtime/sdp") {
    acceptSdp(context, params);
    return;
  }
  acceptEstablishedPayload(context, method, params);
}

function acceptPayload(
  context: LiveEventContext,
  event: Extract<NativeLiveRealtimeEvent, { readonly event: "payload" }>,
): void {
  const { home, state } = context;
  if (
    event.channelId !== state.channelId ||
    event.threadId !== home.threadId ||
    event.sequence !== state.nextSequence
  ) {
    failLiveState(state, "sessionAmbiguous");
    return;
  }
  state.nextSequence += 1;
  const method = event.payload["method"];
  const params = unknownRecord(event.payload["params"]);
  acceptPayloadMethod(context, method, params);
}

function acceptSubscription(
  control: StartupControl,
  event: Extract<NativeLiveRealtimeEvent, { readonly event: "subscribed" }>,
  home: GlobalSupervisorQualifiedChatRef,
): void {
  if (event.threadId !== home.threadId || control.acknowledged) {
    control.reject(new Error("The realtime subscription acknowledgement is ambiguous"));
    return;
  }
  control.acknowledged = true;
}

function acceptChannelTerminal(state: LiveSessionState, control: StartupControl): void {
  state.channelTerminal = true;
  state.realtimeClosed = true;
  for (const resolve of state.closedWaiters) {
    resolve();
  }
  state.closedWaiters.clear();
  if (!control.settled) {
    control.reject(new Error("The realtime channel closed during startup"));
  } else if (!state.stopping) {
    failLiveState(state, "realtimeFailed");
  }
}

function createLiveReceiver(
  options: LiveEventContext,
): (connectionId: string, event: NativeLiveRealtimeEvent) => void {
  return (connectionId, event) => {
    if (connectionId !== options.home.connectionId || event.channelId !== options.state.channelId) {
      return;
    }
    if (event.event === "subscribed") {
      acceptSubscription(options.control, event, options.home);
      return;
    }
    if (event.event === "terminal") {
      acceptChannelTerminal(options.state, options.control);
      return;
    }
    if (!options.control.acknowledged) {
      options.control.reject(
        new Error("Realtime payload arrived before subscription acknowledgement"),
      );
      return;
    }
    acceptPayload(options, event);
  };
}

function boundConnectionId(
  binding: Awaited<ReturnType<GlobalSupervisorBindingOwner["read"]>>,
): string | undefined {
  if (binding?.status === "ready") {
    return binding.home.connectionId;
  }
  return binding?.status === "creating"
    ? binding.homeConnectionId
    : binding?.priorHome?.connectionId;
}

function reconnectConnectionId(
  authority: GlobalSupervisorRuntimeAuthority,
  binding: GlobalSupervisorBinding | null,
): string | undefined {
  return binding?.status === "invalid" && binding.reason === "homeDeleted"
    ? authority.enabledConnectionIds()[0]
    : boundConnectionId(binding);
}

type GlobalSupervisorPreparationResult = Awaited<
  ReturnType<GlobalSupervisorLowerRuntime["prepare"]>
>;
type CreatingBinding = Extract<GlobalSupervisorBinding, { readonly status: "creating" }>;
type InvalidBinding = Extract<GlobalSupervisorBinding, { readonly status: "invalid" }>;

function homeUnavailable(): GlobalSupervisorPreparationResult {
  return { failure: "homeUnavailable", recovery: "reconnectHome", status: "failed" };
}

function bindingUnavailable(
  recovery: "reconcileBinding" | "recreateBinding",
): GlobalSupervisorPreparationResult {
  return { failure: "bindingUnavailable", recovery, status: "failed" };
}

function selectedHomeConnectionId(authority: GlobalSupervisorRuntimeAuthority): string {
  const connectionId = authority.enabledConnectionIds()[0];
  if (connectionId === undefined) {
    throw new Error("No enabled Global Voice home server is available");
  }
  return connectionId;
}

async function chooseHomeBinding(
  authority: GlobalSupervisorRuntimeAuthority,
  binding: GlobalSupervisorBindingOwner,
): Promise<void> {
  const connectionId = selectedHomeConnectionId(authority);
  if (liveSessionOrNull(authority, connectionId) === null || (await binding.read()) !== null) {
    return;
  }
  await binding.bind(connectionId);
}

async function recreateHomeBinding(
  authority: GlobalSupervisorRuntimeAuthority,
  binding: GlobalSupervisorBindingOwner,
): Promise<void> {
  const connectionId = selectedHomeConnectionId(authority);
  if (liveSessionOrNull(authority, connectionId) === null) {
    return;
  }
  await binding.reset();
  await binding.bind(connectionId);
}

async function prepareCreatingBinding(
  authority: GlobalSupervisorRuntimeAuthority,
  current: CreatingBinding,
  publish: (homeConnectionId: string) => void,
): Promise<GlobalSupervisorPreparationResult> {
  if (liveSessionOrNull(authority, current.homeConnectionId) === null) {
    return homeUnavailable();
  }
  publish(current.homeConnectionId);
  const reconciled = await authority.binding().reconcile();
  return reconciled?.status === "ready"
    ? prepareReadyHome(authority, reconciled.home)
    : bindingUnavailable(
        reconciled?.status === "creating" ? "reconcileBinding" : "recreateBinding",
      );
}

async function prepareUnboundHome(
  authority: GlobalSupervisorRuntimeAuthority,
  binding: GlobalSupervisorBindingOwner,
  publish: (homeConnectionId: string) => void,
): Promise<GlobalSupervisorPreparationResult> {
  const connectionId = authority.enabledConnectionIds()[0];
  if (connectionId === undefined) {
    return { recovery: "chooseHome", status: "unbound" };
  }
  if (liveSessionOrNull(authority, connectionId) === null) {
    return homeUnavailable();
  }
  publish(connectionId);
  return prepareReadyHome(authority, await binding.bind(connectionId));
}

async function prepareInvalidBinding(
  authority: GlobalSupervisorRuntimeAuthority,
  binding: GlobalSupervisorBindingOwner,
  current: InvalidBinding,
): Promise<GlobalSupervisorPreparationResult> {
  if (current.reason !== "homeDeleted" || current.priorHome === null) {
    return bindingUnavailable("recreateBinding");
  }
  const connectionId = authority.enabledConnectionIds()[0];
  if (connectionId === undefined || liveSessionOrNull(authority, connectionId) === null) {
    return homeUnavailable();
  }
  const restored = await binding.restoreDeletedHome(connectionId);
  recordOperationalTelemetryEvent(connectionId, {
    name: "global_voice.binding_restore",
    tags: { outcome: restored === null ? "unresolved" : "restored" },
    threadId: current.priorHome.threadId,
  });
  return restored === null
    ? bindingUnavailable("recreateBinding")
    : prepareReadyHome(authority, restored);
}

async function recoverRuntime(
  authority: GlobalSupervisorRuntimeAuthority,
  action: GlobalSupervisorRuntimeRecoveryAction,
): Promise<void> {
  const binding = authority.binding();
  switch (action) {
    case "reconnectHome": {
      const connectionId = reconnectConnectionId(authority, await binding.read());
      if (connectionId !== undefined) {
        await authority.getSupervisor()?.reattachRuntime(connectionId);
      }
      return;
    }
    case "reconcileBinding":
      await binding.reconcile();
      return;
    case "recreateBinding":
      await recreateHomeBinding(authority, binding);
      return;
    case "chooseHome":
      await chooseHomeBinding(authority, binding);
      return;
    case "retryCapabilityProbe":
    case "retryMicrophoneBusy":
      return;
  }
}

/** Composes the production binding, realtime, transient event, media and cleanup owners. */
export function createGlobalSupervisorRuntime(
  authority: GlobalSupervisorRuntimeAuthority,
): GlobalSupervisorLowerRuntime {
  let activeActivationId: string | null = null;
  return {
    isActive: () => activeActivationId !== null,
    async prepare(publish) {
      await authority.ensureStarted();
      const binding = authority.binding();
      const current = await binding.read();
      if (current === null) {
        return prepareUnboundHome(authority, binding, publish);
      }
      if (current.status === "creating") {
        return prepareCreatingBinding(authority, current, publish);
      }
      if (current.status === "invalid") {
        return prepareInvalidBinding(authority, binding, current);
      }
      return prepareReadyHome(authority, current.home);
    },
    async recover(action) {
      await authority.ensureStarted();
      await recoverRuntime(authority, action);
    },
    async start(home, publish) {
      const startOnce = async (home: GlobalSupervisorQualifiedChatRef) => {
        await authority.ensureStarted();
        if ((await authority.requestMicrophonePermission()) !== "granted") {
          throw new GlobalSupervisorLowerRuntimeStartError(
            "microphonePermissionDenied",
            "retryMicrophoneBusy",
          );
        }
        const session = requireLiveSession(authority, home.connectionId);
        const [backgroundSettings, personality, preferredVoice, voices] = await Promise.all([
          authority.backgroundSettings(home.connectionId),
          authority.personality(),
          authority.preferredVoice(),
          authority.rpcAfterAttach<unknown>(session, "thread/realtime/listVoices", {}),
        ]);
        // Codex Realtime V3 uses the GPT Live voice family exposed by listVoices as V1.
        const voice = resolveAvailableGlobalVoice(voices, preferredVoice);
        await authority.rpcAfterAttach(session, "thread/settings/update", {
          effort: backgroundSettings.status === "serverDefault" ? null : backgroundSettings.effort,
          model: backgroundSettings.status === "serverDefault" ? null : backgroundSettings.model,
          threadId: home.threadId,
        });
        const realtimeInstructions = globalSupervisorRealtimeStartInstructions(personality);
        const startupContext = createGlobalSupervisorStartupContextOwner(personality);
        let activationGreetingAccepted = false;
        const activationId = authority.randomUUID();
        const recordStartupStage = (stage: GlobalSupervisorStartupStage): void => {
          authority.recordStartupStage({
            activationId,
            connectionId: home.connectionId,
            stage,
            threadId: home.threadId,
          });
        };
        recordStartupStage("activationCreated");
        const reconnectReady = Promise.withResolvers<GlobalSupervisorReconnectController>();
        const acquisition = authority.microphoneLeases.acquireGlobalSupervisor(activationId, {
          async pauseForDictation() {
            await (await reconnectReady.promise).pause();
          },
          async resumeAfterDictation() {
            await (await reconnectReady.promise).resume();
          },
        });
        if (acquisition.status === "busy") {
          throw new GlobalSupervisorLowerRuntimeStartError("microphoneBusy", "retryMicrophoneBusy");
        }
        const lease = acquisition.lease;
        const media = createGlobalSupervisorMediaOwner(authority.startWebRtc);
        let foregroundLease: Awaited<
          ReturnType<GlobalSupervisorRuntimeAuthority["acquireForegroundLease"]>
        >;
        try {
          foregroundLease = await authority.acquireForegroundLease();
        } catch (error) {
          await lease.release();
          reconnectReady.resolve({
            pause: settledReconnectOperation,
            resume: settledReconnectOperation,
            setMicrophoneMuted: settledReconnectOperation,
            start: settledReconnectOperation,
            stop: settledReconnectOperation,
          });
          throw error;
        }
        const startTransport = async ({
          microphoneMuted,
          onConnected,
          onSuspended,
          onTerminal,
          reason,
          signal,
        }: GlobalSupervisorTransportStart) => {
          assertVoiceStartActive(signal);
          const attemptSession = requireLiveSession(authority, home.connectionId);
          const supervisor = authority.getSupervisor();
          if (supervisor === null) {
            throw new Error("The Global Voice transport is unavailable");
          }
          let state: LiveSessionState | null = null;
          let control: StartupControl | null = null;
          let mediaSuspended = false;
          let terminatedBeforeState = false;
          const didTerminateBeforeState = (): boolean => terminatedBeforeState;
          const webRtc = await media.start({
            initiallyMuted: true,
            mode: "interactive",
            onMediaConnection: (connected) => {
              mediaSuspended = !connected;
              if (connected) {
                onConnected();
              } else {
                onSuspended();
              }
            },
            onPlaybackLevel(level) {
              if (state === null || state.stopping || state.failurePublished) {
                return;
              }
              foregroundLease.setPlaybackLevel(level);
              state.speech.setPlaybackLevel(level);
            },
            onTerminal() {
              if (state === null) {
                terminatedBeforeState = true;
              } else {
                failLiveState(state, "realtimeFailed");
              }
            },
            onUserSpeaking(speaking) {
              state?.unsolicitedAdmission.setUserSpeaking(speaking);
              state?.speech.setUserSpeaking(speaking);
            },
            signal,
          });
          if (signal.aborted) {
            await webRtc.stop();
            assertVoiceStartActive(signal);
          }
          recordStartupStage("offerReady");
          const channelId = authority.randomUUID();
          const unsolicitedAdmission = createGlobalSupervisorUnsolicitedAdmission();
          state = {
            activationId,
            attentionDelivery: null,
            channelId,
            channelTerminal: false,
            closedWaiters: new Set(),
            failurePublished: false,
            nextSequence: 1,
            onFailure(failure) {
              if (control === null || !control.settled) {
                control?.reject(new Error("Global Voice transport failed during startup"));
                return;
              }
              if (failure === "realtimeFailed") {
                onTerminal();
                return;
              }
              publish({
                activationId,
                event: "failed",
                failure,
                recovery: "reconnectHome",
              });
            },
            publish,
            realtimeClosed: false,
            realtimeSdpReceived: false,
            realtimeStarted: false,
            realtimeStartRequested: false,
            speech: createGlobalSupervisorSpeechState({
              home,
              now: authority.now,
              publish: (phase) => {
                if (!mediaSuspended && !signal.aborted) {
                  publish({ activationId, event: phase });
                }
              },
              publishExchangeCompleted: unsolicitedAdmission.completeExchange,
              publishUnsolicitedIdle: unsolicitedAdmission.setLifecycleIdle,
            }),
            startupContext,
            stopping: false,
            transcriptSequence: 0,
            unsolicitedAdmission,
            webRtc,
          };
          if (didTerminateBeforeState()) {
            await webRtc.stop().catch(() => undefined);
            throw new Error("Global Voice WebRTC media terminated during startup");
          }
          let subscribed = false;
          const startup = Promise.withResolvers<undefined>();
          void startup.promise.catch(() => undefined);
          control = {
            acknowledged: false,
            reject(error) {
              if (control !== null && !control.settled) {
                control.settled = true;
                startup.reject(error);
              }
            },
            resolve() {
              if (control !== null && !control.settled) {
                control.settled = true;
                startup.resolve(undefined);
              }
            },
            settled: false,
          };
          const abortStartup = (): void => {
            control.reject(new Error("Global Voice replacement cancelled"));
            void webRtc.stop().catch(() => undefined);
          };
          signal.addEventListener("abort", abortStartup, { once: true });
          const liveSubscription = authority.ingress.subscribeLive(
            createLiveReceiver({ control, home, recordStartupStage, state }),
          );
          const activitySubscription = authority.ingress.subscribeThreadEvents(
            state.speech.acceptThreadEvents,
          );
          let startupContextSnapshot = startupContext.snapshot([]);
          try {
            await supervisor.subscribeLive(home.connectionId, channelId, home.threadId);
            assertVoiceStartActive(signal);
            recordStartupStage("subscriptionReady");
            subscribed = true;
            state.realtimeStartRequested = true;
            startupContextSnapshot = startupContext.snapshot(
              await authority.attention.pendingForSpeech(home),
            );
            assertVoiceStartActive(signal);
            appLogger.info({
              event: "global_voice.realtime.startup_context_built",
              fields: {
                activationId,
                connectionId: home.connectionId,
                initialItemCount: startupContextSnapshot.initialItems.length,
                seededAttentionCount: startupContextSnapshot.seededAttentionEventIds.size,
                threadId: home.threadId,
              },
            });
            await authority.rpcAfterAttach(attemptSession, "thread/realtime/start", {
              includeStartupContext: false,
              initialItems: startupContextSnapshot.initialItems,
              outputModality: "audio",
              realtimeStartInstructions: realtimeInstructions,
              threadId: home.threadId,
              transport: { sdp: webRtc.offerSdp, type: "webrtc" },
              version: "v3",
              voice,
            });
            recordStartupStage("startAccepted");
            await withTimeout(startup.promise, globalSupervisorLimitsV1.realtimeStartupTimeoutMs);
            assertVoiceStartActive(signal);
            await webRtc.setMicrophoneMuted(microphoneMuted);
          } catch (error) {
            signal.removeEventListener("abort", abortStartup);
            state.unsolicitedAdmission.stop();
            state.speech.stop();
            activitySubscription.unsubscribe();
            await webRtc.stop().catch(() => undefined);
            liveSubscription.unsubscribe();
            if (subscribed) {
              await supervisor.unsubscribeLive(home.connectionId, channelId).catch(() => {
                // Startup cleanup is best-effort; the original startup rejection remains authoritative.
              });
            }
            throw error;
          }
          const appendText = async (text: string): Promise<void> => {
            await authority.rpcAfterAttach(attemptSession, "thread/realtime/appendText", {
              role: "developer",
              text,
              threadId: home.threadId,
            });
          };
          const eventSignals = createGlobalSupervisorEventSignalSession({
            admission: unsolicitedAdmission,
            appendText,
            home,
            ingress: authority.ingress,
            now: authority.now,
            onTerminal: () => {
              failLiveState(state, "realtimeFailed");
            },
            realtimeInstructions,
            signal,
          });
          const attentionDelivery = createGlobalSupervisorAttentionDeliverySession({
            admission: unsolicitedAdmission,
            appendText,
            attention: authority.attention,
            home,
            onTerminal: () => {
              failLiveState(state, "realtimeFailed");
            },
            seededEventIds: startupContextSnapshot.seededAttentionEventIds,
          });
          state.attentionDelivery = attentionDelivery;
          const canStopRealtime = (): boolean =>
            !state.realtimeClosed && authority.isRpcAvailable(home.connectionId);
          let stopped = false;
          const transport = {
            announceRecovery: createGlobalSupervisorRecoveryNotice({
              admission: unsolicitedAdmission,
              appendText,
              isReady: () =>
                !state.stopping &&
                !state.failurePublished &&
                !mediaSuspended &&
                authority.isRpcAvailable(home.connectionId),
              onAccepted() {
                appLogger.info({
                  event: "global_voice.recovery_notice.append_accepted",
                  fields: {
                    activationId,
                    connectionId: home.connectionId,
                    threadId: home.threadId,
                  },
                });
              },
              onFailure() {
                failLiveState(state, "realtimeFailed");
              },
              signal,
            }),
            async setMicrophoneMuted(muted: boolean): Promise<void> {
              await state.webRtc.setMicrophoneMuted(muted);
            },
            async stop(): Promise<void> {
              if (stopped) {
                return;
              }
              stopped = true;
              signal.removeEventListener("abort", abortStartup);
              state.stopping = true;
              state.speech.stop();
              activitySubscription.unsubscribe();
              foregroundLease.setPlaybackLevel(0);
              const failures: unknown[] = [];
              const recordFailure = (error: unknown): void => {
                failures.push(error);
              };
              // Release device capture before any delivery or network drain. Those queues may
              // legitimately take seconds, but they do not own the local microphone.
              await state.webRtc.stop().catch(recordFailure);
              unsolicitedAdmission.stop();
              await attentionDelivery.stop().catch(recordFailure);
              await eventSignals.stop().catch(recordFailure);
              if (canStopRealtime()) {
                await withTimeout(
                  authority.rpcAfterAttach(attemptSession, "thread/realtime/stop", {
                    threadId: home.threadId,
                  }),
                  globalSupervisorLimitsV1.realtimeStopCloseTimeoutMs,
                ).catch(recordFailure);
              }
              if (canStopRealtime()) {
                const closed = new Promise<void>((resolve) => {
                  state.closedWaiters.add(resolve);
                });
                await withTimeout(
                  closed,
                  globalSupervisorLimitsV1.realtimeStopCloseTimeoutMs,
                ).catch(recordFailure);
              }
              if (!state.channelTerminal && authority.isRpcAvailable(home.connectionId)) {
                const terminal = new Promise<void>((resolve) => {
                  state.closedWaiters.add(resolve);
                });
                await withTimeout(
                  supervisor.unsubscribeLive(home.connectionId, channelId),
                  globalSupervisorLimitsV1.realtimeStopCloseTimeoutMs,
                ).catch(recordFailure);
                await withTimeout(
                  terminal,
                  globalSupervisorLimitsV1.realtimeStopCloseTimeoutMs,
                ).catch(recordFailure);
              }
              liveSubscription.unsubscribe();
              if (failures.length > 0) {
                throw new Error("Global Voice transport cleanup failed");
              }
            },
          };
          const prepareStartupSpeech = async (): Promise<void> => {
            if (activationGreetingAccepted) {
              if (reason === "recovery") {
                await transport.announceRecovery();
              }
              return;
            }
            await appendGlobalSupervisorUnsolicited({
              admission: unsolicitedAdmission,
              appendText: async () => {
                await appendText(globalSupervisorActivationGreetingPrompt());
              },
              signal,
            });
            activationGreetingAccepted = true;
            appLogger.info({
              event: "global_voice.activation_greeting.append_accepted",
              fields: {
                activationId,
                connectionId: home.connectionId,
                threadId: home.threadId,
              },
            });
          };
          try {
            await prepareStartupSpeech();
          } catch (error) {
            await transport.stop().catch(() => undefined);
            throw error;
          }
          return transport;
        };
        const reconnect = createGlobalSupervisorReconnectOwner({
          onFatalFailure(reason) {
            publish({
              activationId,
              event: "failed",
              failure: recoveryFailure(reason),
              recovery: "reconnectHome",
            });
          },
          onReconnecting() {
            publish({ activationId, event: "reconnecting" });
          },
          onRecovered(transport) {
            publish({ activationId, event: "listening" });
            // The transport owns failure handling and live-only delivery of this acknowledgement.
            void transport.announceRecovery().catch(() => undefined);
          },
          policy: authority.reconnectPolicy ?? GLOBAL_SUPERVISOR_RECONNECT_POLICY,
          readiness: authority.connectionReadiness(home.connectionId),
          startTransport,
        });
        reconnectReady.resolve(reconnect);
        try {
          await reconnect.start();
        } catch (error) {
          await foregroundLease.release().catch(() => undefined);
          await lease.release();
          throw error;
        }
        activeActivationId = activationId;
        let cleanupPromise: Promise<void> | null = null;
        return {
          activationId,
          home: globalSupervisorQualifiedChatRef(home.connectionId, home.threadId),
          pause: reconnect.pause,
          resume: reconnect.resume,
          setMicrophoneMuted: reconnect.setMicrophoneMuted,
          async stop() {
            cleanupPromise ??= (async () => {
              if (activeActivationId === activationId) {
                activeActivationId = null;
              }
              const failures: unknown[] = [];
              const mediaClosed = media.close();
              const transportCleanup = reconnect.stop();
              await mediaClosed;
              const overlayCleanup = foregroundLease.release();
              await lease.release();
              await overlayCleanup.catch((error: unknown) => failures.push(error));
              await authority.attention
                .disableDelivery(home)
                .catch((error: unknown) => failures.push(error));
              await transportCleanup.catch((error: unknown) => failures.push(error));
              if (failures.length > 0) {
                throw new Error("Global Voice runtime cleanup failed");
              }
            })();
            await cleanupPromise;
          },
        };
      };
      const startWithDelivery = async (target: GlobalSupervisorQualifiedChatRef) => {
        await authority.attention.enableDelivery(target);
        try {
          return await startOnce(target);
        } catch (error) {
          await authority.attention.disableDelivery(target);
          throw error;
        }
      };
      try {
        return await startWithDelivery(home);
      } catch (error) {
        if (
          !(error instanceof RpcResponseError) ||
          error.code !== GLOBAL_SUPERVISOR_THREAD_UNAVAILABLE_RPC_CODE
        ) {
          throw error;
        }
      }
      const binding = authority.binding();
      await binding.reset();
      const replacement = await binding.bind(home.connectionId);
      return startWithDelivery(replacement);
    },
  };
}
