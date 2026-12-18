import type { Turn } from "@codewide/codex-protocol/v0.155.1/v2";
import type { ActivityMetrics, ProjectedTurnMetadata } from "@codewide/sync-client";
import { act, fireEvent, render, within } from "@testing-library/react-native";
import type { TimelineItem } from "../src/features/conversation/timeline/timelineTypes";
import { CompletedTurnHistory } from "../src/features/conversation/turns/CompletedTurnHistory";
import { persistentExpansionStates } from "../src/features/conversation/turns/disclosureState";
import { projectTurnPresentation } from "../src/features/conversation/turns/turnProjection";

type TurnItem = Extract<TimelineItem, { kind: "turn" }>;

const reasoning: Turn["items"][number] = {
  content: [],
  id: "reasoning",
  summary: ["Checking the answer"],
  type: "reasoning",
};
const command: Turn["items"][number] = {
  aggregatedOutput: "done",
  command: "printf done",
  commandActions: [],
  cwd: "/workspace",
  durationMs: 10,
  exitCode: 0,
  id: "command",
  processId: null,
  source: "agent",
  status: "completed",
  type: "commandExecution",
};

function agentMessage(id: string, text: string): Turn["items"][number] {
  return {
    delivery: null,
    id,
    memoryCitation: null,
    phase: "commentary",
    questions: null,
    text,
    type: "agentMessage",
  };
}

function metrics(kinds: string[], count: number): ActivityMetrics {
  return {
    commands: {},
    ranges: [],
    total: {
      count,
      kinds,
      outputFootprint: {
        basis: "approxBytesPerToken",
        bytes: 0,
        estimatedInputCostUsd: null,
        estimatedTokens: 0,
        version: 1,
      },
    },
    version: 1,
  };
}

function completedTurn(
  activity: Turn["items"],
  itemsView: Turn["itemsView"] = "full",
  codewide: ProjectedTurnMetadata = {},
): TurnItem {
  const turn: Turn & { codewide: ProjectedTurnMetadata } = {
    codewide,
    completedAt: 2,
    durationMs: 1000,
    error: null,
    id: "turn",
    itemsView,
    items: [
      {
        clientId: null,
        content: [{ text: "Prompt", text_elements: [], type: "text" }],
        id: "prompt",
        type: "userMessage",
      },
      ...activity,
      agentMessage("answer", "Final answer"),
    ],
    startedAt: 1,
    status: "completed",
  };
  return {
    connectionId: "server",
    id: turn.id,
    key: "server/thread/turn",
    kind: "turn",
    scope: "server/thread",
    threadId: "thread",
    turn,
  };
}

function history(
  item: TurnItem,
  forceExpanded = false,
  onLoadItems?: (id: string) => Promise<void>,
) {
  return (
    <CompletedTurnHistory
      compact
      forceExpanded={forceExpanded}
      item={item}
      {...(onLoadItems === undefined ? {} : { onLoadItems })}
    />
  );
}

beforeEach(() => {
  persistentExpansionStates.clear();
});

it.each([false, true])(
  "hides a fully loaded thinking-only accordion (forced open: %s)",
  (forceExpanded) => {
    const cases: ProjectedTurnMetadata[] = [
      {},
      { activity: { count: 1, kinds: ["reasoning"] } },
      { activityMetrics: metrics(["reasoning"], 1) },
      { activityMetrics: metrics([], 0) },
    ];
    const view = render(history(completedTurn([reasoning]), forceExpanded));
    for (const metadata of cases) {
      const item = completedTurn([reasoning], "full", metadata);
      view.rerender(history(item, forceExpanded));
      expect(view.queryByTestId("turn-activity")).toBeNull();
      expect(projectTurnPresentation(item, null, false, false).agentBubbleFill).toBe(false);
    }
  },
);

it.each([{ activity: [] }, { activity: [agentMessage("empty", "   ")] }])(
  "hides history containing no visible activity: %j",
  ({ activity }) => {
    const view = render(history(completedTurn(activity), true));
    expect(view.queryByTestId("turn-activity")).toBeNull();
  },
);

it.each(["summary", "notLoaded"] as const)(
  "does not offer an empty accordion when %s metadata declares only reasoning",
  (itemsView) => {
    const load = jest.fn(async () => undefined);
    const item = completedTurn([], itemsView, { activity: { count: 2, kinds: ["reasoning"] } });
    const view = render(history(item, false, load));
    expect(view.queryByTestId("turn-activity")).toBeNull();
    expect(projectTurnPresentation(item, null, false, false).agentBubbleFill).toBe(false);
    view.rerender(
      history(
        completedTurn([], itemsView, { activityMetrics: metrics(["reasoning"], 2) }),
        false,
        load,
      ),
    );
    expect(view.queryByTestId("turn-activity")).toBeNull();
    expect(load).not.toHaveBeenCalled();
  },
);

it("keeps real tool activity and its server-provided figures alongside hidden reasoning", () => {
  const item = completedTurn([reasoning, command], "full", {
    // A projection persisted by an older Companion may still count the
    // footer-owned aggregate diff once. The client removes that legacy count.
    activityMetrics: metrics(["commandExecution", "turnDiff"], 59),
  });
  const view = render(history(item, true));
  expect(view.getByRole("button", { name: "Collapse activity ran commands · 58" })).toBeVisible();
  // The tool step never draws in the bubble: its group opens the activity sheet.
  expect(view.queryByText("printf done")).toBeNull();
  fireEvent.press(view.getByRole("button", { name: /^Open activity/ }));
  expect(view.getByText("printf done")).toBeVisible();
  expect(view.queryByRole("button", { name: "Open printf done" })).toBeNull();
  expect(view.queryByTestId("thinking-status")).toBeNull();
  expect(projectTurnPresentation(item, null, false, false).agentBubbleFill).toBe(true);
});

it("preserves earlier agent messages in completed history", () => {
  const view = render(
    history(completedTurn([reasoning, agentMessage("progress", "Intermediate update")]), true),
  );
  expect(
    within(view.getByTestId("turn-activity-list")).getByText("Intermediate update"),
  ).toBeVisible();
  expect(view.queryByTestId("thinking-status")).toBeNull();
});

it("keeps a metadata-only plan even when item counts are zero", () => {
  const metadata = {
    plan: {
      explanation: "Recorded plan",
      steps: [{ status: "completed" as const, step: "Check output" }],
    },
  };
  const item = completedTurn([reasoning], "full", { ...metadata, activityMetrics: metrics([], 0) });
  const view = render(history(item, true));
  expect(view.getAllByTestId("turn-activity-list").length).toBeGreaterThan(0);
  fireEvent.press(view.getByRole("button", { name: /^Open activity/ }));
  expect(view.getByText("Plan")).toBeVisible();
  expect(view.queryByRole("button", { name: "Open Plan" })).toBeNull();
  expect(view.getByTestId("activity-step-row")).not.toHaveProp("onPress");
  expect(projectTurnPresentation(item, null, false, false).agentBubbleFill).toBe(true);
});

it("keeps a turn diff out of Activity because the footer owns it", () => {
  const diff =
    "diff --git a/example.txt b/example.txt\n--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+after";
  const item = completedTurn([reasoning], "full", {
    diff,
    activityMetrics: metrics(["turnDiff"], 1),
  });
  const view = render(history(item, true));
  expect(view.queryByTestId("turn-activity")).toBeNull();
  expect(view.queryByText("Turn diff")).toBeNull();
});

it("hides a sparse summary without Companion's positive activity signal", () => {
  const load = jest.fn(async () => undefined);
  const item = completedTurn([], "summary");
  const view = render(history(item, false, load));
  expect(view.queryByTestId("turn-activity")).toBeNull();
  expect(projectTurnPresentation(item, null, false, false).agentBubbleFill).toBe(false);
  expect(load).not.toHaveBeenCalled();
});

it.each(["summary", "notLoaded"] as const)(
  "preserves explicit lazy loading for a %s turn when Companion declares visible activity",
  async (itemsView) => {
    const metadata: ProjectedTurnMetadata =
      itemsView === "notLoaded"
        ? { activity: { count: 2, kinds: ["reasoning", "commandExecution"] } }
        : { activityMetrics: metrics(["reasoning", "commandExecution"], 2) };
    const load = jest.fn(async () => undefined);
    const view = render(history(completedTurn([], itemsView, metadata), false, load));
    expect(load).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(view.getByRole("button", { name: /^Expand activity/ }));
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("turn");
    view.rerender(history(completedTurn([reasoning], "full", metadata), false, load));
    expect(view.queryByTestId("turn-activity")).toBeNull();
  },
);

it("reveals lazily loaded nonempty history after expansion", async () => {
  const load = jest.fn(async () => undefined);
  const metadata = { activityMetrics: metrics(["agentMessage"], 1) };
  const view = render(history(completedTurn([], "summary", metadata), false, load));
  await act(async () => {
    fireEvent.press(view.getByRole("button", { name: /^Expand activity/ }));
  });
  view.rerender(
    history(
      completedTurn([reasoning, agentMessage("progress", "Loaded update")], "full", metadata),
      false,
      load,
    ),
  );
  expect(within(view.getByTestId("turn-activity-list")).getByText("Loaded update")).toBeVisible();
});

it("spans the row while a running turn shows only a subagent", () => {
  const spawn: Turn["items"][number] = {
    agentsStates: {},
    id: "spawn",
    model: null,
    prompt: "Audit the renderer boundary.",
    reasoningEffort: null,
    receiverThreadIds: ["child"],
    senderThreadId: "turn",
    status: "inProgress",
    tool: "spawnAgent",
    type: "collabAgentToolCall",
  };
  const item = completedTurn([spawn]);
  const running: TurnItem = {
    ...item,
    turn: {
      ...item.turn,
      completedAt: null,
      items: item.turn.items.filter((entry) => entry.type !== "agentMessage"),
      status: "inProgress",
    },
  };
  // The subagent's name and description need the width; navigation alone used to shrink the bubble.
  expect(projectTurnPresentation(running, null, false, false).agentBubbleFill).toBe(true);
});
