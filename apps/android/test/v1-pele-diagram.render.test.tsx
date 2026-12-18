import { render as renderComponent } from "@testing-library/react-native";
import Svg, { G, Path, Rect, SvgXml, Text } from "react-native-svg";

import { MAX_INLINE_DIAGRAM_SOURCE_CHARS } from "../src/rendering/inlineMediaGeometry";
import { renderPeleDiagramSvg } from "../src/rendering/peleDiagramRenderer";
import { parsePeleDiagramSvg } from "../src/rendering/peleDiagramSvg";
import { colors } from "../src/theme";

const fixtures = [
  {
    arrows: true,
    labels: ["Привет", "World"],
    name: "flowchart",
    source: "flowchart LR\n A[Привет] --> B[World]",
  },
  {
    arrows: true,
    labels: ["Alice", "Bob", "Hello"],
    name: "sequence",
    source: "sequenceDiagram\n Alice->>Bob: Hello",
  },
  {
    arrows: true,
    labels: ["Animal", "Duck"],
    name: "class",
    source: "classDiagram\n Animal <|-- Duck",
  },
  {
    arrows: true,
    labels: ["Active"],
    name: "state",
    source: "stateDiagram-v2\n [*] --> Active",
  },
  {
    arrows: false,
    labels: ["Pets", "A", "B"],
    name: "pie",
    source: 'pie\n title Pets\n "A" : 30\n "B" : 70',
  },
  {
    arrows: false,
    labels: ["Root", "One", "Two"],
    name: "mindmap",
    source: "mindmap\n root((Root))\n  One\n  Two",
  },
  {
    arrows: true,
    labels: ["CUSTOMER", "ORDER", "places"],
    name: "entity relationship",
    source: "erDiagram\n CUSTOMER ||--o{ ORDER : places",
  },
  {
    arrows: false,
    labels: ["Roadmap", "Phase", "Task"],
    name: "gantt",
    source: "gantt\n title Roadmap\n dateFormat YYYY-MM-DD\n section Phase\n Task: 2026-01-01, 7d",
  },
  {
    arrows: false,
    labels: ["Alpha", "Beta", "develop"],
    name: "git graph",
    source: 'gitGraph\n commit id: "Alpha"\n branch develop\n checkout develop\n commit id: "Beta"',
  },
  {
    arrows: false,
    labels: ["Working day", "Morning", "Make tea"],
    name: "journey",
    source: "journey\n title Working day\n section Morning\n Make tea: 5: Me",
  },
  {
    arrows: false,
    labels: ["History", "Started", "Shipped"],
    name: "timeline",
    source: "timeline\n title History\n 2024 : Started\n 2025 : Shipped",
  },
  {
    arrows: false,
    labels: ["Winners", "A"],
    name: "quadrant chart",
    source:
      "quadrantChart\n x-axis Low --> High\n y-axis Low --> High\n quadrant-1 Winners\n A: [0.3, 0.6]",
  },
  {
    arrows: false,
    labels: ["Sales", "Revenue", "jan"],
    name: "xy chart",
    source:
      'xychart-beta\n title "Sales"\n x-axis [jan, feb, mar]\n y-axis "Revenue" 0 --> 100\n bar [50, 60, 80]',
  },
  {
    arrows: false,
    labels: ["Test requirement", "High", "Test"],
    name: "requirement",
    source:
      'requirementDiagram\n requirement test_req {\n id: 1\n text: "Test requirement"\n risk: high\n verifymethod: test\n }',
  },
  {
    arrows: true,
    labels: ["System Context", "User", "System", "Uses"],
    name: "C4 context",
    source:
      'C4Context\n title System Context\n Person(user, "User")\n System(system, "System")\n Rel(user, system, "Uses")',
  },
  {
    arrows: true,
    labels: ["Start", "Process", "End"],
    name: "block",
    source: 'block-beta\n columns 3\n A["Start"] --> B["Process"] --> C["End"]',
  },
  {
    arrows: false,
    labels: ["Source Port", "Destination Port"],
    name: "packet",
    source: 'packet-beta\n 0-15: "Source Port"\n 16-31: "Destination Port"',
  },
  {
    arrows: false,
    labels: ["A", "B", "C"],
    name: "sankey",
    source: "sankey-beta\n A,B,10\n B,C,10",
  },
  {
    arrows: false,
    labels: ["API", "Database"],
    name: "architecture",
    source: "architecture-beta\n group api(cloud)[API]\n service db(database)[Database] in api",
  },
  {
    arrows: false,
    labels: ["Todo", "Task 1", "Done", "Task 2"],
    name: "kanban",
    source: "kanban\n todo[Todo]\n  task1[Task 1]\n done[Done]\n  task2[Task 2]",
  },
  {
    arrows: false,
    labels: ["Section", "A", "B"],
    name: "treemap",
    source: 'treemap-beta\n "Section"\n  "A": 10\n  "B": 20',
  },
  {
    arrows: false,
    labels: ["Speed", "Quality", "Cost", "X"],
    name: "radar",
    source: 'radar-beta\n axis a["Speed"], b["Quality"], c["Cost"]\n curve x["X"]{1,2,3}',
  },
] as const;

describe("Pele native diagram contract", () => {
  it.each(fixtures)(
    "renders $name as portable react-native-svg content",
    ({ arrows, labels, source }) => {
      const result = renderDiagram(source);
      expect(result.status).toBe("ready");
      if (result.status !== "ready") {
        return;
      }
      expect(result.width).toBeGreaterThan(0);
      expect(result.height).toBeGreaterThan(0);
      expect(result.svg).not.toContain("var(");
      expect(result.svg).not.toMatch(/<(?:foreignObject|image|script|style)\b/iu);
      expect(result.svg).not.toMatch(/\b(?:NaN|Infinity)\b/u);
      expect(result.svg).not.toMatch(/\bhref=/iu);
      expect(result.svg).toMatch(/<(?:circle|ellipse|line|path|polygon|rect)\b/iu);
      expect(result.svg).toMatch(/\b(?:fill|stroke)="(?!none\b)[^"]+"/iu);
      if (arrows) {
        expect(result.svg).toContain('class="pele-marker"');
      }
      expect(parsePeleDiagramSvg(result.svg).children.length).toBeGreaterThan(0);
      for (const label of labels) {
        expect(result.svg).toContain(label);
      }

      const tree = renderComponent(<SvgXml height="100%" width="100%" xml={result.svg} />).toJSON();
      const nativeTree = JSON.stringify(tree);
      for (const label of labels) {
        expect(nativeTree).toContain(label);
      }
    },
  );

  it("keeps all eight series distinct and legible with their labels on both diagram surfaces", () => {
    const slices = Array.from("ABCDEFGH", (name) => ` "${name}" : 1`);
    const chart = renderNativeDiagram(["pie", ...slices].join("\n"));
    const fills = chart.UNSAFE_getAllByType(Path).map((slice) => slice.props.fill);
    const labels = chart.UNSAFE_getAllByType(G).find(
      (group) => group.props.className === "pele-slice-labels",
    );
    expect(new Set(fills).size).toBe(8);
    expect(chart.UNSAFE_getAllByType(Rect).map((swatch) => swatch.props.fill)).toEqual(fills);
    for (const fill of fills) {
      expect(contrast(fill, labels?.props.fill)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fill, colors.surfaceRaised)).toBeGreaterThanOrEqual(3);
      expect(contrast(fill, colors.background)).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the critical task label legible on a solid Gantt bar", () => {
    const chart = renderNativeDiagram("gantt\n dateFormat YYYY-MM-DD\n Deploy: crit, 2026-01-02, 6d");
    const bar = chart.UNSAFE_getAllByType(Rect).find((rect) => rect.props.stroke);
    const label = chart.UNSAFE_getAllByType(Text).find(
      (text) => text.props.className === "pele-label",
    );
    expect(contrast(bar?.props.fill, label?.props.fill)).toBeGreaterThanOrEqual(4.5);
  });

  it("preserves explicit Mermaid colors and literal CSS in labels", () => {
    const label = "var(--pele-series-1,#4c78a8)";
    const chart = renderNativeDiagram(
      `flowchart LR\n A["${label}"] --> B[End]\n style B fill:#f58518,stroke:#4c78a8`,
    );
    expect(chart.UNSAFE_getAllByType(Text).flatMap((text) => text.props.children)).toContain(label);
    expect(chart.UNSAFE_getAllByType(Rect).map((rect) => rect.props.style)).toContainEqual(
      expect.objectContaining({ fill: "#f58518", stroke: "#4c78a8" }),
    );
  });

  it.each([colors.background, colors.surfaceRaised])(
    "keeps dark labels readable on transparent shapes and edges over %s",
    (surface) => {
      const chart = renderNativeDiagram(
        `flowchart LR
          A[Request] --> |Read| B[Cache] --> C[Result]
          classDef clear fill:transparent,color:blue
          class A clear
          style B fill:none,color:#000
          style C fill:#ffffff1a,color:#000
          linkStyle 0 color:#0000aa`,
        surface,
      );
      const labels = chart.UNSAFE_getAllByType(Text);
      expect(labels).toHaveLength(4);
      for (const label of labels) {
        expect(contrast(label.props.fill, surface)).toBeGreaterThanOrEqual(4.5);
      }
      const fills = chart.UNSAFE_getAllByType(Rect).map((shape) => shape.props.fill);
      expect(fills).toEqual(expect.arrayContaining(["transparent", "none", "#ffffff1a"]));
    },
  );

  it("uses each node's painted background and preserves legible authored colors", () => {
    const chart = renderNativeDiagram(`flowchart LR
      A[Light] --> B[Transparent] --> C[Dark]
      style A fill:#dbeafe,color:#1e40af
      style B fill:#fff,fill-opacity:0,color:black
      style C fill:#111,color:#66ccff`);
    const labels = chart.UNSAFE_getAllByType(Text);
    const shapes = chart.UNSAFE_getAllByType(Rect);
    expect(shapes.map((shape) => shape.props.fill)).toEqual(["#dbeafe", "#fff", "#111"]);
    expect(labels.map((label) => label.props.fill)).toEqual(["#1e40af", colors.text, "#66ccff"]);
  });

  it("only replaces a borderline label on the lighter preview surface", () => {
    const source = "flowchart LR\n A[Text]\n style A fill:transparent,color:#808080";
    const fullscreen = renderNativeDiagram(source, colors.background);
    expect(fullscreen.UNSAFE_getByType(Text).props.fill).toBe("#808080");
    const preview = renderNativeDiagram(source, colors.surfaceRaised);
    expect(contrast(preview.UNSAFE_getByType(Text).props.fill, colors.surfaceRaised))
      .toBeGreaterThanOrEqual(4.5);
  });

  it("returns a source-safe parse error and remains usable", () => {
    const invalid = renderDiagram("sequenceDiagram\nthis is not valid");
    expect(invalid).toEqual({
      message: "Could not parse Mermaid diagram at line 2",
      status: "error",
    });
    expect(JSON.stringify(invalid)).not.toContain("this is not valid");

    const next = renderDiagram("flowchart LR\n A --> B");
    expect(next.status).toBe("ready");
  });

  it("enforces the existing diagram source boundary before parsing", () => {
    const result = renderDiagram("x".repeat(MAX_INLINE_DIAGRAM_SOURCE_CHARS + 1));
    expect(result).toEqual({ message: "Diagram is too large to render safely", status: "error" });
  });
});

function renderDiagram(source: string) {
  return renderPeleDiagramSvg(source, MAX_INLINE_DIAGRAM_SOURCE_CHARS);
}

function renderNativeDiagram(source: string, background: string = colors.background) {
  const result = renderDiagram(source);
  if (result.status !== "ready") {
    throw new Error(result.message);
  }
  return renderComponent(<Svg {...parsePeleDiagramSvg(result.svg, background)} />);
}

function contrast(first: unknown, second: unknown) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function luminance(color: unknown) {
  if (typeof color !== "string" || !/^#[\da-f]{6}$/iu.test(color)) {
    throw new Error("Expected an opaque RGB fill");
  }
  const channel = (offset: number) => {
    const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
