import { describe, expect, it } from "vitest";

import {
  AUTO_ATTACH_PASTE_MIN_CHARS,
  captureClipboardLargePaste,
} from "../src/features/composer/attachments/largePasteCapture";

describe("composer large-paste attachments", () => {
  it("preserves the replacement deletion when selected text is replaced", () => {
    const pasted = "z".repeat(AUTO_ATTACH_PASTE_MIN_CHARS + 1);
    expect(captureClipboardLargePaste("keep remove tail", pasted, { end: 11, start: 5 })).toEqual({
      attachmentText: pasted,
      draftText: "keep  tail",
      insertionOffset: 5,
      pastedDraftText: `keep ${pasted} tail`,
    });
  });

  it("does not convert a shorter insertion", () => {
    expect(
      captureClipboardLargePaste("", "x".repeat(AUTO_ATTACH_PASTE_MIN_CHARS - 1), null),
    ).toBeNull();
  });

  it("keeps an exact-threshold insertion in the composer", () => {
    expect(
      captureClipboardLargePaste("", "x".repeat(AUTO_ATTACH_PASTE_MIN_CHARS), null),
    ).toBeNull();
  });

  it("keeps the complete native clipboard payload in one attachment", () => {
    const pasted = "clipboard".repeat(20_000);
    const capture = captureClipboardLargePaste("before remove after", pasted, {
      end: 13,
      start: 7,
    });

    expect(capture).toEqual({
      attachmentText: pasted,
      draftText: "before  after",
      insertionOffset: 7,
      pastedDraftText: `before ${pasted} after`,
    });
  });
});
