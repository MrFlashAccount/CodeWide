import { describe, expect, it } from "vitest";

import {
  codeReviewDocumentEmptyState,
  EMPTY_CHANGES_STATE,
  EMPTY_CHANGES_TREE_STATE,
  LOADING_CHANGE_STATE,
} from "../src/features/review/editor/editorEmptyState";
import type { CodeReviewDocument } from "../src/features/review/editor/editorBridge";

function document(overrides: Partial<CodeReviewDocument> = {}): CodeReviewDocument {
  return {
    patches: [],
    path: "/workspace/file.ts",
    revision: "r1",
    source: "value\n",
    ...overrides,
  };
}

describe("code review empty states", () => {
  it("describes an empty scope in both panes", () => {
    expect(EMPTY_CHANGES_STATE).toEqual({
      message: "Nothing to show in this scope.",
      title: "No changes",
    });
    expect(EMPTY_CHANGES_TREE_STATE).toEqual({
      message: "No changed files in this scope.",
      title: "Nothing to show",
    });
    expect(LOADING_CHANGE_STATE).toEqual({
      message: "Reading the selected file and its diff.",
      title: "Loading file…",
    });
  });

  it("explains deleted files in source mode but preserves a renderable diff", () => {
    const deleted = document({
      displayState: "deleted",
      patches: [{ diff: "-old", kind: "delete" }],
      source: "",
    });
    expect(codeReviewDocumentEmptyState(deleted, "source")?.title).toBe("File was deleted");
    expect(codeReviewDocumentEmptyState(deleted, "unified")).toBeNull();
  });

  it("shows no net change for a file created and removed within the session", () => {
    const createdThenDeleted = document({
      displayState: "deleted",
      fullFileDiff: true,
      patches: [
        { diff: "initial\n", kind: "add" },
        { diff: "@@ -1 +1 @@\n-initial\n+later\n", kind: "update" },
        { diff: "later\n", kind: "delete" },
      ],
      source: "",
    });
    for (const mode of ["unified", "source"] as const) {
      expect(codeReviewDocumentEmptyState(createdThenDeleted, mode)).toEqual({
        message: "This file was created and removed in the selected scope.",
        title: "No net changes",
      });
    }
  });

  it("does not render a fake blank line for an empty document", () => {
    expect(
      codeReviewDocumentEmptyState(document({ displayState: "empty", source: "" }), "source"),
    ).toEqual({
      message: "This file has no content or renderable diff.",
      title: "Nothing to show",
    });
  });

  it("identifies unsupported files without reporting a preview failure", () => {
    expect(
      codeReviewDocumentEmptyState(
        {
          displayState: "unsupported",
          patches: [],
          path: "/workspace/archive.zip",
          revision: "unsupported",
          source: "",
        },
        "source",
      ),
    ).toEqual({
      message: "This file format cannot be previewed in Changes.",
      title: "Unsupported format",
    });
  });
});
