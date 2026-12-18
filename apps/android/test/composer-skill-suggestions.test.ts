import { describe, expect, it } from "vitest";

import type { CatalogSkill } from "../src/data/skill-catalog-types";
import {
  composerSkillSuggestions,
  containsSkillInvocation,
  markdownForComposerSubmission,
} from "../src/features/composer/skills/composer-skill-suggestions";

const skills: CatalogSkill[] = [
  {
    catalog: {
      description: "Stress-test a change",
      pluginLink: { plugin: { icon: null, id: "quality", label: "Quality" }, status: "resolved" },
      source: "user",
      title: "quality:review",
    },
    description: "Review code",
    enabled: true,
    name: "quality:review",
    path: "/skills/review",
  },
  { description: "Hidden", enabled: false, name: "disabled", path: "/skills/disabled" },
];

describe("composer skill suggestions", () => {
  it("maps enabled catalog results to canonical dollar invocations", () => {
    expect(composerSkillSuggestions(skills, "review")).toEqual([
      {
        description: "Stress-test a change",
        group: "Quality",
        id: "skill:/skills/review",
        insertText: "$quality:review",
        kind: "skill",
        label: "review",
        name: "quality:review",
        path: "/skills/review",
        plugin: { icon: null, id: "quality", label: "Quality" },
        url: "codewide-skill://%2Fskills%2Freview",
      },
    ]);
    expect(composerSkillSuggestions(skills, "disabled")).toEqual([]);
  });

  it("removes composer metadata links before submission", () => {
    expect(
      markdownForComposerSubmission("Use [$review](codewide-skill://%2Fskills%2Freview) now"),
    ).toBe("Use $review now");
  });

  it("matches only complete skill invocation tokens", () => {
    expect(containsSkillInvocation("Use $review now", "review")).toBe(true);
    expect(containsSkillInvocation("$review\nthen continue", "review")).toBe(true);
    expect(containsSkillInvocation("Use $reviewer", "review")).toBe(false);
    expect(containsSkillInvocation("prefix$review", "review")).toBe(false);
  });
});
