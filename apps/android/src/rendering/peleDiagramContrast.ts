import { processColor } from "react-native";
import type { XmlAST } from "react-native-svg";

import { colors } from "../theme";

const MIN_TEXT_CONTRAST = 4.5;
const LUMINANCE_OFFSET = 0.05;
const BYTE = 255;
const ALPHA_SHIFT = 24;
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
const PERCENT = 100;
const SRGB_BREAKPOINT = 0.04045;
const SRGB_EXPONENT = 2.4;
const SRGB_OFFSET = 0.055;
const SRGB_SLOPE = 12.92;
const BLUE_WEIGHT = 0.0722;
const GREEN_WEIGHT = 0.7152;
const RED_WEIGHT = 0.2126;

interface Rgb {
  readonly blue: number;
  readonly green: number;
  readonly red: number;
}

const BLACK: Rgb = { blue: 0, green: 0, red: 0 };

function composite(fill: string, opacity: number, backdrop: Rgb): Rgb {
  const argb = processColor(fill);
  if (typeof argb !== "number") {
    return backdrop;
  }
  const alpha = ((argb >>> ALPHA_SHIFT) / BYTE) * opacity;
  return {
    blue: ((argb & BYTE) / BYTE) * alpha + backdrop.blue * (1 - alpha),
    green: (((argb >>> GREEN_SHIFT) & BYTE) / BYTE) * alpha + backdrop.green * (1 - alpha),
    red: (((argb >>> RED_SHIFT) & BYTE) / BYTE) * alpha + backdrop.red * (1 - alpha),
  };
}

function linear(value: number): number {
  return value <= SRGB_BREAKPOINT
    ? value / SRGB_SLOPE
    : ((value + SRGB_OFFSET) / (1 + SRGB_OFFSET)) ** SRGB_EXPONENT;
}

function luminance(color: Rgb): number {
  return (
    RED_WEIGHT * linear(color.red) +
    GREEN_WEIGHT * linear(color.green) +
    BLUE_WEIGHT * linear(color.blue)
  );
}

function readable(a: number, b: number): boolean {
  return (
    (Math.max(a, b) + LUMINANCE_OFFSET) / (Math.min(a, b) + LUMINANCE_OFFSET) >= MIN_TEXT_CONTRAST
  );
}

const LIGHT_TEXT = luminance(composite(colors.text, 1, BLACK));
const DARK_TEXT = luminance(composite(colors.onPrimary, 1, BLACK));

function fallbackText(background: number): string {
  if (readable(LIGHT_TEXT, background)) {
    return colors.text;
  }
  if (readable(DARK_TEXT, background)) {
    return colors.onPrimary;
  }
  return readable(0, background) ? "#000000" : "#FFFFFF";
}

function opacity(value: unknown): number {
  if (typeof value === "string" && value.endsWith("%")) {
    return opacity(Number(value.slice(0, -1)) / PERCENT);
  }
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 1;
}

function paint(element: XmlAST, fill: string, backdrop: Rgb): Rgb {
  const { props } = element;
  const style = props["style"];
  const styles = typeof style === "object" ? style : undefined;
  const alpha =
    opacity(styles?.["fillOpacity"] ?? props["fillOpacity"]) *
    opacity(styles?.["opacity"] ?? props["opacity"]);
  return composite(fill, alpha, backdrop);
}

function adjustLabel(element: XmlAST, background: Rgb): void {
  const { props } = element;
  const fill = props["fill"];
  const label = paint(element, typeof fill === "string" ? fill : colors.text, background);
  const lightness = luminance(background);
  if (!readable(luminance(label), lightness)) {
    props["fill"] = fallbackText(lightness);
    props["fillOpacity"] = "1";
    props["opacity"] = "1";
  }
}

// react-native-svg gives presentation props priority over inline styles.
// Restore SVG precedence before deciding which text color is legible.
function applyStyledFill(element: XmlAST): boolean {
  const style = element.props["style"];
  if (typeof style !== "object" || style["fill"] === undefined) {
    return false;
  }
  element.props["fill"] = style["fill"];
  return true;
}

// Pele emits the node shape and its labels as siblings. Keep the backdrop local
// to that group so a neighboring node cannot change the label's contrast.
function adjustGroup(group: XmlAST, surface: Rgb): void {
  let background = surface;
  let customBackground = false;
  for (const element of group.children) {
    if (typeof element === "string") {
      continue;
    }
    const styled = applyStyledFill(element);
    const fill = element.props["fill"];
    if (element.tag === "text") {
      if (styled || customBackground) {
        adjustLabel(element, background);
      }
    } else if (typeof fill === "string" && !customBackground) {
      background = paint(element, fill, surface);
      customBackground = styled;
    }
  }
}

function visitGroups(element: XmlAST, surface: Rgb): void {
  const classes = element.props["class"];
  if (typeof classes === "string" && /^pele-(?:node|cluster|edge-label)(?: |$)/u.test(classes)) {
    adjustGroup(element, surface);
  }
  for (const child of element.children) {
    if (typeof child !== "string" && child.tag === "g") {
      visitGroups(child, surface);
    }
  }
}

/** Reconciles authored node and edge label colors while the native SVG tree is mutable. */
export function applyPeleLabelContrast(root: XmlAST, background: string): XmlAST {
  visitGroups(root, composite(background, 1, BLACK));
  return root;
}
