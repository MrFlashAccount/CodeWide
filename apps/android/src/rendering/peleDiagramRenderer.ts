import { PeleError, render } from "pele";

import { colors } from "../theme";

const MAX_PELE_OUTPUT_CHARS = 4_000_000;
const MAX_PELE_EDGES = 5000;

// Pele aliases the neutral roles on the SVG root, but references chart colors directly.
// Solid series and critical bars also carry labels in the background color (--_bg).
const PELE_THEME: Readonly<Record<string, string>> = {
  "--_a": colors.surfaceRaised,
  "--_b": colors.textDim,
  "--_bg": colors.surfaceRaised,
  "--_c": colors.textMuted,
  "--_fg": colors.text,
  "--_fm": "monospace",
  "--_hw": "bold",
  "--_l": colors.textMuted,
  "--_m": colors.textMuted,
  "--_r": "8px",
  "--_s": colors.surfaceContainerHigh,
  "--_tw": "bold",
  "--_w": "bold",
  "--pele-critical": "#E08C85",
  "--pele-fg-on-light": colors.onPrimary,
  "--pele-series-1": "#88ADD4",
  "--pele-series-2": "#DBA178",
  "--pele-series-3": "#96BE92",
  "--pele-series-4": "#D68B9D",
  "--pele-series-5": "#70BCB8",
  "--pele-series-6": "#D3BD78",
  "--pele-series-7": "#B29DD8",
  "--pele-series-8": "#B69A86",
};

const FORBIDDEN_SVG_FRAGMENTS = [
  "<foreignObject",
  "<image",
  "<script",
  "<style",
  " onerror=",
  " onload=",
] as const;

export type PeleDiagramRenderResult =
  | {
      readonly height: number;
      readonly status: "ready";
      readonly svg: string;
      readonly width: number;
    }
  | {
      readonly message: string;
      readonly status: "error";
    };

function resolvePeleStyle(attribute: string): string {
  "worklet";
  const resolved = attribute.replaceAll(
    /var\((--[\w-]+)(?:,([^)]+))?\)/g,
    (match: string, name: string, fallback: string | undefined) =>
      PELE_THEME[name] ?? fallback ?? match,
  );
  if (resolved.includes("var(")) {
    throw new Error("Pele SVG contains unresolved CSS variables");
  }
  return resolved;
}

function makeReactNativeSvg(source: string): string {
  "worklet";
  const rootEnd = source.indexOf(">");
  if (rootEnd < 0 || !source.startsWith("<svg")) {
    throw new Error("Pele returned malformed SVG");
  }
  const root = source.slice(0, rootEnd);
  const portableRoot = root
    .replace(/\sstyle="[^"]*"/, "")
    .concat(' font-family="sans-serif" font-size="16"');
  // Labels and data IDs may contain literal CSS examples.
  const svg = portableRoot
    .concat(source.slice(rootEnd))
    .replaceAll(
      /\s(?:fill|stroke|font-family|font-weight|rx|ry|style)="[^"]*var\([^"]*"/g,
      resolvePeleStyle,
    );
  const lower = svg.toLowerCase();
  if (/javascript:/i.test(svg)) {
    throw new Error("Pele SVG contains an executable URL");
  }
  for (const fragment of FORBIDDEN_SVG_FRAGMENTS) {
    if (lower.includes(fragment.toLowerCase())) {
      throw new Error("Pele SVG contains unsupported active content");
    }
  }
  return svg;
}

function peleErrorMessage(cause: unknown): string {
  "worklet";
  if (cause instanceof PeleError) {
    const location = cause.line > 0 ? ` at line ${String(cause.line)}` : "";
    if (cause.code === "unsupported-diagram") {
      return "This Mermaid diagram type is not supported by Pele";
    }
    if (cause.code === "limit") {
      return "Diagram exceeds the renderer safety limit";
    }
    return `Could not parse Mermaid diagram${location}`;
  }
  return "Could not render Mermaid diagram";
}

/** Pure renderer contract shared by the worker runtime and Node fixture tests. */
export function renderPeleDiagramSvg(source: string, sourceLimit: number): PeleDiagramRenderResult {
  "worklet";
  if (source.length > sourceLimit) {
    return { message: "Diagram is too large to render safely", status: "error" };
  }
  try {
    const rendered = render(source, {
      fontFamily: "sans-serif",
      fontFamilyMono: "monospace",
      images: false,
      limit: sourceLimit,
      links: false,
      maxEdges: MAX_PELE_EDGES,
      outputLimit: MAX_PELE_OUTPUT_CHARS,
      responsive: false,
    });
    const svg = makeReactNativeSvg(rendered.svg);
    if (
      !Number.isFinite(rendered.width) ||
      !Number.isFinite(rendered.height) ||
      rendered.width <= 0 ||
      rendered.height <= 0
    ) {
      return { message: "Diagram renderer returned invalid geometry", status: "error" };
    }
    return { height: rendered.height, status: "ready", svg, width: rendered.width };
  } catch (error) {
    return { message: peleErrorMessage(error), status: "error" };
  }
}
