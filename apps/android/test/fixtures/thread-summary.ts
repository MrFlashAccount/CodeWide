import type { StoredThreadSummary } from "../../src/data/thread-summary-types";

export function summary(
  id: string,
  overrides: Partial<StoredThreadSummary> = {},
): StoredThreadSummary {
  return {
    archived: false,
    connectionId: "server",
    cwd: "/repo",
    deleteCommandId: null,
    lastSeenCursor: 0,
    latestActivityCursor: 0,
    name: id,
    parentThreadId: null,
    pendingRequestCount: 0,
    pinCursor: 0,
    pinned: false,
    preview: id,
    provisionalThread: null,
    recencyAt: 1,
    remoteThreadId: id,
    status: { type: "idle" },
    unread: 0,
    updatedAt: 1,
    ...overrides,
  };
}
