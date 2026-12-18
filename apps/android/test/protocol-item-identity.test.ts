import { describe, expect, it } from "vitest";

import {
  nextFileChangeItemKey,
  toolRichItemIdentity,
} from "../src/features/conversation/protocol/protocolItemIdentity";

describe("streaming protocol item identity", () => {
  it("does not couple a file row key to its mutable diff body", () => {
    const before = nextFileChangeItemKey(new Map(), "src/app.ts");
    const after = nextFileChangeItemKey(new Map(), "src/app.ts");

    expect(after).toBe(before);
  });

  it("does not remount an id-less text result when its body grows", () => {
    expect(toolRichItemIdentity({ text: "partial", type: "text" }, 2)).toBe(
      toolRichItemIdentity({ text: "partial result", type: "text" }, 2),
    );
  });

  it("prefers protocol identity over position", () => {
    expect(toolRichItemIdentity({ id: "result-1", text: "first", type: "text" }, 0)).toBe(
      toolRichItemIdentity({ id: "result-1", text: "updated", type: "text" }, 3),
    );
  });
});
