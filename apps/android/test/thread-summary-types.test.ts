import { describe, expect, it } from "vitest";

import {
  normalizeStoredThreadSummary,
  normalizeThreadStatus,
} from "../src/data/thread-summary-types";
import type { StoredThreadSummary } from "../src/data/thread-summary-types";

function summary(): StoredThreadSummary {
  return {
    archived: false,
    connectionId: "server",
    cwd: "/repo",
    deleteCommandId: null,
    lastSeenCursor: 0,
    latestActivityCursor: 0,
    name: "Thread",
    parentThreadId: null,
    pendingRequestCount: 0,
    pinned: false,
    preview: "Preview",
    provisionalThread: null,
    recencyAt: 1,
    remoteThreadId: "thread",
    status: { type: "idle" },
    unread: 0,
    updatedAt: 1,
  };
}

describe("thread summary normalization", () => {
  it("does not invent lifecycle for a malformed summary", () => {
    const malformed = { ...summary(), status: undefined } as unknown as StoredThreadSummary;

    expect(normalizeStoredThreadSummary(malformed).status).toEqual({ type: "notLoaded" });
  });

  it("normalizes malformed active status flags", () => {
    expect(normalizeThreadStatus({ type: "active" })).toEqual({ activeFlags: [], type: "active" });
  });
});
