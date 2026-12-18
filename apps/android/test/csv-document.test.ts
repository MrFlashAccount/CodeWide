import { describe, expect, it } from "vitest";

import { csvColumnLabel, csvDialect, readCsvPage } from "../src/rendering/csvDocument";
import {
  documentPreviewSurface,
  remoteFileKind,
  resolvePreviewableDocumentLink,
} from "../src/rendering/document-preview";

describe("CSV document preview", () => {
  it("opens attachments and file links as tables and keeps exact source-line links in the code viewer", () => {
    expect(remoteFileKind("report.CSV", "/opaque")).toBe("csv");
    expect(remoteFileKind("report", "https://forge.test/export.csv?version=2")).toBe("csv");
    expect(documentPreviewSurface("csv")).toBe("fullscreen");
    expect(resolvePreviewableDocumentLink("data.csv", "/work")).toMatchObject({
      kind: "csv",
      path: "/work/data.csv",
    });
    expect(resolvePreviewableDocumentLink("data.csv:10:2", "/work")).toMatchObject({
      column: 2,
      kind: "text",
      line: 10,
    });
  });

  it.each([",", ";", "\t"])(
    "preserves values with the %j delimiter, including quoted line breaks and escaped quotes",
    (d) => {
      const source =
        "\uFEFFname" +
        d +
        "note" +
        d +
        "code\r\n" +
        '""' +
        d +
        '"North' +
        d +
        ' ""East""\r\nSouth"' +
        d +
        "00042\r\n=SUM(1)" +
        d +
        d +
        "\r\n";
      const page = readCsvPage(source, csvDialect(source), { offset: 0, truncated: false });
      expect(page.rows).toEqual([
        ["name", "note", "code"],
        ["", "North" + d + ' "East"\r\nSouth', "00042"],
        ["=SUM(1)", "", ""],
      ]);
      expect(page.nextOffset).toBeNull();
      expect(page.malformed).toBe(false);
    },
  );

  it("keeps ragged rows, interior blank records and a last row without a terminator", () => {
    const source = "a,b\n\n1\n2,3,4";
    expect(readCsvPage(source, csvDialect(source), { offset: 0, truncated: false })).toMatchObject({
      columnCount: 3,
      rows: [["a", "b"], [""], ["1"], ["2", "3", "4"]],
    });
    expect(readCsvPage("", csvDialect(""), { offset: 0, truncated: false }).rows).toEqual([]);
  });

  it("never presents a cut record as data, including when a byte limit lands on a quoted newline", () => {
    for (const tail of ['abc,"partial', 'abc,"partial\n', "abc,123"]) {
      const source = "name,value\nx,y\n" + tail;
      expect(readCsvPage(source, csvDialect(source), { offset: 0, truncated: true }).rows).toEqual([
        ["name", "value"],
        ["x", "y"],
      ]);
    }
    const complete = "a,b\n1,2\n";
    expect(
      readCsvPage(complete, csvDialect(complete), { offset: 0, truncated: true }).rows,
    ).toHaveLength(2);
    const malformed = 'a,b\n"unfinished';
    expect(
      readCsvPage(malformed, csvDialect(malformed), { offset: 0, truncated: false }).malformed,
    ).toBe(true);
  });

  it("replays all logical records across page boundaries without losing BOM offsets or multiline text", () => {
    const ids = Array.from({ length: 303 }, (_, i) => String(i));
    const source = "\uFEFF" + ids.map((id) => '"' + id + '\nline",x').join("\r\n") + "\r\n";
    const dialect = csvDialect(source);
    let offset: number | null = 0;
    const rows: (readonly string[])[] = [];
    while (offset !== null) {
      const page = readCsvPage(source, dialect, { offset, truncated: false });
      rows.push(...page.rows);
      if (page.nextOffset !== null) {
        expect(page.nextOffset).toBeGreaterThan(offset);
      }
      offset = page.nextOffset;
    }
    expect(rows).toEqual(ids.map((id) => [id + "\nline", "x"]));
    expect(csvColumnLabel(26)).toBe("AA");
  });
});
