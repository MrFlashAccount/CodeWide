import { expect, it } from "vitest";

import { MAX_TURN_ATTACHMENTS, MAX_TURN_SKILLS, MAX_TURN_TEXT_CHARS } from "../src/index.js";
import { createTextOutboxCommand } from "../src/outbox.js";

it("sends the selected Fast tier on a new turn without changing a steer command", () => {
  const options = { effort: "ultra", model: "gpt-6-sol", serviceTier: "priority" };
  const start = createTextOutboxCommand("server", "thread", "hello", { type: "start" }, options);
  const steer = createTextOutboxCommand(
    "server",
    "thread",
    "hello",
    { expectedTurnId: "turn", type: "steer" },
    options,
  );
  expect(start.params).toMatchObject({
    effort: "ultra",
    model: "gpt-6-sol",
    serviceTier: "priority",
  });
  expect(steer.params).not.toHaveProperty("serviceTier");
});

it("keeps the selected PR with starts, queued messages and steers, outside authored input", () => {
  for (const mode of [
    { type: "start" },
    { type: "queue" },
    { expectedTurnId: "running", type: "steer" },
  ] as const) {
    const command = createTextOutboxCommand("server", "shared-thread", "Check the PR", mode, {
      reviewPullRequest: "selected-pr",
    });
    expect(command.params["codewideReviewPullRequest"]).toBe("selected-pr");
    expect(command.params["input"]).toEqual([
      { text: "Check the PR", text_elements: [], type: "text" },
    ]);
  }
});

it("does not send turn/start-only overrides in a steer request", () => {
  const command = createTextOutboxCommand(
    "server",
    "thread",
    "change direction",
    { expectedTurnId: "active-turn", type: "steer" },
    {
      effort: "high",
      model: "gpt-5.6",
      permissions: ":workspace",
      personality: "pragmatic",
      skills: [{ name: "openai-docs", path: "/skills/openai-docs" }],
    },
    "steer-1",
  );
  expect(command.method).toBe("turn/steer");
  expect(command.params).toEqual({
    clientUserMessageId: "steer-1",
    expectedTurnId: "active-turn",
    input: [
      { text: "change direction", text_elements: [], type: "text" },
      { name: "openai-docs", path: "/skills/openai-docs", type: "skill" },
    ],
    threadId: "thread",
  });
});

it("persists root-scoped file inputs for companion-side resolution", () => {
  const command = createTextOutboxCommand(
    "server",
    "thread",
    "inspect this",
    { type: "start" },
    {
      attachments: [
        {
          id: "a1",
          kind: "image",
          name: "screenshot.png",
          path: "uploads/screenshot.png",
          rootId: "workspace",
        },
      ],
    },
  );
  expect(command.params["input"]).toEqual([
    { text: "inspect this", text_elements: [], type: "text" },
    {
      kind: "image",
      name: "screenshot.png",
      path: "uploads/screenshot.png",
      rootId: "workspace",
      type: "remoteFile",
    },
  ]);
});

it("queues a queue command and starts a start command", () => {
  expect(createTextOutboxCommand("server", "thread", "later", { type: "queue" }).state).toBe(
    "queued",
  );
  expect(createTextOutboxCommand("server", "thread", "now").state).toBe("pending");
});

it("rejects empty or unbounded commands", () => {
  expect(() => createTextOutboxCommand("server", "thread", "")).toThrow("empty");
  expect(() =>
    createTextOutboxCommand("server", "thread", "x".repeat(MAX_TURN_TEXT_CHARS + 1)),
  ).toThrow("exceeds");
  expect(() =>
    createTextOutboxCommand(
      "server",
      "thread",
      "x",
      { type: "start" },
      {
        attachments: Array.from({ length: MAX_TURN_ATTACHMENTS + 1 }, (_, index) => ({
          id: `a-${index}`,
          rootId: "workspace",
          path: `uploads/${index}`,
          name: String(index),
          kind: "file" as const,
        })),
      },
    ),
  ).toThrow("attachments");
  expect(() =>
    createTextOutboxCommand(
      "server",
      "thread",
      "x",
      { type: "start" },
      {
        skills: Array.from({ length: MAX_TURN_SKILLS + 1 }, (_, index) => ({
          name: `skill-${index}`,
          path: `/skills/${index}`,
        })),
      },
    ),
  ).toThrow("skills");
});
