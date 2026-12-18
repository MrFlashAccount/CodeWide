// Pixel comparison of both complete viewports and independently aligned rows.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const blueChannel = 2;
const reportIndent = 2;
const rgbaStride = 4;
const rgbChannels = 3;
const channelTolerance = 24;
const percent = 100;
const decimals = 3;
const previewLength = 4;

function compareLine(totals, reference, candidate) {
  for (let i = 0; i < reference.length; i += rgbaStride) {
    const red = Math.abs(reference[i] - candidate[i]);
    const green = Math.abs(reference[i + 1] - candidate[i + 1]);
    const blue = Math.abs(reference[i + blueChannel] - candidate[i + blueChannel]);
    totals.pixels++;
    const difference = red + green + blue;
    if (difference === 0) {
      totals.exact++;
    }
    if (Math.max(red, green, blue) > channelTolerance) {
      totals.large++;
    }
    totals.absolute += difference;
  }
}

function scanLine(image, y, bounds) {
  const offset = y * image.width;
  return image.data.subarray(
    (offset + bounds.left) * rgbaStride,
    (offset + bounds.right) * rgbaStride,
  );
}

function compare(images, ranges, bounds) {
  const totals = { absolute: 0, exact: 0, large: 0, pixels: 0 };
  for (const [a, b, height] of ranges) {
    for (let y = 0; y < height; y++) {
      compareLine(
        totals,
        scanLine(images.rn, a + y, bounds),
        scanLine(images.native, b + y, bounds),
      );
    }
  }
  return {
    exact_pct: +((percent * totals.exact) / totals.pixels).toFixed(decimals),
    large_diff_pct: +((percent * totals.large) / totals.pixels).toFixed(decimals),
    mean_rgb_error: +(totals.absolute / (rgbChannels * totals.pixels)).toFixed(decimals),
    pixels: totals.pixels,
  };
}

function states(records) {
  return [
    ...records.map((r, i) => ({ name: "anchor" + i, probe: r.before })),
    ...records.map((r, i) => ({ name: "step" + (i + 1), probe: r.after })),
  ];
}

function overlap(reference, candidate) {
  const [, top, , bottom] = reference.viewport;
  const ranges = [];
  for (const [id, [ya, ha]] of Object.entries(reference.rows)) {
    if (!candidate.rows[id]) {
      continue;
    }
    const [yb, hb] = candidate.rows[id];
    const y0 = Math.max(0, -ya, -yb);
    const end = Math.min(ha, hb, bottom - top - ya, bottom - top - yb);
    if (end > y0) {
      ranges.push([top + ya + y0, top + yb + y0, end - y0]);
    }
  }
  return ranges;
}

function readStates(dir) {
  const samples = JSON.parse(fs.readFileSync(path.join(dir, "samples.json"), "utf8"));
  if (!Array.isArray(samples)) {
    throw new TypeError("Expected an array of captured scroll samples");
  }
  return states(samples.filter((sample) => sample.iteration === 0));
}

async function main() {
  const root = path.resolve(import.meta.dirname, "../../../..");
  const resolveModule = createRequire(import.meta.url).resolve;
  const pngPath = resolveModule("pngjs", {
    paths: [path.join(root, "node_modules/.pnpm/node_modules")],
  });
  const {
    default: { PNG },
  } = await import(pathToFileURL(pngPath).href);
  const [, , out] = process.argv;
  const result = [];
  for (const dir of fs.readdirSync(out).filter((d) => /^\d+-rn$/.test(d))) {
    const pair = dir.split("-")[0];
    const arms = ["rn", "native"].map((arm) => path.join(out, pair + "-" + arm));
    const [rnStates, nativeStates] = arms.map(readStates);
    for (const [i, { name, probe }] of rnStates.entries()) {
      const file = name + ".png";
      const [rn, native] = arms.map((arm) => PNG.sync.read(fs.readFileSync(path.join(arm, file))));
      const [left, top, right, bottom] = probe.viewport;
      const bounds = { left, right };
      const images = { native, rn };
      result.push({
        aligned: compare(images, overlap(probe, nativeStates[i].probe), bounds),
        checkpoint: name,
        pair,
        raw: compare(images, [[top, top, bottom - top]], bounds),
      });
    }
  }
  fs.writeFileSync(path.join(out, "pixels.json"), JSON.stringify(result, null, reportIndent));
  process.stdout.write(JSON.stringify(result.slice(0, previewLength)) + "\n");
}

await main();
