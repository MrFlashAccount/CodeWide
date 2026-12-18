import { describe, expect, it } from "vitest";
import type { StoredConnection } from "../src/data/connection-profile-types";
import { createWorkspaceSession } from "../src/data/workspace-session";

function connection(endpoint: string): StoredConnection {
  return {
    displayName: "Test",
    enabled: true,
    endpoint,
    iconId: "desktop",
    id: "server",
    lastError: null,
    lastErrorAt: null,
    sortOrder: 0,
    state: "live",
    token: "test-profile-token",
  };
}

function mint() {
  return Promise.withResolvers<{ expiresAt: number; sessionToken: string }>();
}

describe("V1 workspace session ownership", () => {
  it("rejects a late authorization mint after removal, including callers sharing it", async () => {
    const pending = mint();
    const saved = connection("https://one.example");
    let calls = 0;
    const sessions = createWorkspaceSession({
      mintNativeSession: () =>
        ++calls === 1
          ? pending.promise
          : Promise.resolve({ expiresAt: Date.now() + 60_000, sessionToken: "new-test-token" }),
      projectConnections: () => [],
      randomUUID: () => "unused",
    });
    const first = sessions.scopedHttpAuthorization(saved);
    const duplicate = sessions.scopedHttpAuthorization(saved);
    const settled = Promise.allSettled([first, duplicate]);
    sessions.forgetHttpAuthorization(saved.id);
    pending.resolve({ expiresAt: Date.now() + 60_000, sessionToken: "removed-test-token" });
    expect((await settled).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(await sessions.scopedHttpAuthorization(saved)).toBe("Bearer new-test-token");
  });
  it("shares one credential-qualified mint and reuses its unexpired authorization", async () => {
    const pending = mint();
    const saved = connection("https://one.example");
    const profiles = [saved];
    let calls = 0;
    const sessions = createWorkspaceSession({
      mintNativeSession: () => {
        calls += 1;
        return pending.promise;
      },
      projectConnections: () => profiles,
      randomUUID: () => "test-request",
    });
    expect(sessions.currentConnections()).toBe(profiles);
    const first = sessions.scopedHttpAuthorization(saved);
    const second = sessions.scopedHttpAuthorization(saved);
    expect(calls).toBe(1);
    pending.resolve({ expiresAt: Date.now() + 60_000, sessionToken: "minted-test-token" });
    expect(await first).toBe("Bearer minted-test-token");
    expect(await second).toBe("Bearer minted-test-token");
    expect(await sessions.scopedHttpAuthorization(saved)).toBe("Bearer minted-test-token");
    expect(calls).toBe(1);
  });

  it("invalidates authorization when the endpoint or explicit profile authority changes", async () => {
    let calls = 0;
    const sessions = createWorkspaceSession({
      mintNativeSession: async () => ({
        sessionToken: `mint-${++calls}`,
        expiresAt: Date.now() + 60_000,
      }),
      projectConnections: () => [],
      randomUUID: () => "test-request",
    });
    const original = connection("https://one.example");
    const replacement = connection("https://two.example");
    expect(await sessions.scopedHttpAuthorization(original)).toBe("Bearer mint-1");
    expect(await sessions.scopedHttpAuthorization(replacement)).toBe("Bearer mint-2");
    sessions.forgetHttpAuthorization(replacement.id);
    expect(await sessions.scopedHttpAuthorization(replacement)).toBe("Bearer mint-3");
  });

  it("does not let an older completion clear a replacement mint", async () => {
    const previous = mint();
    const replacement = mint();
    const saved = connection("https://one.example");
    let calls = 0;
    const sessions = createWorkspaceSession({
      mintNativeSession: () => (++calls === 1 ? previous.promise : replacement.promise),
      projectConnections: () => [saved],
      randomUUID: () => "test-request",
    });
    const first = sessions.scopedHttpAuthorization(saved);
    const second = sessions.scopedHttpAuthorization(saved, true);
    previous.resolve({ expiresAt: 0, sessionToken: "expired-test-token" });
    await first;
    const third = sessions.scopedHttpAuthorization(saved);
    expect(calls).toBe(2);
    replacement.resolve({ expiresAt: Date.now() + 60_000, sessionToken: "replacement-test-token" });
    expect(await second).toBe("Bearer replacement-test-token");
    expect(await third).toBe("Bearer replacement-test-token");
  });

  it("clears a failed mint so a later request can recover", async () => {
    const failure = new Error("native proof failed");
    let calls = 0;
    const sessions = createWorkspaceSession({
      mintNativeSession: async () => {
        if (++calls === 1) {
          throw failure;
        }
        return { expiresAt: Date.now() + 60_000, sessionToken: "recovered-test-token" };
      },
      projectConnections: () => [],
      randomUUID: () => "test-request",
    });
    const saved = connection("https://one.example");
    await expect(sessions.scopedHttpAuthorization(saved)).rejects.toBe(failure);
    expect(await sessions.scopedHttpAuthorization(saved)).toBe("Bearer recovered-test-token");
  });
});
