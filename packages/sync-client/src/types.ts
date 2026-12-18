import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";

export type RemoteConnectionState =
  | "offline"
  | "connecting"
  | "syncing"
  | "live"
  | "degraded"
  | "authRequired";

export type RemoteConnection = {
  enabled: boolean;
  endpoint: string;
  id: string;
  tlsPinSha256?: string;
  token: string;
};

export type SyncEvent = {
  cursor: number;
  payload: Record<string, unknown>;
};

export type SyncEventIngress = {
  /** Time spent converting and parsing the socket frame in JS. */
  decodeDurationMs: number;
  /** Native WebSocket callback to JS listener latency, when the transport exposes it. */
  nativeToJsMs?: number;
  /** Monotonic JS timestamp captured before decoding the socket frame. */
  observedAtMs: number;
};

export type SocketMessageEvent = {
  data: unknown;
  /** Wall-clock timestamp captured by the native transport callback. */
  receivedAtUnixMs?: number;
};

export type SyncSnapshotThread = {
  archived: boolean;
  thread: Thread;
};

export type SyncServerRequest = {
  id: string | number;
  method: string;
  params: Record<string, unknown>;
};

export interface SyncCache {
  applyEvent(connectionId: string, event: SyncEvent): Promise<void>;
  applyEvents(connectionId: string, events: SyncEvent[]): Promise<void>;
  applySnapshot(connectionId: string, threads: SyncSnapshotThread[], cursor: number): Promise<void>;
  getCursor(connectionId: string): Promise<number | null>;
  replacePendingServerRequests(connectionId: string, requests: SyncServerRequest[]): Promise<void>;
  setConnectionState(
    connectionId: string,
    state: RemoteConnectionState,
    diagnostic?: string | null,
  ): Promise<void>;
}

export interface SocketLike {
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: SocketMessageEvent) => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: () => void): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
  send(data: string): void;
}

export type SocketFactory = (connection: RemoteConnection) => SocketLike;
