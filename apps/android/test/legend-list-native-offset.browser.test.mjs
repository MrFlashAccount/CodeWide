import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const requireAndroid = createRequire(new URL("../package.json", import.meta.url));
const { build } = requireAndroid("esbuild");
let browser;
const scripts = new Map();
const historyRowCount = 40;
const historyRowHeight = 100;
const pageRowCount = 10;

async function buildProbe(extension) {
  const nativeEntry = fileURLToPath(
    new URL(`../node_modules/@legendapp/list/react-native.${extension}`, import.meta.url),
  );
  const result = await build({
    absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
    stdin: {
      contents: `
import React, { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Animated, ScrollView, Text, View } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { ThreadTimelineList } from "./src/rendering/ThreadTimelineList";

const rows = Array.from({ length: ${historyRowCount} }, (_, index) => ({ id: String(index) }));
// Android can present an animated native write separately from a Fabric layout.
// Hold that delivery at the host boundary to make the intermediate layout observable.
if (window.probeOptions.trimHistory) {
  const deliver = Animated.Value.prototype.setValue;
  const pending = [];
  Animated.Value.prototype.setValue = function(value) {
    if (window.holdAnimatedWrites) pending.push(() => deliver.call(this, value));
    else deliver.call(this, value);
  };
  window.releaseAnimatedWrites = () => {
    window.holdAnimatedWrites = false;
    pending.forEach(deliverWrite => deliverWrite());
  };
}
function ProbeRow({ item }) {
  useLayoutEffect(() => {
    if (item === rows[0]) bridge.mountedOrigin = true;
  }, [item]);
  return <View testID={"row-" + item.id} style={{ height: ${historyRowHeight} }}><Text>{item.id}</Text></View>;
}

const bridge = { mountedOrigin: false, currentOffset: null, resets: 0, commits: [], commands: [], performance: [], sizeHintCalls: {} };

function getItemSizeHint(item) {
  bridge.sizeHintCalls[item.id] = (bridge.sizeHintCalls[item.id] ?? 0) + 1;
  const even = Number(item.id) % 2 === 0;
  return { size: even ? 60 : 180, status: even ? "exact" : "estimated" };
}

// Model only the Android ReactScrollView.setContentOffset contract. The real native
// LegendList supplies the props; DOM layout supplies physical scroll measurements.
// On Android, null is a reset command, including repeated null -> null commits.
function NativeOffsetScrollView({ contentOffset, ref, ...props }) {
  if (window.probeOptions.prepend) {
    // Android can deliver scroll events queued before Fabric committed a new content origin.
    window.deliverNativeOffset = y => props.onScroll({
      nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 420, height: 4000 } },
    });
  }
  const scrollRef = useRef(null);
  const previousOffset = useRef(null);
  useLayoutEffect(() => {
    const next = contentOffset?.y ?? null;
    bridge.commits.push(next);
    if (previousOffset.current === null || previousOffset.current !== next) {
      previousOffset.current = next;
      bridge.currentOffset = next;
      if (next === null) bridge.resets += 1;
      scrollRef.current?.scrollTo({ animated: false, y: next ?? 0 });
    }
  });
  return <ScrollView {...props} testID="native-offset-probe" ref={value => {
    scrollRef.current = value;
    if (typeof ref === "function") ref(value);
    else if (ref) ref.current = value;
  }} />;
}

function Probe() {
  const list = useRef(null);
  const [positioned, setPositioned] = useState(false);
  const [revision, setRevision] = useState(0);
  const [conversation, setConversation] = useState(0);
  const [data, setData] = useState(() => {
    if (window.probeOptions.empty) return [];
    return window.probeOptions.prepend ? rows.slice(${pageRowCount}) : rows;
  });
  const unread = window.probeOptions.unread || conversation > 0;
  window.probe = {
    readMotion: () => {
      const { scroll, scrollVelocity, start, startBuffered } = list.current.getState();
      return { scroll, scrollVelocity, start, startBuffered };
    },
    hydrate: () => setData(rows),
    trimWindow: (start, end) => setData(rows.slice(start, end)),
    trimHistory: () => setData(rows.slice(-${pageRowCount})),
    scrollToOrigin: () => list.current.scrollToOffset({ animated: false, offset: 0 }),
    newConversation: () => {
      setPositioned(false);
      setConversation(value => value + 1);
    },
    releaseBootstrap: () => setPositioned(true),
    rerender: () => setRevision(value => value + 1),
    jump: () => list.current.scrollToEnd({ animated: false }),
    scrollAway: () => list.current.scrollToOffset({ animated: false, offset: 900 }),
    snapshot: () => {
      const scroller = document.querySelector('[data-testid="native-offset-probe"]');
      return {
        mountedOrigin: bridge.mountedOrigin,
        commits: bridge.commits,
        commands: bridge.commands,
        performance: bridge.performance,
        sizeHintCalls: bridge.sizeHintCalls,
        currentOffset: bridge.currentOffset,
        resets: bridge.resets,
        scroll: scroller?.scrollTop ?? 0,
        viewportHeight: scroller?.clientHeight ?? 0,
        contentHeight: scroller?.scrollHeight ?? 0,
        logicalViewportHeight: list.current?.getState().scrollLength ?? 0,
        row20Position: list.current?.getState().positionByKey("20") ?? null,
        distance: scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : -1,
        ready: list.current?.getState().scrollLength > 0,
      };
    },
  };
  return <View style={{ height: 360, width: 420 }}>
    <LegendList
      data={data}
      estimatedItemSize={100}
      getItemSizeHint={window.probeOptions.perItemEstimate ? getItemSizeHint : undefined}
      estimatedListSize={{ height: 360, width: 420 }}
      extraData={revision}
      maintainVisibleContentPosition={window.probeOptions.trimHistory}
      maintainScrollAtEnd={window.probeOptions.trimHistory}
      initialScrollAtEnd={!positioned && !unread && (!window.probeOptions.delayedTarget || data.length > 0)}
      onScrollDiagnostic={window.probeOptions.observe === false ? undefined : event => {
        if (window.probeOptions.throwObserver) throw new Error("Diagnostic failure");
        if (event.phase === "calculate" || event.phase === "size-batch") {
          bridge.performance.push(event);
          return;
        }
        const observedOffset = document.querySelector('[data-testid="native-offset-probe"]')?.scrollTop ?? 0;
        bridge.commands.push({ ...event, observedOffset });
      }}
      {...(!positioned && unread ? { initialScrollIndex: conversation > 0 ? 8 : 30 } : {})}
      key={conversation}
      keyExtractor={item => item.id}
      recycleItems={false}
      ref={list}
      renderScrollComponent={NativeOffsetScrollView}
      renderItem={({ item }) => <ProbeRow item={item} />}
    />
  </View>;
}
// RN Web supplies scrolling and layout, but doesn't dispatch Android's drag lifecycle.
function KeyboardProbeScrollView({ onScrollBeginDrag, onScrollEndDrag, ...props }) {
  return <NativeOffsetScrollView {...props}
    onPointerDown={onScrollBeginDrag}
    onPointerUp={onScrollEndDrag}
  />;
}

function KeyboardProbe() {
  const list = useRef(null);
  const [keyboard, setKeyboard] = useState({ height: 0, progress: 0 });
  const [positioned, setPositioned] = useState(false);
  window.atTail = () => list.current?.isWithinEndThreshold();
  window.setIme = setKeyboard;
  window.ime = keyboard;
  return <View style={{ height: 1932, width: 420 }}>
    <ThreadTimelineList
      ref={list}
      data={rows}
      renderRevision="keyboard"
      initialScrollAtEnd={!positioned}
      onReady={() => setPositioned(true)}
      maintainVisibleContentPosition
      maintainScrollAtEnd
      maintainScrollAtEndThreshold={0.02}
      keyboardLiftBehavior="always"
      keyboardOffset={109}
      itemSizeEstimate={100}
      overscanDistance={200}
      keyExtractor={item => item.id}
      scrollEventThrottle={16}
      renderScrollComponent={KeyboardProbeScrollView}
      renderItem={({ item }) => <View style={{ height: ${historyRowHeight} }}><Text>{item.id}</Text></View>}
    />
  </View>;
}
createRoot(document.getElementById("root")).render(window.probeOptions.keyboard ? <KeyboardProbe /> : <Probe />);
`,
      loader: "tsx",
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    alias: { "@legendapp/list/react-native": nativeEntry },
    plugins: [
      {
        name: "android-platform-with-dom-layout",
        setup(builder) {
          builder.onResolve(
            {
              filter:
                /^(react-native-keyboard-controller|react-native-reanimated|@legendapp\/list\/keyboard)$/,
            },
            ({ path }) => ({ namespace: "ime", path }),
          );
          const imeModules = {
            "@legendapp/list/keyboard":
              'export { LegendList as KeyboardAwareLegendList } from "@legendapp/list/react-native";',
            "react-native-keyboard-controller": `
              const reanimated = {
                height: { get: () => -window.ime.height },
                progress: { get: () => window.ime.progress },
              };
              export const useKeyboardContext = () => ({ reanimated });`,
            "react-native-reanimated": `
              import { View, ScrollView } from "react-native";
              import { useRef } from "react";
              export const createAnimatedComponent = Component => Component;
              export const useAnimatedProps = read => read();
              export default { View, ScrollView, createAnimatedComponent };
              export const useAnimatedStyle = read => read();
              export const useAnimatedRef = () => useRef(null);
              export const useSharedValue = value => useRef({ value }).current;
              export const useScrollViewOffset = () => {};`,
          };
          builder.onLoad({ filter: /.*/, namespace: "ime" }, ({ path }) => ({
            contents: imeModules[path],
            resolveDir: fileURLToPath(new URL("../", import.meta.url)),
          }));
          builder.onResolve({ filter: /^react-native$/ }, () => ({
            namespace: "probe",
            path: "native",
          }));
          builder.onLoad({ filter: /.*/, namespace: "probe" }, () => ({
            contents: `export * from "react-native-web";
import { Platform as WebPlatform, UIManager as WebUIManager } from "react-native-web";
// The probe supplies its own ScrollView. Mounting an Android-only host would bypass that boundary.
export const UIManager = { ...WebUIManager, hasViewManagerConfig: () => false };
export const requireNativeComponent = name => () => { throw new Error("Unexpected native host: " + name); };
export const Platform = { ...WebPlatform, OS: "android", select: values => values.android ?? values.native ?? values.default };`,
            resolveDir: fileURLToPath(new URL("../", import.meta.url)),
          }));
        },
      },
    ],
    bundle: true,
    define: {
      __DEV__: "false",
      global: "globalThis",
      "process.env.EXPO_PUBLIC_PANE_BODY_MODE": "undefined",
      "process.env.NODE_ENV": '"production"',
    },
    format: "iife",
    logLevel: "silent",
    platform: "browser",
    write: false,
  });
  return result.outputFiles[0].text;
}

before(async () => {
  for (const extension of ["js", "mjs"]) {
    scripts.set(extension, await buildProbe(extension));
  }
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
});

for (const extension of ["js", "mjs"]) {
  test(`${extension}: prepending during an upward gesture cannot reverse viewport velocity`, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<div id="root"></div>');
      await page.evaluate(() => {
        globalThis.probeOptions = { prepend: true, trimHistory: true };
        globalThis.nativeFabricUIManager = {};
      });
      await page.addScriptTag({ content: scripts.get(extension) });
      await expect.poll(() => page.evaluate(() => globalThis.probe?.snapshot().scroll)).toBeGreaterThan(0);
      const readingOffset = 500;
      const anchorOffset = readingOffset + pageRowCount * historyRowHeight;
      const dragDistance = 40;
      const nextOffset = anchorOffset - dragDistance;
      await page.evaluate((offset) => {
        globalThis.probe.releaseBootstrap();
        globalThis.document.querySelector('[data-testid="native-offset-probe"]').scrollTop = offset;
      }, readingOffset);
      await expect.poll(() => page.evaluate(() => globalThis.probe.readMotion().scroll)).toBe(readingOffset);
      const motion = await page.evaluate(async ({ anchorOffset, nextOffset, readingOffset }) => {
        globalThis.probe.hydrate();
        // Wait inside the browser so the old events arrive during the anchor handoff.
        const frameLimit = 60;
        for (let frame = 0; frame < frameLimit && globalThis.probe.readMotion().scroll !== anchorOffset; frame++) {
          await new Promise((resolve) => { globalThis.requestAnimationFrame(resolve); });
        }
        const anchored = globalThis.probe.readMotion().scroll;
        const queuedDragStep = 30;
        globalThis.deliverNativeOffset(readingOffset - queuedDragStep);
        globalThis.deliverNativeOffset(readingOffset - queuedDragStep - queuedDragStep);
        const eventIntervalMs = 5;
        await new Promise((resolve) => { globalThis.setTimeout(resolve, eventIntervalMs); });
        const retained = globalThis.probe.readMotion().scroll;
        globalThis.deliverNativeOffset(nextOffset);
        return { anchored, retained, ...globalThis.probe.readMotion() };
      }, { anchorOffset, nextOffset, readingOffset });
      assert.equal(motion.anchored, anchorOffset);
      assert.equal(motion.retained, anchorOffset);
      assert.equal(motion.scroll, nextOffset);
      assert.ok(motion.scrollVelocity <= 0, `Velocity reversed to ${motion.scrollVelocity}`);
      assert.ok(motion.startBuffered < motion.start, "Keep older rows ready ahead of the gesture");
    } finally {
      await page.close();
    }
  });

  const retainedPageCount = 2;
  const retainedRows = pageRowCount * retainedPageCount;
  const readingIndexWithinWindow = 7;
  for (const [edge, start, end, readingIndex] of [
    ["older", retainedRows, historyRowCount, retainedRows + readingIndexWithinWindow],
    ["newer", 0, retainedRows, readingIndexWithinWindow],
  ]) {
    test(`${extension}: trimming the ${edge} side of history keeps the reading row in the first visible range`, async () => {
      const page = await browser.newPage();
      try {
        await page.setContent('<div id="root"></div>');
        await page.evaluate(() => {
          globalThis.probeOptions = { trimHistory: true };
          globalThis.nativeFabricUIManager = {};
        });
        await page.addScriptTag({ content: scripts.get(extension) });
        await expect
          .poll(() => page.evaluate(() => globalThis.probe?.snapshot().scroll))
          .toBeGreaterThan(0);
        await page.evaluate(() => globalThis.probe.releaseBootstrap());
        const insetIntoRow = 5;
        await page.evaluate((offset) => {
          globalThis.document.querySelector('[data-testid="native-offset-probe"]').scrollTop = offset;
        }, readingIndex * historyRowHeight + insetIntoRow);
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                globalThis.probe.snapshot().performance.findLast((event) => event.phase === "calculate")
                  ?.visibleStartIndex,
            ),
          )
          .toBe(readingIndex);
        await page.evaluate(([start, end]) => globalThis.probe.trimWindow(start, end), [start, end]);
        await expect
          .poll(() =>
            page.evaluate(
              (count) =>
                globalThis.probe
                  .snapshot()
                  .performance.find(
                    (event) =>
                      event.phase === "calculate" && event.dataChanged && event.rowCount === count,
                  )?.visibleStartIndex,
              retainedRows,
            ),
          )
          .toBe(readingIndex - start);
      } finally {
        await page.close();
      }
    });
  }

  test(`${extension}: trimming history at the bottom keeps the last message visible on the first layout`, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<div id="root"></div>');
      await page.evaluate(() => {
        globalThis.probeOptions = { trimHistory: true };
        globalThis.nativeFabricUIManager = {};
      });
      await page.addScriptTag({ content: scripts.get(extension) });
      await expect
        .poll(() => page.evaluate(() => globalThis.probe?.snapshot().scroll))
        .toBeGreaterThan(0);
      await expect
        .poll(() => page.evaluate(() => globalThis.probe.snapshot().distance))
        .toBeLessThanOrEqual(1);
      await page.evaluate(() => globalThis.probe.releaseBootstrap());
      await page.evaluate(() => {
        globalThis.holdAnimatedWrites = true;
        globalThis.probe.trimHistory();
      });
      // Wait until the retained message has moved into the shortened coordinate
      // space, then inspect the physical viewport before releasing animated writes.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const last = globalThis.document.querySelector('[data-testid="row-39"]');
            const view = globalThis.document.querySelector('[data-testid="native-offset-probe"]');
            if (!last || !view) {
              return null;
            }
            return Math.round(
              last.getBoundingClientRect().bottom -
                view.getBoundingClientRect().top +
                view.scrollTop,
            );
          }),
        )
        .toBe(pageRowCount * historyRowHeight);
      const lastMessageOffset = await page.evaluate(() => {
        const last = globalThis.document.querySelector('[data-testid="row-39"]');
        const view = globalThis.document.querySelector('[data-testid="native-offset-probe"]');
        return last.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom;
      });
      assert.ok(
        Math.abs(lastMessageOffset) <= 1,
        `last message ended ${lastMessageOffset}px from the viewport bottom`,
      );
      await page.evaluate(() => globalThis.releaseAnimatedWrites());
      await expect
        .poll(() =>
          page.evaluate(
            (count) =>
              globalThis.probe
                .snapshot()
                .performance.find(
                  (event) =>
                    event.phase === "calculate" && event.dataChanged && event.rowCount === count,
                )?.visibleEndIndex,
            pageRowCount,
          ),
        )
        .toBe(pageRowCount - 1);
      await expect
        .poll(() => page.evaluate(() => globalThis.probe.snapshot().distance))
        .toBeLessThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  test(`${extension}: opening at the tail of delayed history mounts the origin only when visited`, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<div id="root"></div>');
      await page.evaluate(() => {
        window.probeOptions = { delayedTarget: true, empty: true };
        window.nativeFabricUIManager = {};
      });
      await page.addScriptTag({ content: scripts.get(extension) });
      await expect.poll(() => page.evaluate(() => window.probe?.snapshot().ready)).toBe(true);
      await page.evaluate(() => window.probe.hydrate());
      await expect
        .poll(() => page.evaluate(() => window.probe.snapshot().scroll))
        .toBeGreaterThan(0);
      await expect
        .poll(() => page.evaluate(() => window.probe.snapshot().distance))
        .toBeLessThanOrEqual(1);
      assert.equal(await page.evaluate(() => window.probe.snapshot().mountedOrigin), false);
      await page.evaluate(() => {
        window.probe.releaseBootstrap();
        window.probe.scrollToOrigin();
      });
      await expect
        .poll(() => page.evaluate(() => window.probe.snapshot().mountedOrigin))
        .toBe(true);
    } finally {
      await page.close();
    }
  });

  test(`${extension}: Android transcript keeps the tail or reading position on terminal-only IME updates`, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<div id="root"></div>');
      await page.evaluate(() => {
        window.probeOptions = { keyboard: true };
        window.nativeFabricUIManager = {};
      });
      await page.addScriptTag({ content: scripts.get(extension) });
      const list = page.getByTestId("native-offset-probe");
      const distance = () =>
        list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      const height = () => list.evaluate((el) => el.clientHeight);
      const offset = () => list.evaluate((el) => el.scrollTop);
      const ime = (height, progress = height > 0 ? 1 : 0) =>
        page.evaluate((value) => window.setIme(value), { height, progress });
      await expect.poll(height).toBe(1932);
      await expect.poll(distance).toBe(0);
      await ime(923);
      await expect.poll(height).toBe(1118);
      await expect.poll(distance).toBe(0);
      // Scroll into history before dismissing. A valid reading offset survives both transitions.
      await list.dispatchEvent("pointerdown");
      await list.evaluate((el) => {
        el.scrollTop = 900;
      });
      await expect.poll(offset).toBe(900);
      await expect.poll(() => page.evaluate(() => window.atTail())).toBe(false);
      await list.dispatchEvent("pointerup");
      await ime(0);
      await expect.poll(height).toBe(1932);
      await expect.poll(offset).toBe(900);
      await ime(923);
      await expect.poll(height).toBe(1118);
      await expect.poll(offset).toBe(900);
      // Manually reach the open keyboard's end; hiding it must clamp to the new end.
      await list.dispatchEvent("pointerdown");
      await list.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect.poll(distance).toBe(0);
      await expect.poll(() => page.evaluate(() => window.atTail())).toBe(true);
      await list.dispatchEvent("pointerup");
      await ime(0);
      await expect.poll(height).toBe(1932);
      await expect.poll(distance).toBe(0);
      // Reverse a half-open gesture. The composer and viewport consume the same progress.
      await ime(461.5, 0.5);
      await expect.poll(height).toBe(1525);
      await expect.poll(distance).toBe(0);
      await ime(0);
      await expect.poll(height).toBe(1932);
      await expect.poll(distance).toBe(0);
    } finally {
      await page.close();
    }
  });

  test(`${extension}: one per-item hint resolves exact and estimated row positions`, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent('<div id="root"></div>');
      await page.evaluate(() => {
        window.probeOptions = { perItemEstimate: true, unread: true };
        window.nativeFabricUIManager = {};
      });
      await page.addScriptTag({ content: scripts.get(extension) });
      await expect.poll(() => page.evaluate(() => window.probe?.snapshot().ready)).toBe(true);
      await expect
        .poll(() => page.evaluate(() => window.probe.snapshot().row20Position))
        .toBeGreaterThan(2100);
      const sizeHintCalls = await page.evaluate(() => window.probe.snapshot().sizeHintCalls);
      assert.ok(Object.keys(sizeHintCalls).length > 0);
      assert.equal(Math.max(...Object.values(sizeHintCalls)), 1);
    } finally {
      await page.close();
    }
  });

  for (const mode of ["record", "absent", "throw"]) {
    test(`${extension}: internal dispatch diagnostics are observational with ${mode} observer`, async () => {
      const page = await browser.newPage();
      try {
        await page.setContent('<div id="root"></div>');
        await page.evaluate((mode) => {
          window.probeOptions = { observe: mode !== "absent", throwObserver: mode === "throw" };
          window.nativeFabricUIManager = {};
        }, mode);
        await page.addScriptTag({ content: scripts.get(extension) });
        await expect.poll(() => page.evaluate(() => window.probe?.snapshot().ready)).toBe(true);
        await expect
          .poll(() => page.evaluate(() => window.probe.snapshot().scroll))
          .toBeGreaterThan(900);
        await expect
          .poll(() => page.evaluate(() => window.probe?.snapshot().distance))
          .toBeLessThanOrEqual(1);
        await page.evaluate(() => window.probe.scrollAway());
        await expect.poll(() => page.evaluate(() => window.probe.snapshot().scroll)).toBe(900);
        const snapshot = await page.evaluate(() => window.probe.snapshot());
        if (mode === "record") {
          // The native mount seed can settle bootstrap without an imperative command.
          // An explicit request, however, must be observed before native movement.
          const away = snapshot.commands.find(
            (command) => !command.initial && command.offsetPx === 900,
          );
          assert.ok(away, JSON.stringify(snapshot.commands));
          assert.ok(away.observedOffset > 900, "observer must run before the native scroll");
          assert.equal(away.rowCount, 40);
          assert.equal(away.animated, false);
          assert.equal("data" in away, false);
          assert.ok(
            snapshot.performance.some((event) => event.phase === "calculate"),
            JSON.stringify(snapshot.performance),
          );
        } else {
          assert.deepEqual(snapshot.commands, []);
        }
      } finally {
        await page.close();
      }
    });
  }
  for (const empty of [false, true]) {
    for (const unread of [false, true]) {
      test(`${extension}: releasing ${unread ? "unread" : "tail"} bootstrap preserves scrolling after ${empty ? "delayed" : "cached"} data`, async () => {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        try {
          await page.setContent('<div id="root"></div>');
          await page.evaluate(
            (options) => {
              window.probeOptions = options;
              window.nativeFabricUIManager = {};
            },
            { empty, unread },
          );
          await page.addScriptTag({ content: scripts.get(extension) });
          await expect.poll(() => page.evaluate(() => window.probe?.snapshot().ready)).toBe(true);
          if (empty) {
            await page.evaluate(() => window.probe.hydrate());
          }
          await expect
            .poll(() => page.evaluate(() => window.probe.snapshot().scroll))
            .toBeGreaterThan(0);
          await page.evaluate(() => window.probe.jump());
          await expect
            .poll(() => page.evaluate(() => window.probe.snapshot().distance))
            .toBeLessThanOrEqual(1);
          const beforeRelease = await page.evaluate(() => window.probe.snapshot());
          await page.evaluate(() => window.probe.releaseBootstrap());
          await page.evaluate(() => new Promise(requestAnimationFrame));
          await page.evaluate(() => window.probe.rerender());
          await page.evaluate(() => new Promise(requestAnimationFrame));
          const afterRelease = await page.evaluate(() => window.probe.snapshot());
          assert.equal(
            afterRelease.resets,
            beforeRelease.resets,
            JSON.stringify({ beforeRelease, afterRelease }),
          );
          assert.ok(afterRelease.distance <= 1, JSON.stringify(afterRelease));
          await page.evaluate(() => window.probe.scrollAway());
          await page.evaluate(() => window.probe.rerender());
          await expect.poll(() => page.evaluate(() => window.probe.snapshot().scroll)).toBe(900);
          await page.evaluate(() => window.probe.newConversation());
          await expect.poll(() => page.evaluate(() => window.probe.snapshot().scroll)).toBe(800);
          assert.deepEqual(errors, []);
        } catch (error) {
          const snapshot = await page.evaluate(() => window.probe?.snapshot());
          throw new Error(JSON.stringify({ errors, snapshot }), { cause: error });
        } finally {
          await page.close();
        }
      });
    }
  }
}
