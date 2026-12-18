import {
  Platform,
  requireNativeComponent,
  UIManager,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";

import type { markdownTableContent } from "./markdownTableContent";

/** A link tap is routed by the Markdown surface that owns this table. */
export type TableLinkEvent = NativeSyntheticEvent<{ url: string }>;

type Model = {
  appearance: {
    border: string;
    borderWidth: number;
    code: string;
    copied: string;
    font: string;
    fontSize: number;
    headerColor: string;
    headerFont: string;
    highlight: string;
    lineHeight: number;
    link: string;
    multiplier: number;
    muted: string;
    paddingX: number;
    paddingY: number;
    radius: number;
    ruleColor: string;
    simpleBreaks: boolean;
    stroke: number;
    textColor: string;
  };
  density: number;
  grid: ReturnType<typeof markdownTableContent>;
  width: number;
};

type TableProps = ViewProps & {
  model: Model;
  onTableLink: (event: TableLinkEvent) => void;
  query: string;
  reveal: string;
};

const hostName = "CodeWideMeasuredMarkdownTable";

/** Older Android binaries fall back to Markdown rows until Fabric can measure this host. */
export const MarkdownTableHost =
  Platform.OS === "android" && UIManager.hasViewManagerConfig(hostName)
    ? requireNativeComponent<TableProps>(hostName)
    : null;
