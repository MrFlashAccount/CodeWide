import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  listeners: [] as Array<(event: unknown) => void>,
  list: vi.fn(),
  upsert: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  remove: vi.fn(),
  discover: vi.fn(),
}));

vi.mock("../src/native/native-transport", () => ({
  discoverNativePorts: native.discover,
  listNativePortForwards: native.list,
  removeNativePortForward: native.remove,
  startNativePortForward: native.start,
  stopNativePortForward: native.stop,
  subscribeNativePortForwards: (listener: (event: unknown) => void) => {
    native.listeners.push(listener);
    return () => {};
  },
  upsertNativePortForward: native.upsert,
}));

import { nativePortForwardingStore } from "../src/data/native-port-forwarding-store";

function profile(
  connectionId: string,
  status: "stopped" | "connecting" | "live" | "unavailable",
  localPort: number | null,
  overrides: Record<string, unknown> = {},
) {
  return {
    connectionId,
    enabled: status !== "stopped",
    error: null,
    id: `forward-${connectionId}`,
    label: "localhost:43191",
    localPort,
    preference: "included" as const,
    preferredLocalPort: null,
    previewUrl: localPort === null ? null : `http://127.0.0.1:${localPort}/`,
    remoteHost: "127.0.0.1" as const,
    remotePort: 43_191,
    serviceKey: null,
    status,
    updatedAt: 1,
    ...overrides,
  };
}

function discoveredPort(defaultForwardingEnabled: boolean) {
  return {
    port: 4173,
    name: "Vite",
    group: "/workspace/app",
    details: "vite --port 4173",
    process: "node",
    pid: 101,
    cwd: "/workspace/app",
    kind: "vite" as const,
    forwardingKey: "a".repeat(64),
    defaultForwardingEnabled,
  };
}

describe("native port forwarding store", () => {
  beforeEach(() => {
    native.list.mockReset();
    native.upsert.mockReset();
    native.start.mockReset();
    native.stop.mockReset();
    native.remove.mockReset();
    native.discover.mockReset();
    native.discover.mockResolvedValue({
      ports: [{ ...discoveredPort(false), port: 43_191 }],
      scannedAt: 1,
    });
  });

  it("deduplicates simultaneous loopback link taps and waits for the native port", async () => {
    const connectionId = "dedupe-server";
    native.list.mockResolvedValue([]);
    native.upsert.mockResolvedValue(profile(connectionId, "stopped", null));
    native.start.mockImplementation(async () => {
      const connecting = profile(connectionId, "connecting", null);
      queueMicrotask(() => {
        for (const listener of native.listeners) {
          listener({ profile: profile(connectionId, "live", 46_210), type: "profile" });
        }
      });
      return connecting;
    });

    const input = { connectionId, label: "localhost:43191", remotePort: 43_191 };
    const [first, second] = await Promise.all([
      nativePortForwardingStore.ensureStarted(input),
      nativePortForwardingStore.ensureStarted(input),
    ]);

    expect(first.localPort).toBe(46_210);
    expect(second.localPort).toBe(46_210);
    expect(native.upsert).toHaveBeenCalledTimes(1);
    expect(native.start).toHaveBeenCalledTimes(1);
  });

  it("reuses an already live mapping", async () => {
    const connectionId = "live-server";
    native.list.mockResolvedValue([profile(connectionId, "live", 46_211)]);

    const result = await nativePortForwardingStore.ensureStarted({
      connectionId,
      label: "localhost:43191",
      remotePort: 43_191,
    });

    expect(result.localPort).toBe(46_211);
    expect(native.upsert).not.toHaveBeenCalled();
    expect(native.start).not.toHaveBeenCalled();
  });

  it("reads automatic forwards from native discovery without a second reconciler", async () => {
    const connectionId = "automatic-server";
    const candidate = discoveredPort(true);
    native.discover.mockResolvedValue({ ports: [candidate], scannedAt: Date.now() });
    const forwarded = profile(connectionId, "live", 46_212, {
      label: candidate.name,
      preference: "automatic",
      remotePort: candidate.port,
      serviceKey: candidate.forwardingKey,
    });
    native.list.mockResolvedValue([forwarded]);

    await nativePortForwardingStore.refreshDiscovery(connectionId);

    expect(nativePortForwardingStore.scope(connectionId).getSnapshot().profiles).toEqual([
      forwarded,
    ]);
    expect(native.upsert).not.toHaveBeenCalled();
    expect(native.start).not.toHaveBeenCalled();
  });

  it("leaves unknown ephemeral services available until explicitly included", async () => {
    const connectionId = "available-server";
    native.list.mockResolvedValue([]);
    native.discover.mockResolvedValue({ ports: [discoveredPort(false)], scannedAt: Date.now() });

    await nativePortForwardingStore.refreshDiscovery(connectionId);

    expect(native.upsert).not.toHaveBeenCalled();
    expect(native.start).not.toHaveBeenCalled();
  });

  it("keeps a failed pushed inventory as an error instead of an endless scan", async () => {
    // Regression: the Companion resends only on change, so an inventory the
    // phone failed to apply left the sheet "Looking for open ports" forever.
    const connectionId = "failed-inventory-server";
    native.list.mockResolvedValue([]);
    native.discover.mockResolvedValue({ ports: [], scannedAt: 0 });
    const scope = nativePortForwardingStore.scope(connectionId);

    scope.inventoryFailed();
    await scope.refreshDiscovery();
    expect(scope.getSnapshot().discoveryStatus).toBe("error");

    native.discover.mockResolvedValue({ ports: [discoveredPort(false)], scannedAt: Date.now() });
    await scope.refreshDiscovery();
    expect(scope.getSnapshot().discoveryStatus).toBe("ready");
    expect(scope.getSnapshot().discoveryError).toBeNull();
  });

  it("publishes profile loading until the initial native list settles", async () => {
    const connectionId = "loading-chip-server";
    const list = Promise.withResolvers<ReturnType<typeof profile>[]>();
    native.list.mockReturnValue(list.promise);
    const scope = nativePortForwardingStore.scope(connectionId);

    const loading = scope.load();
    expect(scope.getSnapshot().profilesStatus).toBe("loading");

    list.resolve([]);
    await loading;
    expect(scope.getSnapshot().profilesStatus).toBe("ready");
  });

  it("does not overwrite an unavailable native event with a stale connecting result", async () => {
    const connectionId = "unavailable-server";
    native.list.mockResolvedValue([profile(connectionId, "stopped", null)]);
    await nativePortForwardingStore.scope(connectionId).load();
    native.start.mockImplementation(async () => {
      const connecting = profile(connectionId, "connecting", null);
      queueMicrotask(() => {
        for (const listener of native.listeners) {
          listener({
            profile: profile(connectionId, "unavailable", 46_213, {
              error: "Nothing is listening on remote localhost:43191",
              previewUrl: null,
            }),
            type: "profile",
          });
        }
      });
      return connecting;
    });

    const result = await nativePortForwardingStore.start(connectionId, `forward-${connectionId}`);

    expect(result.status).toBe("unavailable");
    expect(result.previewUrl).toBeNull();
  });
});
