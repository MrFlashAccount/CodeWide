import fallow from "../.fallowrc.json" with { type: "json" };

/** Fallow reads workspace globs directly. Oxlint resolves them from each config's directory. */
export function hygieneIgnorePatterns(prefix: "" | "apps/android/" | "packages/agent-protocol/") {
  return fallow.ignorePatterns.flatMap((pattern) => {
    if (pattern.startsWith("**/")) return [pattern];
    return pattern.startsWith(prefix) ? [pattern.slice(prefix.length)] : [];
  });
}
