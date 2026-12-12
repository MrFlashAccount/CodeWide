// Renders the real Pull requests surfaces in React Native Web over a fake companion that answers
// with wire-contract fixtures, then checks layout and write invariants at phone and tablet widths.
// Set PULL_REQUEST_CAPTURE_DIR to also save one screenshot per frame for visual review.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const requireAndroid = createRequire(new URL("../package.json", import.meta.url));
const { build } = requireAndroid("esbuild");
const androidRoot = fileURLToPath(new URL("../", import.meta.url));
const TABLET_WIDTH = 1024;
const PHONE_WIDTH = 360;
const UNFOLDED_WIDTH = 960;
const captureDir = process.env.PULL_REQUEST_CAPTURE_DIR;
let browser;
let script;

before(async () => {
  const bundle = await build({
    absWorkingDir: androidRoot,
    bundle: true,
    conditions: ["browser"],
    define: {
      __DEV__: "false",
      global: "globalThis",
      "process.env.EXPO_OS": '"web"',
      "process.env.NODE_ENV": '"production"',
    },
    entryPoints: ["test/fixtures/pullRequestPreview.tsx"],
    format: "iife",
    jsx: "automatic",
    loader: { ".html": "text", ".js": "jsx", ".png": "dataurl", ".ttf": "dataurl", ".xml": "text" },
    logLevel: "error",
    mainFields: ["browser", "module", "main"],
    platform: "browser",
    plugins: [
      {
        name: "web-preview-boundaries",
        setup(builder) {
          const webEntry = requireAndroid.resolve("react-native-web/dist/index.js");
          const nativeStubs = fileURLToPath(
            new URL("./fixtures/previewReactNative.mjs", import.meta.url),
          );
          builder.onResolve({ filter: /^react-native$/ }, () => ({ path: webEntry }));
          // Android-only dependencies import two additional APIs even when their views are hidden.
          builder.onLoad(
            { filter: /[/\\]react-native-web[/\\]dist[/\\]index\.js$/ },
            async ({ path }) => ({
              contents: `${await readFile(path, "utf8")}\nexport { PlatformColor, requireNativeComponent } from ${JSON.stringify(nativeStubs)};`,
              loader: "js",
            }),
          );
          // esbuild otherwise resolves these model imports to their capitalized .tsx siblings.
          builder.onResolve({ filter: /\/(?:mergeBox|pullRequestEmptyState)$/ }, (args) => ({
            path: resolve(args.resolveDir, `${args.path}.ts`),
          }));
          // Expo Font's server-rendering context is unused in a browser preview.
          builder.onResolve({ filter: /^node:async_hooks$/ }, () => ({
            namespace: "stub",
            path: "async_hooks",
          }));
          builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents:
              "export class AsyncLocalStorage { getStore() { return undefined; } run(_s, f) { return f(); } }",
            loader: "js",
          }));
          // Process-lifetime forge owners bind to the native session supervisor; the preview
          // substitutes the same owners over its fake companion.
          builder.onResolve({ filter: /\/data\/forgeRuntime$/ }, () => ({
            path: fileURLToPath(new URL("./fixtures/previewForgeRuntime.ts", import.meta.url)),
          }));
          // The shipped sheet is Android's Material sheet; the preview mirrors its geometry
          // instead of the web fallback's extra insets and uncapped height.
          builder.onResolve({ filter: /\/ui\/AppSheet$/ }, () => ({
            path: fileURLToPath(new URL("./fixtures/previewAppSheet.tsx", import.meta.url)),
          }));
          builder.onResolve({ filter: /^react-native-svg$/ }, () => ({
            path: requireAndroid.resolve("react-native-svg/lib/module/ReactNativeSVG.web.js"),
          }));
        },
      },
    ],
    resolveExtensions: [
      ".web.tsx",
      ".web.ts",
      ".web.jsx",
      ".web.js",
      ".tsx",
      ".ts",
      ".jsx",
      ".js",
      ".json",
    ],
    write: false,
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
});

async function open(scenario, width, height = 780) {
  const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { height, width } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // A web textarea defaults to two rows; Android sizes a multiline field to its content.
  await page.setContent(
    '<style>html,body{margin:0;background:#0F0F0F}textarea{field-sizing:content}</style><div id="app"></div>',
  );
  await page.evaluate((name) => {
    window.previewScenario = name;
    window.process = { env: { EXPO_OS: "web", NODE_ENV: "production" } };
    // about:blank is not a secure context, so the page lacks crypto.randomUUID.
    crypto.randomUUID ??= () =>
      "10000000-1000-4000-8000-100000000000".replaceAll(/[018]/g, (c) =>
        (
          Number(c) ^
          (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))
        ).toString(16),
      );
  }, scenario);
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(600);
  return { errors, page };
}

/** Sheets animate in from below; frames are taken at rest. */
async function settle(page) {
  await page.waitForTimeout(1200);
}

async function openGithubProvider(page) {
  await page.getByText("Connect a provider", { exact: true }).click();
  // React Native Web keeps the animated sheet layer above the row's hit target;
  // dispatching the event exercises the same handler without a web-only pointer hit test.
  await page.getByTestId("forge-provider-row-github").dispatchEvent("click");
  await page.getByTestId("forge-provider-card-github").waitFor();
}

async function capture(page, name) {
  if (captureDir !== undefined) {
    mkdirSync(captureDir, { recursive: true });
    await page.screenshot({ path: `${captureDir}/${name}.png` });
  }
}

/** Compact controls never wrap or leave the viewport (N-05/N-06). */
async function assertControlsFit(page, width) {
  const offenders = await page.evaluate((viewportWidth) => {
    const controls = [...document.querySelectorAll('[role="button"],[role="tab"]')];
    return controls
      .filter(
        (node) =>
          node.offsetParent !== null &&
          node.closest('[data-testid="pull-request-category-strip"]') === null,
      )
      .map((node) => ({
        label: node.getAttribute("aria-label") ?? "unlabelled",
        rect: node.getBoundingClientRect(),
        text: node.textContent ?? "",
      }))
      .filter(({ rect }) => rect.width > 0 && (rect.right > viewportWidth + 1 || rect.left < -1))
      .map(({ label, text }) => (text.length > 0 ? text : label));
  }, width);
  assert.deepEqual(
    offenders.filter((text) => text.length > 0),
    [],
  );
}

for (const width of [320, 360, 1024]) {
  for (const scenario of [
    "list",
    "onboarding",
    "onboarding-flow",
    "onboarding-failed",
    "pr",
    "pr-conversation",
  ]) {
    test(`${scenario} at ${width}dp renders without errors and keeps controls inside`, async () => {
      const { errors, page } = await open(scenario, width);
      try {
        assert.deepEqual(errors, []);
        await assertControlsFit(page, width);
        await capture(page, `${scenario}-${width}`);
      } finally {
        await page.close();
      }
    });
  }
}

test("the welcome action opens the server-declared provider tray", async () => {
  const { errors, page } = await open("onboarding", 360);
  try {
    await page.getByText("Connect a provider", { exact: true }).click();
    await page.getByTestId("forge-provider-row-github").waitFor();
    await page.getByTestId("forge-provider-row-arcanum").waitFor();
    await settle(page);
    assert.deepEqual(errors, []);
    await capture(page, "onboarding-provider-tray-360");
  } finally {
    await page.close();
  }
});

test("a stale head writes once and reports the error above the PR", async () => {
  const { errors, page } = await open("pr", 360);
  try {
    const menu = page.getByRole("button", { exact: true, name: "Pull request menu" });
    await menu.waitFor();
    assert.equal(await page.getByText("Update branch", { exact: true }).count(), 0);
    await menu.click();
    await page.getByRole("menuitem", { name: /Update branch/u }).click();
    await page.getByText("Update branch?", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.previewWrites), []);
    // The web confirmation sheet animates over the PR menu.
    await page.getByText("Update branch", { exact: true }).last().dispatchEvent("click");
    const notices = page.getByTestId("app-notice-stack");
    await notices.getByText("PR changed since this screen loaded", { exact: true }).waitFor();
    const writes = await page.evaluate(() => window.previewWrites);
    assert.equal(writes.length, 1);
    assert.match(writes[0], /"confirmation":"confirm".*"headRevision":"3fa9e12"/u);
    assert.deepEqual(errors, []);
    await capture(page, "pr-stale-360");
  } finally {
    await page.close();
  }
});

test("opening files, the guide and Submit writes nothing to the forge", async () => {
  const { page } = await open("pr", 360);
  try {
    await page.getByTestId("pull-request-tab-changes").click();
    await capture(page, "pr-changes-files-360");
    await page.getByTestId("changes-view-guide").click();
    await page.getByTestId("review-guide-strip").waitFor();
    await capture(page, "pr-changes-guide-360");
    await page.getByTestId("review-dock-submit").click();
    await page.getByTestId("submit-review-sheet").waitFor();
    await settle(page);
    await capture(page, "pr-submit-360");
    assert.deepEqual(await page.evaluate(() => window.previewWrites), []);
  } finally {
    await page.close();
  }
});

for (const width of [PHONE_WIDTH, UNFOLDED_WIDTH]) {
  test(`the inline conflict action fits the PR pane at ${width}px`, async () => {
    const { errors, page } = await open("conflict", width);
    try {
      const banner = page.getByTestId("pull-request-conflict-notice");
      const action = banner.getByRole("button", { name: "Resolve" });
      await action.waitFor();
      await banner.evaluate((element) => element.ownerDocument.fonts.ready);
      const label = banner.getByText("Conflicts with main", { exact: true });
      const [area, message, button] = await Promise.all([
        banner.boundingBox(),
        label.boundingBox(),
        action.boundingBox(),
      ]);
      assert.ok(area && message && button);
      assert.ok(area.x >= 0 && area.x + area.width <= width + 1);
      assert.ok(message.x + message.width <= button.x);
      assert.ok(button.x + button.width <= area.x + area.width);
      assert.deepEqual(errors, []);
      await capture(page, `conflict-${width}`);
    } finally {
      await page.close();
    }
  });
}

for (const scenario of ["offline", "companion-old", "onboarding-failed", "checks-unavailable"]) {
  test(`${scenario} renders its degraded state in place`, async () => {
    const { errors, page } = await open(scenario, 360);
    try {
      assert.deepEqual(errors, []);
      const expected = {
        "checks-unavailable": "No Arc CI token",
        "companion-old": "Update the companion",
        offline: "Offline · last updated",
        "onboarding-failed": "did not finish",
      }[scenario];
      if (scenario === "onboarding-failed") {
        await openGithubProvider(page);
        await page
          .getByTestId("forge-provider-card-github")
          .getByRole("button", { name: "Sign in with GitHub" })
          .dispatchEvent("click");
      }
      await page.getByText(expected, { exact: false }).first().waitFor();
      await capture(page, `${scenario}-360`);
    } finally {
      await page.close();
    }
  });
}

test("thread rows show the PR badge with its provider mark and +N", async () => {
  const { errors, page } = await open("thread-badge", 360, 320);
  try {
    await page.getByText("#91", { exact: true }).waitFor();
    await page.getByText("#4120 +1", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("thread-pull-request-badge").count(), 2);
    assert.deepEqual(errors, []);
    await capture(page, "thread-badge-360");
  } finally {
    await page.close();
  }
});

test("Accounts sheet shows connected, expired and error accounts", async () => {
  const { errors, page } = await open("accounts", 360);
  try {
    await page.getByText("ghe.example.com", { exact: false }).first().waitFor();
    await settle(page);
    assert.deepEqual(errors, []);
    await capture(page, "accounts-sheet-360");
  } finally {
    await page.close();
  }
});

test("the PR tab keeps a stable count-free label", async () => {
  for (const scenario of ["list", "onboarding", "companion-old"]) {
    const { page } = await open(scenario, 360);
    try {
      const label = await page
        .getByRole("tab", { name: /^Pull requests/ })
        .getAttribute("aria-label");
      assert.equal(label, "Pull requests", scenario);
    } finally {
      await page.close();
    }
  }
});

test("Accounts sheet at 1024dp", async () => {
  const { errors, page } = await open("accounts", 1024);
  try {
    await page.getByText("ghe.example.com", { exact: false }).first().waitFor();
    await settle(page);
    assert.deepEqual(errors, []);
    await capture(page, "accounts-sheet-1024");
  } finally {
    await page.close();
  }
});

for (const width of [360, 1024]) {
  test(`Paste a token opens its sheet at ${width}dp`, async () => {
    const { errors, page } = await open("onboarding", width);
    try {
      await openGithubProvider(page);
      await settle(page);
      await capture(page, `onboarding-provider-github-${width}`);
      await page
        .getByTestId("forge-provider-card-github")
        .getByRole("button", { name: "Paste a token" })
        .dispatchEvent("click");
      await page.getByTestId("forge-tray-token-panel").waitFor();
      await settle(page);
      assert.deepEqual(errors, []);
      await capture(page, `token-sheet-${width}`);
    } finally {
      await page.close();
    }
  });

  test(`the docked line composer at ${width}dp`, async () => {
    const { errors, page } = await open("pr", width);
    try {
      await page.getByTestId("pull-request-tab-changes").click();
      await page.getByTestId("changes-view-guide").click();
      await page
        .getByTestId("review-guide-stop-actions")
        .getByText("Comment", { exact: true })
        .click();
      const composer = page.getByTestId("review-line-composer");
      await composer.waitFor();
      await settle(page);
      assert.equal(await composer.getByText("Send to", { exact: true }).count(), 0);
      await capture(page, `line-composer-empty-${width}`);
      await composer.getByLabel("Comment").first().fill("Rename this call to match the module.");
      await settle(page);
      await composer.getByTestId("review-comment-send").waitFor();
      await capture(page, `line-composer-text-${width}`);
      await composer.getByLabel("Expand").click();
      await settle(page);
      await capture(page, `line-composer-expanded-${width}`);
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.previewWrites), []);
    } finally {
      await page.close();
    }
  });
}

test("a host login in progress keeps the card in its connecting state", async () => {
  const { errors, page } = await open("onboarding-connecting", 360);
  try {
    await openGithubProvider(page);
    await page
      .getByTestId("forge-provider-card-github")
      .getByRole("button", { name: "Sign in with GitHub" })
      .dispatchEvent("click");
    await page.waitForTimeout(300);
    const writes = await page.evaluate(() => window.previewWrites);
    assert.equal(
      writes.filter((write) => write.startsWith("companion/forge/auth/start")).length,
      1,
    );
    assert.deepEqual(errors, []);
    await capture(page, "onboarding-connecting-360");
  } finally {
    await page.close();
  }
});

test("publishing from Details keeps the description in place while the notice appears and expires", async () => {
  const { errors, page } = await open("submit-ok", TABLET_WIDTH);
  try {
    const description = page.getByTestId("pull-request-description");
    const top = () => description.evaluate((element) => element.getBoundingClientRect().top);
    await description.waitFor();
    const before = await top();
    await page.getByTestId("pull-request-verdict-main").click();
    await page.getByTestId("submit-review-confirm").click();
    const notice = page.getByTestId("app-notice-stack");
    await notice.getByText("Approved on github.com", { exact: true }).waitFor();
    assert.equal(await top(), before);
    await notice.waitFor({ state: "hidden" });
    assert.equal(await top(), before);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test("Submit publishes once and its notice keeps the diff in place", async () => {
  const { errors, page } = await open("submit-ok", 360);
  try {
    await page.getByTestId("pull-request-open-changes").click();
    const diff = page.getByTestId("pull-request-diff");
    await diff.waitFor();
    const diffTop = () => diff.evaluate((element) => element.getBoundingClientRect().top);
    const top = await diffTop();
    await page.getByTestId("review-dock-submit").click();
    await page.getByTestId("submit-review-sheet").waitFor();
    await settle(page);
    await page
      .getByTestId("submit-review-sheet")
      .getByText("Submit review · Approve", { exact: true })
      .click();
    const notice = page.getByTestId("app-notice-stack");
    await notice.getByText("Approved on github.com", { exact: true }).waitFor();
    await page.getByTestId("submit-review-sheet").waitFor({ state: "hidden" });
    assert.equal(await diffTop(), top);
    const writes = await page.evaluate(() => window.previewWrites);
    assert.equal(
      writes.filter((write) => write.startsWith("companion/pullRequest/review/submit")).length,
      1,
    );
    await notice.getByText("View on forge", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await capture(page, "submit-result-360");
    await notice.waitFor({ state: "hidden" });
    assert.equal(await diffTop(), top);
  } finally {
    await page.close();
  }
});

test("the PR chat action resolves the branch-linked canonical thread", async () => {
  const { errors, page } = await open("pr", 360);
  try {
    const action = page.getByTestId("pull-request-linked-chat");
    assert.equal(
      await action.getAttribute("aria-label"),
      "Open linked review chat: Forge auth state",
    );
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test("keyboard focus draws the N-04 ring on PR actions", async () => {
  const { page } = await open("pr", 360);
  try {
    await page.getByTestId("catalog-action-review").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.waitForTimeout(200);
    await capture(page, "focus-ring-360");
  } finally {
    await page.close();
  }
});
