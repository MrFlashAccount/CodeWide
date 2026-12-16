import { defineHygieneConfig } from "@sergeigarin/hygene";

import { hygieneIgnorePatterns } from "./scripts/hygieneScope.mts";

const base = defineHygieneConfig({
  architecture: { domainFiles: ["packages/domain/src/**/*.ts"] },
  banDirectEffects: true,
  environment: "universal",
  typeCheck: true,
});

export default {
  ...base,
  ignorePatterns: hygieneIgnorePatterns(""),
  overrides: [
    ...(base.overrides ?? []),
    {
      files: ["packages/**/*.ts", "packages/**/*.tsx"],
      rules: {
        "typescript/explicit-function-return-type": "error",
        "typescript/explicit-member-accessibility": "error",
      },
    },
  ],
};
