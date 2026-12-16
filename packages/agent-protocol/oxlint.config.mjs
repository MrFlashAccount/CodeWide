import { libraryConfig } from "@sergeigarin/hygene";

import { hygieneIgnorePatterns } from "../../scripts/hygieneScope.mts";

/** Shared hygiene policy for the runtime-neutral protocol library. */
export default {
  ...libraryConfig,
  ignorePatterns: hygieneIgnorePatterns("packages/agent-protocol/"),
};
