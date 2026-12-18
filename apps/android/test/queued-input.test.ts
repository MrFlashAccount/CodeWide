import { describe, expect, it } from "vitest";

import { parseQueuedInput, queuedInputPayload } from "../src/data/queued-input";

describe("queued input", () => {
  it("keeps file attachments structured instead of flattening them into message text", () => {
    const input = parseQueuedInput({
      input: [
        { text: "Review this", text_elements: [], type: "text" },
        {
          kind: "file",
          name: "review.md",
          path: "sessions/thread/files/review.md",
          rootId: "attachments",
          type: "remoteFile",
        },
        { name: "ignored by the queue editor", path: "/tmp/SKILL.md", type: "skill" },
      ],
    });

    expect(input).toEqual({
      attachments: [
        {
          id: "attachments\u0000sessions/thread/files/review.md",
          kind: "file",
          name: "review.md",
          path: "sessions/thread/files/review.md",
          rootId: "attachments",
        },
      ],
      text: "Review this",
    });
    expect(queuedInputPayload(input.text, input.attachments)).toEqual([
      { text: "Review this", text_elements: [], type: "text" },
      {
        kind: "file",
        name: "review.md",
        path: "sessions/thread/files/review.md",
        rootId: "attachments",
        type: "remoteFile",
      },
    ]);
  });

  it("supports attachment-only queued prompts", () => {
    expect(
      queuedInputPayload("", [
        {
          id: "file",
          kind: "file",
          name: "notes.md",
          path: "notes.md",
          rootId: "attachments",
        },
      ]),
    ).toEqual([
      {
        kind: "file",
        name: "notes.md",
        path: "notes.md",
        rootId: "attachments",
        type: "remoteFile",
      },
    ]);
  });
});
