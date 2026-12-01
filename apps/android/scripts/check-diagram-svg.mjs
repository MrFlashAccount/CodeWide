// Explicit renderer contract probe. This does not launch the app, ADB or Appium.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const fixtures = [
  { arrows: true, labels: ["Привет", "World"], source: "flowchart LR\n A[Привет] --> B[World]" },
  {
    arrows: true,
    labels: ["Alice", "Bob", "Hello"],
    source: "sequenceDiagram\n Alice->>Bob: Hello",
  },
  { arrows: true, labels: ["Animal", "Duck"], source: "classDiagram\n Animal <|-- Duck" },
  { arrows: true, labels: ["Active"], source: "stateDiagram-v2\n [*] --> Active" },
  { arrows: false, labels: ["A", "B"], source: 'pie\n "A": 30\n "B": 70' },
  { arrows: false, labels: ["Root", "One", "Two"], source: "mindmap\n root((Root))\n  One\n  Two" },
];
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { height: 1024, width: 1024 } });
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => {
      throw new Error("Detached compilation must not wait for animation frames");
    };
    window.previewMessages = [];
    window.CodeWideDiagramPreview = {
      postMessage(serialized) {
        window.previewMessages.push(JSON.parse(serialized));
      },
    };
  });
  await page.goto(
    new URL("../android/app/src/main/assets/mermaid-renderer.html", import.meta.url).href,
  );
  for (const [id, fixture] of fixtures.entries()) {
    const preview = await page.evaluate(
      async ({ id, source }) => {
        await window.renderMermaid(source, id, "preview");
        return window.previewMessages.find((message) => message.requestId === id);
      },
      { id, source: fixture.source },
    );
    assert.equal(preview.type, "preview", preview.message);
    assert(preview.width > 0 && preview.height > 0);
    const properties = await page.evaluate((xml) => {
      const svg = new DOMParser().parseFromString(xml, "image/svg+xml").documentElement;
      return {
        text: svg.textContent,
        embeddedHtml: svg.querySelectorAll("style, script, foreignObject").length,
        invalidReferences: [...svg.querySelectorAll("*")]
          .flatMap((node) => [...node.attributes])
          .filter((attr) => attr.value.includes("url(") && !/^url\(#[^)]+\)$/.test(attr.value))
          .length,
        markers: svg.querySelectorAll("marker").length,
        paintedPaths: svg.querySelectorAll("[stroke],[fill]").length,
      };
    }, preview.svg);
    for (const label of fixture.labels) {
      assert(properties.text.includes(label), `Missing label ${label}`);
    }
    assert.equal(properties.embeddedHtml, 0);
    assert.equal(properties.invalidReferences, 0);
    assert(properties.paintedPaths > 0);
    if (fixture.arrows) {
      assert(properties.markers > 0);
    }
  }
  console.log(
    `PASS: ${fixtures.length} SVG diagram families; labels, paint and local arrow references preserved.`,
  );
} finally {
  await browser.close();
}
