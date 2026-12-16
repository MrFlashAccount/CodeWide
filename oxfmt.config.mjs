import base from "@sergeigarin/hygene/oxfmt.json" with { type: "json" };

import { hygieneIgnorePatterns } from "./scripts/hygieneScope.mts";

export default { ...base, ignorePatterns: hygieneIgnorePatterns("") };
