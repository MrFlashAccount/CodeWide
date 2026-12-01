import { describe, expect, it, vi } from "vitest";

import { OrderedProjectionGate, type ProjectionWork } from "../src/native/ordered-projection-gate";

describe("OrderedProjectionGate", () => {
  it("does not apply or acknowledge later live batches after a failed batch", async () => {
    const applied: number[] = [];
    const acknowledged: number[] = [];
    const failures: unknown[] = [];
    const gate = new OrderedProjectionGate((cause) => failures.push(cause));

    gate.enqueue({
      acknowledge: () => acknowledged.push(10),
      apply: async () => {
        applied.push(10);
        throw new Error("disk full");
      },
      recovery: false,
    });
    gate.enqueue({
      acknowledge: () => acknowledged.push(11),
      apply: async () => {
        applied.push(11);
      },
      recovery: false,
    });
    await gate.settled();

    expect(applied).toEqual([10]);
    expect(acknowledged).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(gate.blocked).toBe(true);
  });

  it("reopens only after a successful checkpoint replay", async () => {
    const apply = vi
      .fn<(cursor: number) => Promise<void>>()
      .mockRejectedValueOnce(new Error("write failed"))
      .mockResolvedValue(undefined);
    const acknowledged: number[] = [];
    const gate = new OrderedProjectionGate(() => undefined);

    gate.enqueue({
      acknowledge: () => acknowledged.push(20),
      apply: () => apply(20),
      recovery: false,
    });
    gate.enqueue({
      acknowledge: () => acknowledged.push(21),
      apply: () => apply(21),
      recovery: false,
    });
    gate.enqueue({
      acknowledge: () => acknowledged.push(21),
      apply: () => apply(21),
      recovery: true,
    });
    gate.enqueue({
      acknowledge: () => acknowledged.push(22),
      apply: () => apply(22),
      recovery: false,
    });
    await gate.settled();

    expect(apply.mock.calls.map(([cursor]) => cursor)).toEqual([20, 21, 22]);
    expect(acknowledged).toEqual([21, 22]);
    expect(gate.blocked).toBe(false);
  });

  it("stays blocked when checkpoint recovery also fails", async () => {
    const applied: string[] = [];
    const gate = new OrderedProjectionGate(() => undefined);

    gate.enqueue({
      acknowledge: () => undefined,
      apply: async () => {
        throw new Error("live");
      },
      recovery: false,
    });
    gate.enqueue({
      acknowledge: () => undefined,
      apply: async () => {
        applied.push("checkpoint");
        throw new Error("checkpoint");
      },
      recovery: true,
    });
    gate.enqueue({
      acknowledge: () => undefined,
      apply: async () => {
        applied.push("later");
      },
      recovery: false,
    });
    await gate.settled();

    expect(applied).toEqual(["checkpoint"]);
  });

  it("coalesces queued live batches while the current durable projection is busy", async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const applied: number[][] = [];
    const acknowledged: number[] = [];
    const gate = new OrderedProjectionGate(() => undefined);
    const batch = (values: number[]): ProjectionWork =>
      ({
        acknowledge: () => acknowledged.push(values.at(-1)!),
        apply: async () => {
          applied.push(values);
        },
        mergeWith: (newer) => {
          const tagged = newer as ProjectionWork & { values?: number[] };
          return tagged.values === undefined ? null : batch([...values, ...tagged.values]);
        },
        recovery: false,
        values,
      }) as ProjectionWork & { values: number[] };

    gate.enqueue({
      acknowledge: () => acknowledged.push(1),
      apply: async () => {
        await blocked;
      },
      recovery: false,
    });
    gate.enqueue(batch([2]));
    gate.enqueue(batch([3, 4]));
    release();
    await gate.settled();

    expect(applied).toEqual([[2, 3, 4]]);
    expect(acknowledged).toEqual([1, 4]);
  });
});
