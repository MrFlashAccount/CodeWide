import { describe, expect, it } from "vitest";

import { createThreadProjectionStore } from "../src/data/thread-projection-store";

describe("thread projection store", () => {
  it("normalizes a persisted metadata-only snapshot before either projection reads turns", async () => {
    const projectedTurnLengths: number[] = [];
    const store = createThreadProjectionStore({
      details: {
        async applyEvents() {
          return { checkpoint: Promise.resolve(), threads: new Map() };
        },
        async applySnapshot(_connectionId, snapshots) {
          projectedTurnLengths.push(snapshots[0]!.thread.turns.length);
        },
      },
      summaries: {
        async applyEvents() {},
        async applySnapshot(_connectionId, snapshots) {
          projectedTurnLengths.push(snapshots[0]!.thread.turns.length);
        },
      },
    });
    const persistedSnapshot = {
      archived: false,
      thread: {
        cwd: "/repo",
        id: "thread",
        name: "Thread",
        preview: "",
        status: { type: "idle" },
        updatedAt: 1,
      },
    } as never;

    await store.applySnapshot("server", [persistedSnapshot], 1);

    expect(projectedTurnLengths).toEqual([0, 0]);
  });

  it("durably applies detail before publishing the summary lifecycle", async () => {
    const order: string[] = [];
    const threads = new Map();
    const store = createThreadProjectionStore({
      details: {
        async applyEvents() {
          order.push("detail-events");
          return { checkpoint: Promise.resolve(), threads };
        },
        async applySnapshot() {
          order.push("detail-snapshot");
        },
      },
      summaries: {
        async applyEvents() {
          order.push("summary-events");
        },
        async applySnapshot() {
          order.push("summary-snapshot");
        },
      },
    });

    const projected = await store.applyEvents("server", []);
    await store.applySnapshot("server", [], 0);

    expect(order).toEqual([
      "detail-events",
      "summary-events",
      "detail-snapshot",
      "summary-snapshot",
    ]);
    expect(projected.threads).toBe(threads);
  });

  it("does not publish summary state or acknowledge success after detail persistence fails", async () => {
    let summaryApplied = false;
    const store = createThreadProjectionStore({
      details: {
        async applyEvents() {
          throw new Error("detail persistence failed");
        },
        async applySnapshot() {
          throw new Error("detail persistence failed");
        },
      },
      summaries: {
        async applyEvents() {
          summaryApplied = true;
        },
        async applySnapshot() {
          summaryApplied = true;
        },
      },
    });

    await expect(store.applyEvents("server", [])).rejects.toThrow("detail persistence failed");
    expect(summaryApplied).toBe(false);
  });

  it("does not publish terminal summary state before the detail checkpoint resolves", async () => {
    let resolveCheckpoint!: () => void;
    const checkpoint = new Promise<void>((resolve) => {
      resolveCheckpoint = resolve;
    });
    let summaryApplied = false;
    const store = createThreadProjectionStore({
      details: {
        async applyEvents() {
          return { checkpoint, threads: new Map() };
        },
        async applySnapshot() {},
      },
      summaries: {
        async applyEvents() {
          summaryApplied = true;
        },
        async applySnapshot() {},
      },
    });

    const applying = store.applyEvents("server", []);
    await Promise.resolve();
    expect(summaryApplied).toBe(false);
    resolveCheckpoint();
    await applying;
    expect(summaryApplied).toBe(true);
  });

  it("publishes summaries after the detail checkpoint without a second projection", async () => {
    const order: string[] = [];
    const store = createThreadProjectionStore({
      details: {
        async applyEvents() {
          order.push("detail");
          return {
            checkpoint: Promise.resolve().then(() => {
              order.push("checkpoint");
            }),
            threads: new Map(),
          };
        },
        async applySnapshot() {},
      },
      summaries: {
        async applyEvents() {
          order.push("summary");
        },
        async applySnapshot() {},
      },
    });

    await store.applyEvents("server", []);
    expect(order).toEqual(["detail", "checkpoint", "summary"]);
  });
});
