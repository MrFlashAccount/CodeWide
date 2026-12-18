import type { ThreadItem, ThreadStatus, TurnStatus } from "@codewide/codex-protocol/v0.155.1/v2";

export type ConnectionId = string & { readonly __connectionId: unique symbol };

export type ConnectionState =
  | "offline"
  | "connecting"
  | "syncing"
  | "live"
  | "degraded"
  | "authRequired";

export type ConnectionProfile = {
  displayName: string;
  emoji: string;
  enabled: boolean;
  endpoint: string;
  id: ConnectionId;
  lastSeenAt: number | null;
  sortOrder: number;
  state: ConnectionState;
  syncCursor: string | null;
};

export type NormalizedItem = {
  connectionId: ConnectionId;
  itemId: string;
  key: string;
  payload: ThreadItem | Record<string, unknown>;
  threadId: string;
  turnId: string;
  type: string;
  unknown: boolean;
};

export type NormalizedTurn = {
  completedAt: number | null;
  durationMs: number | null;
  id: string;
  items: NormalizedItem[];
  key: string;
  startedAt: number | null;
  status: TurnStatus;
};

export type NormalizedThread = {
  connectionId: ConnectionId;
  cwd: string;
  key: string;
  name: string | null;
  preview: string;
  recencyAt: number | null;
  remoteId: string;
  status: ThreadStatus;
  turns: NormalizedTurn[];
  updatedAt: number;
};

export type DomainSnapshot = {
  connections: ConnectionProfile[];
  threads: NormalizedThread[];
};
