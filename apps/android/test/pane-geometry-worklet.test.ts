import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

import type { PaneArrangement } from "../src/routeComposition/paneGeometry";

const appRequire = createRequire(new URL("../package.json", import.meta.url));
const { transformSync } = createRequire(appRequire.resolve("babel-jest"))("@babel/core");
function compileAndroidModule(
  sourceUrl: URL,
  dependencies: ReadonlyMap<string, Record<string, unknown>>,
): Record<string, unknown> {
  const result = transformSync(readFileSync(sourceUrl, "utf8"), {
    babelrc: false,
    caller: { isDev: false, name: "metro", platform: "android" },
    configFile: false,
    filename: sourceUrl.pathname,
    presets: [appRequire.resolve("babel-preset-expo")],
  });
  if (typeof result?.code !== "string") {
    throw new Error("Android transform produced no code");
  }
  const exports: Record<string, unknown> = {};
  const context = createContext({
    __DEV__: false,
    exports,
    require: (name: string) => {
      const dependency = dependencies.get(name);
      if (!dependency) {
        throw new Error(`Unexpected geometry dependency: ${name}`);
      }
      return dependency;
    },
  });
  runInContext("globalThis.global = globalThis", context);
  runInContext(result.code, context);
  return exports;
}

function transferToUi(value: unknown): unknown {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value !== "function") {
    throw new Error("Uninitialized UI dependency");
  }
  const data: unknown = Reflect.get(value, "__initData");
  const captured: unknown = Reflect.get(value, "__closure");
  if (
    typeof data !== "object" ||
    data === null ||
    typeof captured !== "object" ||
    captured === null
  ) {
    throw new Error("Missing worklet metadata");
  }
  const code: unknown = Reflect.get(data, "code");
  if (typeof code !== "string") {
    throw new Error("Missing UI executable code");
  }
  const closure: Record<string, unknown> = {};
  for (const [key, dependency] of Object.entries(captured)) {
    closure[key] = transferToUi(dependency);
  }
  const executable: unknown = runInContext(`(${code})`, createContext({}));
  if (typeof executable !== "function") {
    throw new Error("Invalid UI executable code");
  }
  return executable.bind({ __closure: closure });
}

function invoke(callable: unknown, args: readonly unknown[]): unknown {
  if (typeof callable !== "function") {
    throw new Error("Missing geometry function");
  }
  return Reflect.apply(callable, undefined, args);
}

describe("Android-transformed pane geometry", () => {
  const sidebarDimensions = compileAndroidModule(
    new URL("../src/ui/sidebarDimensions.ts", import.meta.url),
    new Map(),
  );
  const geometry = compileAndroidModule(
    new URL("../src/routeComposition/paneGeometry.ts", import.meta.url),
    new Map([
      ["./paneMotionSpec", { COVERED_CATALOG_OPACITY: 0 }],
      ["../ui/sidebarDimensions", sidebarDimensions],
    ]),
  );
  const sizes = compileAndroidModule(
    new URL("../src/ui/paneSplitSizes.ts", import.meta.url),
    new Map(),
  );
  const divider = compileAndroidModule(
    new URL("../src/routeComposition/paneDividerGeometry.ts", import.meta.url),
    new Map([["../ui/paneSplitSizes", sizes]]),
  );
  it.each(["RN", "UI"] as const)(
    "covers the stationary pane, dims it, and restores it under the same finger on %s",
    (runtime) => {
      const fn = (name: string) => (runtime === "UI" ? transferToUi(divider[name]) : divider[name]);
      const width = 1000;
      for (const pair of ["left+center", "center+right"] as const) {
        const position = (raw: number, locked: string) =>
          invoke(fn("dividerPosition"), [pair, width, { locked, raw }]);
        expect(position(295, "none")).toEqual({ edge: 300, locked: "none" });
        expect(position(140, "none")).toEqual({ edge: 0, locked: "leading" });
        expect(position(158, "leading")).toEqual({ edge: 0, locked: "leading" });
        expect(position(320, "leading")).toEqual({ edge: 320, locked: "none" });
        for (const edge of [280, 230, 180, 0]) {
          const frame = invoke(fn("previewDivider"), [pair, { edge, width }, FROM]);
          expect(frame).toMatchObject(
            pair === "left+center"
              ? { catalogWidth: 300, detailX: edge }
              : { centerWidth: 300, rightX: edge },
          );
        }
      }
      for (const edge of [710, 750, 800, 1000]) {
        expect(invoke(fn("previewDivider"), ["center+right", { edge, width }, TO])).toMatchObject({
          centerClipWidth: edge,
          rightWidth: 300,
          rightX: 700,
        });
      }
      expect(
        invoke(fn("dividerPosition"), ["left+center", width, { locked: "none", raw: 999 }]),
      ).toEqual({ edge: 500, locked: "none" });
      expect(
        invoke(fn("dividerPosition"), ["center+right", width, { locked: "none", raw: 900 }]),
      ).toEqual({ edge: 1000, locked: "trailing" });
      expect(
        invoke(fn("dividerPosition"), ["center+right", width, { locked: "trailing", raw: 690 }]),
      ).toEqual({ edge: 690, locked: "none" });
      const shade = (visible: number) => Number(invoke(fn("paneScrimProgress"), [visible, width]));
      expect(shade(400)).toBe(0);
      expect(shade(300)).toBe(0);
      expect(shade(280)).toBeGreaterThan(0);
      // The cue must already be prominent halfway through the drag before fullscreen snaps.
      expect(shade(225)).toBeGreaterThan(0.5);
      expect(shade(225)).toBeGreaterThan(shade(280));
      expect(shade(150)).toBe(1);
      expect(shade(0)).toBe(1);
    },
  );
  const lefts = ["alone", "beside", "covered", "under"] as const;
  const rights = ["beside", "cover", "offscreen"] as const;

  it.each(["RN", "UI"] as const)("places every arrangement on %s", (runtime) => {
    const resolve =
      runtime === "UI" ? transferToUi(geometry["paneGeometry"]) : geometry["paneGeometry"];
    for (const left of lefts) {
      for (const right of rights) {
        const arrangement: PaneArrangement = {
          centerLeftRadius: 12,
          centerRightRadius: 12,
          left,
          right,
          sidebar: true,
        };
        // A 1200 wide frame gives the sidebar its plain 34 % share.
        const sidebar = 408;
        const detailX = left === "alone" ? 1200 : left === "beside" ? sidebar : 0;
        const detailWidth = left === "beside" ? 1200 - sidebar : 1200;
        const centerWidth = right === "offscreen" ? detailWidth : detailWidth / 2;
        const catalogWidth = left === "beside" || left === "covered" ? sidebar : 1200;
        const rightWidth = right === "cover" ? detailWidth : detailWidth / 2;
        const detailVisibleWidth = 1200 - detailX;
        const rightVisibleWidth = left === "alone" || right === "offscreen" ? 0 : rightWidth;
        expect(invoke(resolve, [arrangement, 1200])).toEqual({
          catalogOpacity: left === "covered" ? 0 : 1,
          catalogVisibleWidth: detailX,
          catalogWidth,
          centerClipWidth: detailVisibleWidth - rightVisibleWidth,
          centerLeftRadius: 12,
          centerRightRadius: 12,
          centerWidth,
          detailVisibleWidth,
          detailWidth,
          detailX,
          rightVisibleWidth,
          rightWidth,
          rightX: 1200 - rightVisibleWidth,
        });
      }
    }
  });

  it.each(["RN", "UI"] as const)("interpolates pane positions on %s", (runtime) => {
    const resolve =
      runtime === "UI"
        ? transferToUi(geometry["interpolatePaneGeometry"])
        : geometry["interpolatePaneGeometry"];
    expect(invoke(resolve, [FROM, TO, 0.5])).toEqual({
      catalogOpacity: 0.5,
      catalogVisibleWidth: 150,
      catalogWidth: 300,
      centerClipWidth: 750,
      centerLeftRadius: 6,
      centerRightRadius: 6,
      centerWidth: 750,
      detailVisibleWidth: 1050,
      detailWidth: 1050,
      detailX: 150,
      rightVisibleWidth: 300,
      rightWidth: 525,
      rightX: 900,
    });
  });

  it.each(["RN", "UI"] as const)("derives the pane chrome inset on %s", (runtime) => {
    const interpolate =
      runtime === "UI"
        ? transferToUi(geometry["interpolatePaneGeometry"])
        : geometry["interpolatePaneGeometry"];
    const inset =
      runtime === "UI" ? transferToUi(geometry["paneChromeInset"]) : geometry["paneChromeInset"];
    const halfway = invoke(interpolate, [FROM, TO, 0.5]);
    // Only panes partially exposed by their neighbour have a trailing inset.
    expect(invoke(inset, [halfway, "catalog"])).toBe(150);
    expect(invoke(inset, [halfway, "center"])).toBe(0);
    expect(invoke(inset, [halfway, "destination"])).toBe(0);
    expect(invoke(inset, [halfway, "right"])).toBe(225);
    for (const box of ["center", "destination", "right"]) {
      expect(invoke(inset, [TO, box])).toBe(0);
    }
  });
});

/** Opening the right pane beside the center over a catalog that slides away. */
const FROM = {
  catalogOpacity: 1,
  catalogVisibleWidth: 300,
  catalogWidth: 300,
  centerClipWidth: 900,
  centerLeftRadius: 12,
  centerRightRadius: 0,
  centerWidth: 900,
  detailVisibleWidth: 900,
  detailWidth: 900,
  detailX: 300,
  rightVisibleWidth: 0,
  rightWidth: 450,
  rightX: 1200,
};
const TO = {
  catalogOpacity: 0,
  catalogVisibleWidth: 0,
  catalogWidth: 300,
  centerClipWidth: 600,
  centerLeftRadius: 0,
  centerRightRadius: 12,
  centerWidth: 600,
  detailVisibleWidth: 1200,
  detailWidth: 1200,
  detailX: 0,
  rightVisibleWidth: 600,
  rightWidth: 600,
  rightX: 600,
};
