import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BOOLEAN_CAPABILITIES,
  OPERATION_NAMES,
  PROVIDER_REQUEST_NAMES,
  checkMessage,
  supportsCapability,
  type CapabilitySet,
  type OperationName,
  type ProviderRequestName,
} from "../src/v1/index";

interface FixtureEntry {
  readonly message: unknown;
  readonly respondsTo: OperationName | ProviderRequestName | null;
}

interface FixtureFile {
  readonly description: string;
  readonly messages: readonly FixtureEntry[];
}

const fixtureDirectory = join(import.meta.dirname, "..", "fixtures", "v1");
const fixtureNames = readdirSync(fixtureDirectory).filter((name) => name.endsWith(".json"));

function loadFixture(name: string): FixtureFile {
  // WHY: fixture files are JSON owned by this package; `checkMessage` below is
  // the runtime proof of every message shape, so the static type only names
  // the envelope that the test reads.
  return JSON.parse(readFileSync(join(fixtureDirectory, name), "utf8")) as FixtureFile;
}

describe("codewide-agent v1 fixtures", () => {
  it("are present", () => {
    expect(fixtureNames).toEqual(
      expect.arrayContaining([
        "client-tools.json",
        "events.json",
        "handshake.json",
        "operations.json",
      ]),
    );
  });

  for (const name of fixtureNames) {
    it(`${name} messages match the v1 shapes and survive a JSON round trip`, () => {
      const fixture = loadFixture(name);
      expect(fixture.messages.length).toBeGreaterThan(0);
      for (const entry of fixture.messages) {
        expect(checkMessage(entry.message, entry.respondsTo)).toEqual([]);
        expect(JSON.parse(JSON.stringify(entry.message))).toEqual(entry.message);
      }
    });
  }

  it("cover every operation request and every event type", () => {
    const messages = fixtureNames.flatMap((name) =>
      loadFixture(name).messages.map((entry) => entry.message),
    );
    const methods = new Set<string>();
    const events = new Set<string>();
    for (const message of messages) {
      if (typeof message !== "object" || message === null) {
        continue;
      }
      const method = (message as { readonly method?: unknown }).method;
      if (method === "event") {
        const type = (message as { readonly params: { readonly type: string } }).params.type;
        events.add(type);
      } else if (typeof method === "string") {
        methods.add(method);
      }
    }
    for (const operation of OPERATION_NAMES) {
      expect(methods).toContain(operation);
    }
    for (const request of PROVIDER_REQUEST_NAMES) {
      expect(methods).toContain(request);
    }
    expect([...events].sort()).toEqual(
      [
        "capability.event",
        "diff.updated",
        "item.completed",
        "item.delta",
        "item.started",
        "plan.updated",
        "request.opened",
        "request.resolved",
        "thread.updated",
        "turn.completed",
        "turn.started",
        "usage.updated",
      ].sort(),
    );
  });
});

describe("shape checks reject drift", () => {
  it("reports an undeclared field, a missing field and an unknown variant", () => {
    const base = {
      method: "event",
      params: { appThreadId: "t", diff: "", turnId: "u", type: "diff.updated" },
    };
    expect(checkMessage(base)).toEqual([]);
    expect(checkMessage({ ...base, params: { ...base.params, extra: 1 } })).toEqual([
      "$.params.extra: undeclared field",
    ]);
    expect(
      checkMessage({
        method: "event",
        params: { appThreadId: "t", turnId: "u", type: "diff.updated" },
      }),
    ).toEqual(["$.params.diff: missing"]);
    expect(checkMessage({ method: "event", params: { type: "turn.paused" } })).toEqual([
      "$.params.type: unknown variant turn.paused",
    ]);
  });

  it("rejects a thread on a report that is not an agent's", () => {
    const report = (kind: string, agentThreadId: string | null): unknown => ({
      method: "event",
      params: {
        appThreadId: "t",
        item: {
          agentThreadId,
          delivery: "wake",
          durationMs: null,
          itemId: "u:notification:0",
          kind,
          name: "npm test",
          result: null,
          status: "completed",
          taskId: "b1",
          toolUses: null,
          type: "taskNotification",
        },
        turnId: "u",
        type: "item.completed",
      },
    });
    expect(checkMessage(report("agent", "t:agent:a1"))).toEqual([]);
    expect(checkMessage(report("command", null))).toEqual([]);
    expect(checkMessage(report("command", "t:agent:a1"))).toEqual([
      "$.params.item.agentThreadId: expected null for kind command",
    ]);
    expect(checkMessage(report("other", "t:agent:a1"))).toEqual([
      "$.params.item.agentThreadId: expected null for kind other",
    ]);
  });

  it("requires the answered operation to check a result", () => {
    expect(checkMessage({ id: 1, result: {} })).toEqual([
      "$: a response needs the operation it answers",
    ]);
    expect(checkMessage({ id: 1, result: {} }, "turn.interrupt")).toEqual([]);
  });
});

describe("client tools", () => {
  const turnStart = {
    id: 1,
    method: "turn.start",
    params: { appThreadId: "t", clientMessageId: null, input: [] },
  };
  const spec = { description: "Lists agents", inputSchema: {}, name: "codewide_list_agents" };

  it("keeps clientTools optional on turn.start and checks each spec", () => {
    expect(checkMessage(turnStart)).toEqual([]);
    expect(
      checkMessage({ ...turnStart, params: { ...turnStart.params, clientTools: [spec] } }),
    ).toEqual([]);
    expect(
      checkMessage({
        ...turnStart,
        params: { ...turnStart.params, clientTools: [{ inputSchema: {}, name: "x" }] },
      }),
    ).toEqual(["$.params.clientTools[0].description: missing"]);
  });

  it("checks tool.call requests and their results", () => {
    const call = {
      id: "claude-host:1",
      method: "tool.call",
      params: { appThreadId: "t", callId: "c", tool: "codewide_list_agents", turnId: "u" },
    };
    expect(checkMessage(call)).toEqual(["$.params.arguments: missing"]);
    expect(
      checkMessage({ id: "claude-host:1", result: { content: [], success: true } }, "tool.call"),
    ).toEqual([]);
    expect(
      checkMessage(
        { id: "claude-host:1", result: { content: [{ type: "image", url: "u" }], success: true } },
        "tool.call",
      ),
    ).toEqual(["$.result.content[0].type: unknown variant image"]);
  });
});

describe("additive capability names", () => {
  const initializeResult = (capabilities: Record<string, unknown>) => ({
    id: 1,
    result: {
      account: null,
      capabilities,
      protocolVersion: 1,
      provider: { displayName: "Claude", id: "claude", modelProvider: "anthropic", version: "0" },
    },
  });
  const original = {
    ...Object.fromEntries(BOOLEAN_CAPABILITIES.map((name) => [name, false])),
    "turns.startWhileActive": "busy",
  };

  it("accepts a declaration with or without them and reads absence as unsupported", () => {
    expect(checkMessage(initializeResult(original), "initialize")).toEqual([]);
    expect(
      checkMessage(
        initializeResult({
          ...original,
          "orchestration.tools": true,
          "threads.crossProviderFork": false,
        }),
        "initialize",
      ),
    ).toEqual([]);
    expect(
      checkMessage(initializeResult({ ...original, "orchestration.tools": "yes" }), "initialize"),
    ).toEqual(["$.result.capabilities.orchestration.tools: expected boolean"]);
    const extension = {
      capabilities: original as CapabilitySet, // WHY: built from the exhaustive name list above.
      primary: false,
      provider: "claude",
      providerName: "Claude",
    };
    expect(supportsCapability(extension, "threads.crossProviderFork")).toBe(false);
  });
});

describe("background task output", () => {
  const command = (extra: Record<string, unknown>): unknown => ({
    method: "event",
    params: {
      appThreadId: "t",
      item: {
        command: "npm test",
        cwd: "/w",
        durationMs: null,
        exitCode: 0,
        itemId: "c",
        output: null,
        status: "completed",
        type: "command",
        ...extra,
      },
      turnId: "u",
      type: "item.completed",
    },
  });
  const page = (status: string): unknown => ({
    id: 1,
    result: { command: null, nextOffset: null, sizeBytes: 0, status, taskId: "b1", text: "" },
  });

  it("keeps the background marker optional on a command item", () => {
    expect(checkMessage(command({}))).toEqual([]);
    expect(
      checkMessage(
        command({
          background: {
            description: "Run the tests",
            startedAt: 1,
            status: "running",
            taskId: "bd3cb8oli",
          },
        }),
      ),
    ).toEqual([]);
    expect(
      checkMessage(
        command({ background: { description: null, startedAt: 1, status: "running", taskId: 7 } }),
      ),
    ).toEqual(["$.params.item.background.taskId: expected string"]);
  });

  it("allows an end time and exit code only on the states that ended", () => {
    const background = (state: Record<string, unknown>): readonly string[] =>
      checkMessage(
        command({ background: { description: null, startedAt: 1, taskId: "b1", ...state } }),
      );
    expect(background({ endedAt: 2, exitCode: 0, status: "completed" })).toEqual([]);
    expect(background({ endedAt: 2, exitCode: null, status: "failed" })).toEqual([]);
    expect(background({ endedAt: 2, status: "stopped" })).toEqual([]);
    expect(background({ status: "unknown" })).toEqual([]);
    expect(background({ exitCode: 0, status: "completed" })).toEqual([
      "$.params.item.background.endedAt: missing",
    ]);
    expect(background({ endedAt: 2, status: "running" })).toEqual([
      "$.params.item.background.endedAt: undeclared field",
    ]);
    expect(background({ endedAt: 2, exitCode: 1, status: "stopped" })).toEqual([
      "$.params.item.background.exitCode: undeclared field",
    ]);
    expect(background({ status: "killed" })).toEqual([
      "$.params.item.background.status: unknown variant killed",
    ]);
  });

  it("checks the page status and requires every page field", () => {
    expect(checkMessage(page("running"), "thread.backgroundTask.read")).toEqual([]);
    expect(checkMessage(page("interim"), "thread.backgroundTask.read")).toEqual([
      "$.result.status: unexpected interim",
    ]);
    expect(
      checkMessage(
        { id: 1, result: { status: "running", taskId: "b1", text: "" } },
        "thread.backgroundTask.read",
      ),
    ).toEqual([
      "$.result.command: missing",
      "$.result.nextOffset: missing",
      "$.result.sizeBytes: missing",
    ]);
    expect(
      checkMessage(
        {
          id: 1,
          result: {
            command: 7,
            nextOffset: null,
            sizeBytes: 0,
            status: "running",
            taskId: "b1",
            text: "",
          },
        },
        "thread.backgroundTask.read",
      ),
    ).toEqual(["$.result.command: expected string"]);
  });

  it("is an additive capability that older declarations omit", () => {
    const extension = {
      capabilities: {
        ...Object.fromEntries(BOOLEAN_CAPABILITIES.map((name) => [name, false])),
        "turns.startWhileActive": "busy",
      } as CapabilitySet, // WHY: built from the exhaustive name list above.
      primary: false,
      provider: "claude",
      providerName: "Claude",
    };
    expect(supportsCapability(extension, "threads.backgroundTaskOutput")).toBe(false);
    expect(supportsCapability(extension, "accounts.rateLimitResets")).toBe(false);
    expect(
      supportsCapability(
        {
          ...extension,
          capabilities: { ...extension.capabilities, "threads.backgroundTaskOutput": true },
        },
        "threads.backgroundTaskOutput",
      ),
    ).toBe(true);
    expect(
      supportsCapability(
        {
          ...extension,
          capabilities: { ...extension.capabilities, "accounts.rateLimitResets": true },
        },
        "accounts.rateLimitResets",
      ),
    ).toBe(true);
  });
});

describe("capability reader", () => {
  const capabilities = {
    ...Object.fromEntries(BOOLEAN_CAPABILITIES.map((name) => [name, false])),
    "turns.startWhileActive": "busy",
    "turns.steer": true,
  } as CapabilitySet; // WHY: built from the exhaustive name list above.

  it("treats a missing extension as a legacy companion with every capability", () => {
    expect(supportsCapability(undefined, "review")).toBe(true);
    expect(supportsCapability(null, "goals")).toBe(true);
  });

  it("reads declared values", () => {
    const extension = { capabilities, primary: false, provider: "claude", providerName: "Claude" };
    expect(supportsCapability(extension, "turns.steer")).toBe(true);
    expect(supportsCapability(extension, "review")).toBe(false);
    expect(supportsCapability(extension, "turns.startWhileActive")).toBe(true);
  });
});
