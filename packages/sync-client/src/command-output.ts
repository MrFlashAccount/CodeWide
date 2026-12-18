import { parseContentReference, type ContentReference } from "@codewide/codex-protocol";

export type CommandOutputReference = ContentReference;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

export function commandOutputField(value: unknown, field: string): CommandOutputReference | null {
  const metadata = record(record(value)?.["codewideContent"]);
  return metadata?.["version"] === 1
    ? parseContentReference(record(metadata["fields"])?.[field])
    : null;
}

export function commandOutputReferences(value: unknown): CommandOutputReference[] {
  const base = commandOutputField(value, "/aggregatedOutput");
  const result = base === null ? [] : [base];
  const deltas = record(value)?.["codewideOutputDeltas"];
  if (Array.isArray(deltas)) {
    for (const delta of deltas) {
      const parsed = parseContentReference(delta);
      if (parsed !== null) {
        result.push(parsed);
      }
    }
  }
  return result;
}

/** The reducer owns mutation; completed item upserts replace this transient list. */
export function appendCommandOutputReference(item: unknown, params: unknown): boolean {
  const target = record(item);
  const delta = commandOutputField(params, "/delta");
  if (target === null || delta === null) {
    return false;
  }
  if (Array.isArray(target["codewideOutputDeltas"])) {
    target["codewideOutputDeltas"].push(delta);
  } else {
    target["codewideOutputDeltas"] = [delta];
  }
  return true;
}
