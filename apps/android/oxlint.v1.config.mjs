import { globSync, readFileSync } from "node:fs";

import strict from "./oxlint.config.mts";

// Keep the historical V1 regression baseline comparable. The workspace lint
// checks all files with the strict Android profile, including these rules.
const reactDoctorRules = Object.fromEntries(
  Object.entries(strict.rules).filter(([rule]) => rule.startsWith("react-doctor/")),
);
const disabledReactDoctorRules = Object.fromEntries(
  Object.keys(reactDoctorRules).map((rule) => [rule, "off"]),
);
const reactHookTypeScriptFiles = globSync(["app/(workspace)/**/*.ts", "src/**/*.ts"], {
  cwd: import.meta.dirname,
}).filter((file) =>
  /\buse[A-Z][A-Za-z0-9_]*\s*\(/u.test(readFileSync(new URL(file, import.meta.url), "utf8")),
);
const v1OwnedFiles = [
  "app/legacy.tsx",
  "app/(workspace)/**/*.ts",
  "app/(workspace)/**/*.tsx",
  "src/**/*.ts",
  "src/**/*.tsx",
];

export default {
  ...strict,
  options: { typeAware: true, typeCheck: true },
  overrides: [
    ...strict.overrides,
    {
      files: ["app/(workspace)/**/*.ts", "src/**/*.ts"],
      rules: disabledReactDoctorRules,
    },
    {
      files: reactHookTypeScriptFiles,
      rules: reactDoctorRules,
    },
    {
      files: v1OwnedFiles,
      rules: {
        "react-doctor/context-provider-value-from-unmemoized-local-literal": "off",
        "react-doctor/jsx-no-constructed-context-values": "off",
        "react-doctor/jsx-no-jsx-as-prop": "off",
        "react-doctor/jsx-no-new-array-as-prop": "off",
        "react-doctor/jsx-no-new-function-as-prop": "off",
        "react-doctor/jsx-no-new-object-as-prop": "off",
      },
    },
  ],
};
