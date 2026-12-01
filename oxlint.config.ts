import { defineHygieneConfig } from "@sergeigarin/hygene";

import { workspaceVitestFiles, scopeVitestOverrides } from "./scripts/vitestScope.mts";

const base = defineHygieneConfig({
  architecture: { domainFiles: ["packages/domain/src/**/*.ts"] },
  banDirectEffects: true,
  environment: "universal",
  typeCheck: true,
});

export default {
  ...base,
  ignorePatterns: [
    "packages/codex-protocol/src/generated/**",
    "packages/rendering-core/src/svgbob-wasm.generated.ts",
  ],
  overrides: [
    ...scopeVitestOverrides(base.overrides, workspaceVitestFiles),
    {
      files: ["packages/**/*.ts", "packages/**/*.tsx"],
      rules: {
        "typescript/explicit-function-return-type": "error",
        "typescript/explicit-member-accessibility": "error",
      },
    },
    {
      env: { node: true },
      files: ["*.{ts,mjs}", "scripts/**", "e2e/**", "packages/release-tools/**", "**/*.test.*"],
    },
    { env: { browser: true }, files: ["docs/design/**"] },
  ],
};
