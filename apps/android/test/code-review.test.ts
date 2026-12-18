import { describe, expect, it } from "vitest";

import {
  codeReviewDocumentRevision,
  codeReviewWorkspaceRevision,
  type CodeReviewFileItem,
} from "../src/features/review/editor/editorBridge";
import { serializeCodeReviewAttachment } from "../src/features/review/comments/reviewComment";

describe("code review contracts", () => {
  it("serializes many line comments into one review attachment", () => {
    const attachment = serializeCodeReviewAttachment([
      { body: "Why remove this?", createdAt: 2, id: "two", line: 9, path: "src/b.ts", side: "old" },
      {
        body: "Please extract this.",
        createdAt: 1,
        id: "one",
        line: 3,
        path: "src/a.ts",
        side: "new",
      },
    ]);
    expect(attachment).toContain("kind: codewide-code-review");
    expect(attachment).toContain("comments: 2");
    expect(attachment.indexOf("src/a.ts")).toBeLessThan(attachment.indexOf("src/b.ts"));
    expect(attachment).toContain("old line 9");
  });

  it("keys immutable documents by content instead of request identity", () => {
    const patches = [{ diff: "@@ -1 +1 @@\n-old\n+new", kind: "update" as const }];
    const revision = codeReviewDocumentRevision("src/a.ts", "new", patches);
    expect(revision).toBe(codeReviewDocumentRevision("src/a.ts", "new", patches));
    expect(revision).not.toBe(codeReviewDocumentRevision("src/a.ts", "newer", patches));
    expect(revision).not.toBe(
      codeReviewDocumentRevision("src/a.ts", "new", [
        { ...patches[0], diff: "@@ -1 +1 @@\n-a\n+b" },
      ]),
    );
  });

  it("changes the tree revision only when Pierre-visible file metadata changes", () => {
    const files: CodeReviewFileItem[] = [
      { additions: 1, deletions: 2, path: "/repo/a.ts", status: "modified", treePath: "a.ts" },
    ];
    expect(codeReviewWorkspaceRevision(files)).toBe(
      codeReviewWorkspaceRevision(files.map((file) => ({ ...file }))),
    );
    expect(codeReviewWorkspaceRevision(files)).not.toBe(
      codeReviewWorkspaceRevision([{ ...files[0], additions: 3 }]),
    );
  });
});
