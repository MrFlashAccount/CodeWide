import { defineConfig } from "vitest/config";

import { workspaceVitestFiles } from "./scripts/vitestScope.mts";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
    },
    include: workspaceVitestFiles,
    testTimeout: 15_000,
  },
});
