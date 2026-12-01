import { describe, expect, it } from "vitest";

import { projectUserMessageAttachments } from "../src/rendering/user-message-attachments";

describe("projectUserMessageAttachments", () => {
  it("uses the companion projection derived from the persisted session", () => {
    expect(
      projectUserMessageAttachments([], {
        items: [
          {
            kind: "image",
            name: "shot.png",
            source: { path: "/srv/codex/shot.png", type: "path" },
          },
          { kind: "file", name: "plan.md", source: { path: "/srv/codex/plan.md", type: "path" } },
        ],
        version: 1,
      }),
    ).toEqual([
      { kind: "image", name: "shot.png", source: { path: "/srv/codex/shot.png", type: "path" } },
      { kind: "file", name: "plan.md", source: { path: "/srv/codex/plan.md", type: "path" } },
    ]);
  });

  it("uses scoped outbox references only before the session item arrives", () => {
    expect(
      projectUserMessageAttachments([], undefined, [
        {
          id: "upload",
          kind: "image",
          name: "shot.png",
          path: "sessions/thread/files/shot.png",
          rootId: "attachments",
        },
      ]),
    ).toEqual([
      {
        kind: "image",
        name: "shot.png",
        source: { path: "sessions/thread/files/shot.png", rootId: "attachments", type: "scoped" },
      },
    ]);
  });

  it("deduplicates the bounded projection and raw session content", () => {
    expect(
      projectUserMessageAttachments([{ path: "/srv/codex/shot.png", type: "localImage" }], {
        items: [
          {
            kind: "image",
            name: "shot.png",
            source: { path: "/srv/codex/shot.png", type: "path" },
          },
        ],
        version: 1,
      }),
    ).toHaveLength(1);
  });
});
