import { describe, expect, it } from "vitest";

import { codeReviewMenuActions } from "../src/features/review/workspace/codeReviewMenu";
import { changeScopeMenuActions } from "../src/rendering/change-menu";

const scopes = ["session", "lastTurn", "staged", "unstaged", "uncommitted", "branch"] as const;

describe("Changes menus", () => {
  it("keeps the composer Changes chip limited to scope selection", () => {
    expect(changeScopeMenuActions(scopes, "uncommitted")).toEqual([
      { id: "scope:session", label: "Session", section: "Changes", selected: false },
      { id: "scope:uncommitted", label: "Uncommitted", section: "Changes", selected: true },
      { id: "scope:branch", label: "Branch", section: "Changes", selected: false },
    ]);
  });

  it("keeps layout and display controls in the code review menu", () => {
    expect(
      codeReviewMenuActions({
        mode: "split",
        scopes,
        selectedScope: "branch",
        wrapLines: true,
      }),
    ).toEqual([
      { id: "scope:session", label: "Session", section: "Changes", selected: false },
      { id: "scope:uncommitted", label: "Uncommitted", section: "Changes", selected: false },
      { id: "scope:branch", label: "Branch", section: "Changes", selected: true },
      { id: "view:unified", label: "Unified", section: "Layout", selected: false },
      { id: "view:split", label: "Split", section: "Layout", selected: true },
      { id: "view:source", label: "File", section: "Layout", selected: false },
      { id: "wrap", label: "Wrap lines", section: "Display", selected: true },
    ]);
  });
});
