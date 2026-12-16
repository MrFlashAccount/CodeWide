/** Immutable private content shared by message fields and command output deltas. */
export interface ContentReference {
  readonly byteLength: number;
  readonly contentType: string;
  readonly encoding: "utf8";
  readonly id: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isByteLength(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Accept the Companion wire encoding and the normalized spelling in persisted client state. */
export function parseContentReference(value: unknown): ContentReference | null {
  if (
    !isRecord(value) ||
    typeof value["id"] !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value["id"]) ||
    !isByteLength(value["byteLength"]) ||
    typeof value["contentType"] !== "string" ||
    typeof value["encoding"] !== "string" ||
    !/^utf-?8$/u.test(value["encoding"])
  ) {
    return null;
  }
  return {
    byteLength: value["byteLength"],
    contentType: value["contentType"],
    encoding: "utf8",
    id: value["id"],
  };
}
