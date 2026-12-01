import type { OxlintConfig } from "oxlint";

const testPattern = "test/**/*.test.ts";

/** Test files selected when Vitest runs from the workspace root. */
export const workspaceVitestFiles = [
  `packages/**/${testPattern}`,
  `apps/**/${testPattern}`,
  `crates/*/host/${testPattern}`,
];

/** The same Vitest selection relative to the Android package. */
export const androidVitestFiles = [testPattern];

/** Keep Vitest's assertion and auto-import fixes inside its own runner. */
export function scopeVitestOverrides(
  overrides: OxlintConfig["overrides"],
  files: string[],
): NonNullable<OxlintConfig["overrides"]> {
  return (overrides ?? []).map((override) =>
    Object.hasOwn(override.rules ?? {}, "vitest/prefer-importing-vitest-globals")
      ? { ...override, files }
      : override,
  );
}
