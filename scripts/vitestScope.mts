const testPattern = "test/**/*.test.ts";

/** Test files selected when Vitest runs from the workspace root. */
export const workspaceVitestFiles = [
  `packages/**/${testPattern}`,
  `apps/**/${testPattern}`,
  `crates/*/host/${testPattern}`,
];
