import { describe, expect, it } from "vitest";

import {
  composerAttachmentPreviewKind,
  composerAttachmentSource,
} from "../src/rendering/composer-attachment-preview";

const image = {
  id: "image-1",
  kind: "image" as const,
  name: "shot.png",
  path: "sessions/thread/files/shot.png",
  rootId: "attachments",
};

describe("composer attachment preview", () => {
  it("preserves the scoped companion reference", () => {
    expect(composerAttachmentSource(image)).toEqual({
      kind: "scoped",
      path: "sessions/thread/files/shot.png",
      rootId: "attachments",
    });
  });

  it("routes images and documents into the shared preview kinds", () => {
    expect(composerAttachmentPreviewKind(image)).toBe("image");
    expect(
      composerAttachmentPreviewKind({
        ...image,
        id: "markdown-1",
        kind: "file",
        name: "review.md",
        path: "sessions/thread/files/review.md",
      }),
    ).toBe("markdown");
  });
});
