import { defineHygieneConfig } from "@sergeigarin/hygene";

import { androidVitestFiles, scopeVitestOverrides } from "../../scripts/vitestScope.mts";

const base = defineHygieneConfig({
  architecture: {
    uiFiles: ["src/ui/**/*.{ts,tsx}", "src/presentation/**/*.{ts,tsx}"],
    uiForbiddenImportPatterns: ["**/native/**", "**/data/**"],
  },
  banDirectEffects: true,
  environment: "universal",
  typeCheck: true,
});
const restrictedImports = base.rules?.["no-restricted-imports"];
const baseRestrictedImports = Array.isArray(restrictedImports) ? restrictedImports[1] : undefined;
if (
  typeof baseRestrictedImports !== "object" ||
  !("paths" in baseRestrictedImports) ||
  baseRestrictedImports.paths === undefined
) {
  throw new TypeError("The Android policy requires the shared restricted import paths.");
}

/** Full shared hygiene policy scoped to the V1 Android implementation. */
export default {
  ...base,
  globals: {
    EventSource: "readonly",
    fetch: "readonly",
    indexedDB: "readonly",
    localStorage: "readonly",
    sessionStorage: "readonly",
    WebSocket: "readonly",
  },
  ignorePatterns: [
    ".expo/**",
    "android/app/src/main/assets/**",
    "vendor/reacticx/**",
    "coverage/**",
    "dist/**",
    "node_modules/**",
    "src/vendor/reacticx/**",
  ],
  jsPlugins: [
    ...(base.jsPlugins ?? []),
    { name: "codewide-v1", specifier: "./oxlint-v1-quality.cjs" },
    { name: "codewide-presentation", specifier: "./oxlint-presentation-tokens.cjs" },
  ],
  // Oxlint only accepts type-analysis options on the root config.
  options: {},
  overrides: [
    ...scopeVitestOverrides(base.overrides, androidVitestFiles),
    {
      files: ["app/**", "src/**"],
      rules: {
        "codewide-v1/imports-separated-from-code": "error",
        "codewide-v1/no-manual-react-memoization": "error",
        "codewide-v1/overflow-menu-trigger": "error",
        "codewide-v1/require-public-export-jsdoc": "error",
        "codewide-v1/stylesheet-properties-multiline": "error",
      },
    },
    {
      files: [
        "src/CodeWideScreen.tsx",
        "src/features/**/*.ts",
        "src/features/**/*.tsx",
        "src/rendering/**/*.ts",
        "src/rendering/**/*.tsx",
        "src/ui/**/*.ts",
        "src/ui/**/*.tsx",
      ],
      rules: { "codewide-presentation/presentation-tokens": "error" },
    },
    {
      // The shared trigger is the single owner of the overflow glyph.
      files: ["src/ui/overflowMenuIcon.ts"],
      rules: { "codewide-v1/overflow-menu-trigger": "off" },
    },
    {
      env: { node: true },
      files: ["*.{js,cjs,mjs}", "scripts/**", "test/**"],
    },
    {
      env: { browser: true },
      files: ["assets/**"],
    },
  ],
  rules: {
    ...base.rules,
    "no-restricted-imports": [
      "error",
      {
        ...baseRestrictedImports,
        paths: [
          ...baseRestrictedImports.paths,
          {
            importNames: ["useCallback", "useMemo"],
            message:
              "React Compiler owns render memoization. Use useEvent only for retained callbacks and an explicit state/ref/model owner for stateful identities.",
            name: "react",
          },
        ],
      },
    ],
  },
};
