import { connectionId } from "@codewide/domain";
import { toRenderBlock } from "@codewide/renderers";
import { act, fireEvent, render } from "@testing-library/react-native";

import { OptimisticTurn } from "../src/features/conversation/turns/OptimisticTurn";
import { PreTurnLifecycleRows } from "../src/features/conversation/turns/PreTurnLifecycleRows";
import type { TimelineItem } from "../src/features/conversation/timeline/timelineTypes";

type OptimisticItem = Extract<TimelineItem, { kind: "optimistic" }>;

function optimisticItem(status: OptimisticItem["status"]): OptimisticItem {
  return {
    attachments: [],
    createdAt: 1_750_000_000_000,
    id: "command-1",
    kind: "optimistic",
    lastError: null,
    scope: "server/thread",
    status,
    text: "Continue the task",
  };
}

function compactionBlock(phase: "completed" | "started") {
  return toRenderBlock({
    connectionId: connectionId("server"),
    itemId: "compaction",
    key: `server/thread/turn/compaction/${phase}`,
    payload: {
      codewideLifecyclePhase: phase,
      id: "compaction",
      type: "contextCompaction",
    },
    threadId: "thread",
    turnId: "turn",
    type: "contextCompaction",
    unknown: false,
  });
}

it("stops presenting an App Server-accepted message as pending", () => {
  const view = render(<OptimisticTurn item={optimisticItem("sending")} />);

  expect(view.getByTestId("pending-user-message-shimmer")).toBeTruthy();
  expect(view.getByLabelText("Message sending to companion")).toBeTruthy();

  view.rerender(<OptimisticTurn item={optimisticItem("appServerAccepted")} />);

  expect(view.queryByTestId("pending-user-message-shimmer")).toBeNull();
  expect(view.getByLabelText("Message sent")).toBeTruthy();
  expect(view.getByText("Continue the task")).toBeTruthy();
});

it("explains App Server conversation ownership without exposing its diagnostic", () => {
  const item = {
    ...optimisticItem("failed"),
    lastError: "This thread is open elsewhere. Close it there and retry resume to continue.",
  };
  const view = render(<OptimisticTurn item={item} />);

  expect(
    view.getByText(
      "This conversation is open in another app. Close it there, then try again here.",
    ),
  ).toBeTruthy();
  expect(view.queryByText(/retry resume/)).toBeNull();
});

it.each([
  { lastError: "Unsupported model", message: "Message was rejected: Unsupported model" },
  { lastError: null, message: "Message was rejected. Edit it and retry." },
])("preserves a failed message explanation: $message", ({ lastError, message }) => {
  const view = render(<OptimisticTurn item={{ ...optimisticItem("failed"), lastError }} />);

  expect(view.getByText(message)).toBeVisible();
  for (const status of view.getAllByLabelText("Message failed")) {
    expect(status).toBeVisible();
  }
  expect(view.getByText("Continue the task")).toBeVisible();
  expect(view.queryByTestId("pending-user-message-shimmer")).toBeNull();
});

it("can retry the same failed bubble again after the host accepts a retry but rejects the turn", async () => {
  const onRetry = jest.fn(async () => undefined);
  const view = render(<OptimisticTurn item={optimisticItem("failed")} onRetry={onRetry} />);
  const retry = () => {
    fireEvent.press(view.getByLabelText("Retry message"));
  };
  await act(async () => {
    retry();
  });
  expect(view.getByLabelText("Retry message")).toBeEnabled();
  await act(async () => {
    retry();
  });
  expect(onRetry.mock.calls).toEqual([["command-1"], ["command-1"]]);
});

it("shows compaction as a separate running lifecycle until completion", () => {
  const view = render(
    <PreTurnLifecycleRows
      blocks={[compactionBlock("started")]}
      turnKey="server/thread/turn"
      turnStatus="inProgress"
    />,
  );

  expect(view.getByLabelText("Compacting context, running")).toBeTruthy();
  expect(view.getByTestId("calm-running-spinner")).toBeTruthy();

  view.rerender(
    <PreTurnLifecycleRows
      blocks={[compactionBlock("completed")]}
      turnKey="server/thread/turn"
      turnStatus="inProgress"
    />,
  );

  expect(view.getByLabelText("Context compacted, completed")).toBeTruthy();
  expect(view.queryByTestId("calm-running-spinner")).toBeNull();
});
