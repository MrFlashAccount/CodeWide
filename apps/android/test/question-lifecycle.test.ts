import { questionAnswerDelivery } from "./fixtures/questionAnswer";
import { projectQuestionAnswerDelivery } from "../src/data/questionAnswerProjection";
import {
  projectThreadSummarySnapshot,
  projectThreadSummaryEvent,
} from "../src/data/thread-summary-projection";
import { createV1TestThread } from "./fixtures/v1Thread";
import type { Turn } from "@codewide/codex-protocol/v0.155.1/v2";
import { expect, it } from "vitest";
import { currentAsyncQuestions } from "../src/data/questionLifecycle";
import { storedThreadToListItem } from "../src/features/threadList/threadListProjection";
import { summary } from "./fixtures/thread-summary";

const question: Turn["items"][number] = {
  delivery: "async",
  id: "question",
  memoryCitation: null,
  phase: null,
  questions: [{ options: ["One", "Two"], title: "Pick" }],
  text: "Pick",
  type: "agentMessage",
};
function turn(items: Turn["items"], status: Turn["status"] = "inProgress"): Turn {
  return {
    completedAt: null,
    durationMs: null,
    error: null,
    id: "turn",
    items,
    itemsView: "full",
    startedAt: null,
    status,
  };
}
const user: Turn["items"][number] = {
  clientId: null,
  content: [{ text: "Continue", text_elements: [], type: "text" }],
  id: "user",
  type: "userMessage",
};

it("keeps questions only during an active turn and retires them on later input or completion", () => {
  expect(currentAsyncQuestions([turn([user, question])]).map((x) => x.item.id)).toEqual([
    "question",
  ]);
  expect(currentAsyncQuestions([turn([question, user])])).toEqual([]);
  for (const status of ["interrupted", "failed", "completed"] as const) {
    expect(currentAsyncQuestions([turn([question], status)])).toEqual([]);
  }
  expect(currentAsyncQuestions([turn([question]), { ...turn([]), id: "newer" }])).toEqual([]);
});

it("projects attention from journal questions and retires it at completion without an answer", () => {
  let row = summary("thread");
  const apply = (operation: Record<string, unknown>) => {
    const mutation = projectThreadSummaryEvent(
      "server",
      {
        codewideThreadPatch: { operation, threadId: "thread", version: 1 },
      },
      () => row,
    );
    expect(mutation?.value).not.toBeNull();
    row = mutation?.value ?? row;
  };
  apply({ item: question, kind: "itemUpsert", turnId: "turn" });
  expect(storedThreadToListItem(row).needsAttention).toBe(true);
  apply({ kind: "turnCompleted", turn: turn([question], "completed") });
  expect(storedThreadToListItem(row).needsAttention).toBe(false);
  apply({ item: question, kind: "itemUpsert", turnId: "turn" });
  expect(storedThreadToListItem(row).needsAttention).toBe(false);
  apply({ item: user, kind: "itemUpsert", turnId: "turn" });
  expect(storedThreadToListItem(row).needsAttention).toBe(false);
});

it("requests attention for pending RPCs and waiting flags even when the chat is read", () => {
  expect(storedThreadToListItem(summary("rpc", { pendingRequestCount: 1 })).needsAttention).toBe(
    true,
  );
  for (const flag of ["waitingOnApproval", "waitingOnUserInput"] as const) {
    expect(
      storedThreadToListItem(
        summary("waiting", { status: { activeFlags: [flag], type: "active" } }),
      ).needsAttention,
    ).toBe(true);
  }
  expect(
    storedThreadToListItem(summary("running", { status: { activeFlags: [], type: "active" } }))
      .needsAttention,
  ).toBe(false);
});

it("retires attention when the answer arrives inside the completed turn instead of a separate user event", () => {
  const row = summary("thread", {
    pendingQuestion: { itemIds: ["question"], turnId: "turn" },
    unread: 1,
  });
  const result = projectThreadSummaryEvent(
    "server",
    {
      codewideThreadPatch: {
        operation: {
          kind: "turnCompleted",
          turn: turn([question, { ...user, clientId: "accepted-answer" }]),
        },
        threadId: "thread",
        version: 1,
      },
    },
    () => row,
  )?.value;
  expect(result).not.toBeNull();
  expect(result && storedThreadToListItem(result)).toMatchObject({
    needsAttention: false,
    unread: 1,
  });
});

it("does not retire a newer question because an earlier turn finishes", () => {
  const row = summary("thread", {
    pendingQuestion: { itemIds: ["question"], turnId: "newer-turn" },
  });
  const result = projectThreadSummaryEvent(
    "server",
    {
      codewideThreadPatch: {
        operation: {
          kind: "turnCompleted",
          turn: turn([question, user]),
        },
        threadId: "thread",
        version: 1,
      },
    },
    () => row,
  )?.value;
  expect(result && storedThreadToListItem(result).needsAttention).toBe(true);
});

it("skips all unanswered questions when their turn completes", () => {
  const row = summary("thread", { pendingQuestion: { itemIds: ["question"], turnId: "turn" } });
  const result = projectThreadSummaryEvent(
    "server",
    {
      codewideThreadPatch: {
        operation: {
          kind: "turnCompleted",
          turn: turn([question, user, { ...question, id: "next-question" }]),
        },
        threadId: "thread",
        version: 1,
      },
    },
    () => row,
  )?.value;
  expect(result && storedThreadToListItem(result).needsAttention).toBe(false);
});

it("retires questions even when completion contains only summary items", () => {
  const row = summary("thread", { pendingQuestion: { itemIds: ["question"], turnId: "turn" } });
  const result = projectThreadSummaryEvent(
    "server",
    {
      codewideThreadPatch: {
        operation: {
          kind: "turnCompleted",
          turn: { ...turn([user]), itemsView: "summary" },
        },
        threadId: "thread",
        version: 1,
      },
    },
    () => row,
  )?.value;
  expect(result && storedThreadToListItem(result).needsAttention).toBe(false);
});

it("keeps a question through commentary but clears it on the normal final answer", () => {
  const commentary = {
    ...question,
    delivery: null,
    id: "comment",
    phase: "commentary" as const,
    questions: null,
  };
  const final = { ...commentary, id: "final", phase: "final_answer" as const };
  expect(currentAsyncQuestions([turn([question, commentary])]).map((x) => x.item.id)).toEqual([
    "question",
  ]);
  expect(currentAsyncQuestions([turn([question, final])])).toEqual([]);
  expect(currentAsyncQuestions([turn([final, question])])).toEqual([]);
  const row = summary("thread", { pendingQuestion: { itemIds: [question.id], turnId: "turn" } });
  const result = projectThreadSummaryEvent(
    "server",
    {
      codewideThreadPatch: {
        operation: { item: final, kind: "itemUpsert", turnId: "turn" },
        threadId: "thread",
        version: 1,
      },
    },
    () => row,
  )?.value;
  expect(result && storedThreadToListItem(result).needsAttention).toBe(false);
  const replay = projectThreadSummaryEvent(
    "server",
    {
      codewideThreadPatch: {
        operation: { item: question, kind: "itemUpsert", turnId: "turn" },
        threadId: "thread",
        version: 1,
      },
    },
    () => result ?? row,
  )?.value;
  expect(storedThreadToListItem(replay ?? result ?? row).needsAttention).toBe(false);
});

it("dismisses only the selected question, preserves unread and keeps independent approvals", () => {
  const row = summary("thread", {
    pendingQuestion: { itemIds: ["one", "two"], turnId: "turn" },
    skippedQuestions: { itemIds: ["one"], turnId: "turn" },
    unread: 1,
  });
  expect(storedThreadToListItem(row).needsAttention).toBe(true);
  const dismissed = { ...row, skippedQuestions: { itemIds: ["one", "two"], turnId: "turn" } };
  expect(storedThreadToListItem(dismissed)).toMatchObject({ needsAttention: false, unread: 1 });
  expect(storedThreadToListItem({ ...dismissed, pendingRequestCount: 1 }).needsAttention).toBe(
    true,
  );
  expect(
    storedThreadToListItem({
      ...dismissed,
      pendingQuestion: { itemIds: ["one"], turnId: "new-turn" },
    }).needsAttention,
  ).toBe(true);
});

it("correlates admission to one qualified question, preserving new questions and approvals through replay", () => {
  const row = summary("question-thread", {
    pendingQuestion: { itemIds: ["question"], turnId: "turn" },
  });
  const delivery = questionAnswerDelivery();
  expect(projectQuestionAnswerDelivery(row, { ...delivery, connectionId: "other" })).toBe(row);
  expect(projectQuestionAnswerDelivery(row, { ...delivery, commandId: "ordinary-message" })).toBe(
    row,
  );
  const submitted = projectQuestionAnswerDelivery(row, delivery);
  expect(storedThreadToListItem(submitted).needsAttention).toBe(false);
  const replay = projectThreadSummarySnapshot(
    "server",
    {
      ...createV1TestThread("question-thread", null, 1, [turn([question])]),
      status: { activeFlags: [], type: "active" },
    },
    false,
    submitted,
  );
  expect(storedThreadToListItem(replay).needsAttention).toBe(false);
  expect(storedThreadToListItem({ ...submitted, pendingRequestCount: 1 }).needsAttention).toBe(
    true,
  );
  const newer = { ...submitted, pendingQuestion: { itemIds: ["question", "new"], turnId: "turn" } };
  expect(storedThreadToListItem(newer).needsAttention).toBe(true);
  const nextTurn = { ...submitted, pendingQuestion: { itemIds: ["new"], turnId: "new-turn" } };
  expect(projectQuestionAnswerDelivery(nextTurn, delivery)).toBe(nextTurn);
  expect(storedThreadToListItem(nextTurn).needsAttention).toBe(true);
});
