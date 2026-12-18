import { describe, expect, it } from "vitest";

import type { ThreadChangeResource } from "../src/data/workspace-resource-database";
import { codeReviewFilesForDocument } from "../src/features/review/resources/reviewFiles";

const change: ThreadChangeResource = {
  additions: 3,
  availability: "available",
  deletions: 1,
  itemId: "item-1",
  kind: "update",
  path: "/repo/src/existing.ts",
  turnId: "turn-1",
};

describe("code review attachment files", () => {
  it("selects a recorded change without replacing its diff metadata", () => {
    const files = codeReviewFilesForDocument([change], change.path);

    expect(files).toEqual([change]);
    expect(files[0]?.sourceOnly).toBeUndefined();
  });

  it("adds an attached code file as a source-only review file", () => {
    const files = codeReviewFilesForDocument([change], "/tmp/attached.py");

    expect(files).toHaveLength(2);
    expect(files[1]).toMatchObject({
      availability: "available",
      path: "/tmp/attached.py",
      sourceOnly: true,
    });
  });
});
