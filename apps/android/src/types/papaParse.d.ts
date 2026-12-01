// The viewer parses strings synchronously. The upstream declarations also import
// Node's stream types, which introduce Buffer into the entire Android type graph.
declare module "papaparse" {
  export type ParseError = { readonly code: string };

  type Meta = {
    readonly cursor: number;
    readonly delimiter: string;
    readonly linebreak: string;
  };

  type Row = {
    readonly data: readonly string[];
    readonly errors: readonly ParseError[];
    readonly meta: Meta;
  };

  type Options = {
    readonly delimiter?: string;
    readonly delimitersToGuess?: readonly string[];
    readonly fastMode?: boolean;
    readonly newline?: "\n" | "\r" | "\r\n";
    readonly preview?: number;
    readonly skipEmptyLines?: boolean;
    readonly step?: (row: Row, parser: { readonly abort: () => void }) => void;
  };

  const Papa: { readonly parse: (input: string, options: Options) => { readonly meta: Meta } };
  export default Papa;
}
