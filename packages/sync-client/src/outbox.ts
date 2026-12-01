import type { Personality } from "@codewide/codex-protocol/v0.155.1";

export const MAX_TURN_TEXT_CHARS = 900_000;
export const MAX_TURN_ATTACHMENTS = 128;
export const MAX_TURN_SKILLS = 128;

export type OutboxState = "queued" | "pending" | "uncertain" | "failed";

export type OutboxCommand = {
  attempts: number;
  commandId: string;
  connectionId: string;
  createdAt: number;
  lastError: string | null;
  method: "turn/start" | "turn/steer";
  params: Record<string, unknown>;
  remoteThreadId: string;
  state: OutboxState;
  updatedAt: number;
};

export interface RpcClient {
  readonly connectionId?: string;
  rpc<T>(method: string, params: unknown): Promise<T>;
  waitUntilLive?(timeoutMs?: number): Promise<void>;
}

export type OutboxTurnOptions = {
  attachments?: RemoteFileAttachment[];
  effort?: string | null;
  model?: string | null;
  permissions?: string | null;
  personality?: Personality | null;
  /** Opaque PR selected by the sending review-chat route. Consumed by Companion. */
  reviewPullRequest?: string;
  serviceTier?: string | null;
  skills?: Array<{ name: string; path: string }>;
};

export type RemoteFileAttachment = {
  id: string;
  kind: "image" | "audio" | "file";
  name: string;
  path: string;
  rootId: string;
};

export function createTextOutboxCommand(
  connectionId: string,
  remoteThreadId: string,
  text: string,
  mode: { type: "start" } | { type: "queue" } | { expectedTurnId: string; type: "steer" } = {
    type: "start",
  },
  options: OutboxTurnOptions = {},
  commandId: string = defaultCommandId(),
  now: number = Date.now(),
): OutboxCommand {
  if (text.length > MAX_TURN_TEXT_CHARS) {
    throw new Error(`Turn text exceeds ${MAX_TURN_TEXT_CHARS} characters`);
  }
  if ((options.attachments?.length ?? 0) > MAX_TURN_ATTACHMENTS) {
    throw new Error(`Turn has more than ${MAX_TURN_ATTACHMENTS} attachments`);
  }
  if ((options.skills?.length ?? 0) > MAX_TURN_SKILLS) {
    throw new Error(`Turn has more than ${MAX_TURN_SKILLS} skills`);
  }
  if (text.length === 0 && (options.attachments?.length ?? 0) === 0) {
    throw new Error("Turn input is empty");
  }
  return {
    connectionId,
    commandId,
    remoteThreadId,
    method: mode.type === "steer" ? "turn/steer" : "turn/start",
    params: {
      clientUserMessageId: commandId,
      threadId: remoteThreadId,
      ...(options.reviewPullRequest === undefined
        ? {}
        : { codewideReviewPullRequest: options.reviewPullRequest }),
      input: [
        ...(text.length === 0 ? [] : [{ text, text_elements: [], type: "text" }]),
        ...(options.attachments ?? []).map((attachment) => ({
          kind: attachment.kind,
          name: attachment.name,
          path: attachment.path,
          rootId: attachment.rootId,
          type: "remoteFile",
        })),
        ...(options.skills ?? []).map((skill) => ({
          name: skill.name,
          path: skill.path,
          type: "skill",
        })),
      ],
      ...(mode.type === "steer" || options.model === undefined ? {} : { model: options.model }),
      ...(mode.type === "steer" || options.effort === undefined ? {} : { effort: options.effort }),
      ...(mode.type === "steer" || options.serviceTier === undefined
        ? {}
        : { serviceTier: options.serviceTier }),
      ...(mode.type === "steer" || options.personality === undefined
        ? {}
        : { personality: options.personality }),
      ...(mode.type === "steer" || options.permissions === undefined
        ? {}
        : { permissions: options.permissions }),
      ...(mode.type === "steer" ? { expectedTurnId: mode.expectedTurnId } : {}),
    },
    state: mode.type === "queue" ? "queued" : "pending",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    lastError: null,
  };
}

function defaultCommandId(): string {
  const random = Math.random().toString(36).slice(2);
  return `remote-${Date.now().toString(36)}-${random}`;
}
