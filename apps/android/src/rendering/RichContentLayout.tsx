import { createContext, type ReactElement, type ReactNode, useContext } from "react";

const RichContentWidthContext = createContext<number | null>(null);

/**
 * Supplies the concrete width owned by the surrounding pane. React Native
 * cannot resolve a percentage-width block through an intrinsic-width chat
 * bubble, so wide renderers must consume the pane measurement directly.
 */
export function RichContentWidthProvider({
  children,
  width,
}: {
  children: ReactNode;
  width: number | null;
}) {
  return (
    <RichContentWidthContext.Provider value={width}>{children}</RichContentWidthContext.Provider>
  );
}

export function useRichContentWidth(): number | null {
  return useContext(RichContentWidthContext);
}

type InsetProps = { children: ReactNode; inset: number };

/** Applies the space taken by an enclosing Markdown gutter. */
export function InsetRichContentWidth(props: InsetProps): ReactElement {
  const { children, inset } = props;
  const availableWidth = useRichContentWidth();
  const nestedWidth = availableWidth === null ? null : Math.max(1, availableWidth - inset);
  return <RichContentWidthProvider width={nestedWidth}>{children}</RichContentWidthProvider>;
}
