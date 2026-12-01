import type { NormalizedItem } from "@codewide/domain";

export type RenderTone = "neutral" | "info" | "success" | "warning" | "danger";

export type RenderBlock = {
  body: string | null;
  collapsible: boolean;
  content: RenderContentProjection | null;
  durationMs: number | null;
  key: string;
  kind: string;
  raw: Record<string, unknown>;
  status: string | null;
  title: string;
  tone: RenderTone;
};

export type RenderContentReference = {
  byteLength: number;
  contentType: string;
  encoding: "utf8";
  id: string;
};

export type RenderContentProjection = {
  fields: Record<string, RenderContentReference>;
  whole: RenderContentReference | null;
};

type Payload = Record<string, unknown>;
type Renderer = (
  item: NormalizedItem,
  payload: Payload,
) => Omit<RenderBlock, "key" | "kind" | "raw" | "content">;

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const number = (value: unknown): number | null => (typeof value === "number" ? value : null);
const statusTone = (status: string | null): RenderTone => {
  if (status === null) {
    return "neutral";
  }
  if (["completed", "success"].includes(status)) {
    return "success";
  }
  if (["failed", "declined", "error"].includes(status)) {
    return "danger";
  }
  if (["inProgress", "running"].includes(status)) {
    return "info";
  }
  return "neutral";
};
const compactJson = (value: unknown): string => {
  const serialized = boundedJson(value, 8192);
  return serialized.length > 8192 ? `${serialized.slice(0, 8192)}\n…` : serialized;
};
const markdownFragments = (value: unknown): string | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const fragments = value.flatMap((entry) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      return [];
    }
    const fragment = entry as Record<string, unknown>;
    return typeof fragment["text"] === "string" ? [fragment["text"]] : [];
  });
  return fragments.length === 0 ? null : fragments.join("\n\n");
};
const reasoningBody = (payload: Payload): string | null => {
  for (const value of [payload["summary"], payload["content"]]) {
    if (!Array.isArray(value)) {
      continue;
    }
    const parts = value.filter(
      (part): part is string => typeof part === "string" && part.trim() !== "",
    );
    if (parts.length > 0) {
      return parts.join("\n");
    }
  }
  return null;
};

export const renderRegistry = {
  agentMessage: ((_item, payload) => ({
    body: text(payload["text"]),
    collapsible: false,
    durationMs: null,
    status: text(payload["phase"]),
    title: "Agent",
    tone: "neutral",
  })) satisfies Renderer,
  collabAgentToolCall: ((_item, payload) => {
    const status = text(payload["status"]);
    return {
      body: text(payload["prompt"]) ?? compactJson(payload["agentsStates"] ?? {}),
      collapsible: true,
      durationMs: null,
      status,
      title: `Agent · ${text(payload["tool"]) ?? "collaboration"}`,
      tone: statusTone(status),
    };
  }) satisfies Renderer,
  commandExecution: ((_item, payload) => {
    const status = text(payload["status"]);
    return {
      body: text(payload["aggregatedOutput"]),
      collapsible: true,
      durationMs: number(payload["durationMs"]),
      status,
      title: text(payload["command"]) ?? "Command",
      tone: statusTone(status),
    };
  }) satisfies Renderer,
  contextCompaction: ((_item, payload) => {
    const running = payload["codewideLifecyclePhase"] === "started";
    return {
      body: null,
      collapsible: false,
      durationMs: null,
      status: running ? "inProgress" : "completed",
      title: running ? "Compacting context" : "Context compacted",
      tone: running ? "info" : "neutral",
    };
  }) satisfies Renderer,
  dynamicToolCall: ((_item, payload) => {
    const status = text(payload["status"]);
    return {
      body: compactJson(payload["contentItems"] ?? payload["arguments"] ?? null),
      collapsible: true,
      durationMs: number(payload["durationMs"]),
      status,
      title: dynamicToolTitle(payload),
      tone: statusTone(status),
    };
  }) satisfies Renderer,
  enteredReviewMode: ((_item, payload) => ({
    title: "Entered review mode",
    body: text(payload["review"]),
    status: null,
    durationMs: null,
    tone: "info",
    collapsible: true,
  })) satisfies Renderer,
  exitedReviewMode: ((_item, payload) => ({
    body: text(payload["review"]),
    collapsible: true,
    durationMs: null,
    status: null,
    title: "Exited review mode",
    tone: "neutral",
  })) satisfies Renderer,
  fileChange: ((_item, payload) => {
    const status = text(payload["status"]);
    return {
      title: "File changes",
      body: compactJson(payload["changes"] ?? []),
      status,
      durationMs: null,
      tone: statusTone(status),
      collapsible: true,
    };
  }) satisfies Renderer,
  hookPrompt: ((_item, payload) => ({
    title: "Hook prompt",
    body: markdownFragments(payload["fragments"]),
    status: null,
    durationMs: null,
    tone: "warning",
    collapsible: true,
  })) satisfies Renderer,
  imageGeneration: ((_item, payload) => ({
    title: "Generated image",
    body: text(payload["revisedPrompt"]) ?? compactJson(payload),
    status: text(payload["status"]),
    durationMs: null,
    tone: "success",
    collapsible: false,
  })) satisfies Renderer,
  imageView: ((_item, payload) => ({
    body: text(payload["path"]),
    collapsible: false,
    durationMs: null,
    status: null,
    title: "Image",
    tone: "neutral",
  })) satisfies Renderer,
  mcpToolCall: ((_item, payload) => {
    const status = text(payload["status"]);
    return {
      body: compactJson(payload["result"] ?? payload["arguments"] ?? null),
      collapsible: true,
      durationMs: number(payload["durationMs"]),
      status,
      title: `${text(payload["server"]) ?? "MCP"} · ${text(payload["tool"]) ?? "tool"}`,
      tone: statusTone(status),
    };
  }) satisfies Renderer,
  plan: ((_item, payload) => ({
    body: text(payload["text"]),
    collapsible: true,
    durationMs: null,
    status: null,
    title: "Plan",
    tone: "info",
  })) satisfies Renderer,
  reasoning: ((_item, payload) => ({
    body: reasoningBody(payload),
    collapsible: true,
    durationMs: null,
    status: null,
    title: "Reasoning",
    tone: "neutral",
  })) satisfies Renderer,
  sleep: ((_item, payload) => ({
    body: compactJson(payload),
    collapsible: true,
    durationMs: number(payload["durationMs"]),
    status: null,
    title: "Wait",
    tone: "neutral",
  })) satisfies Renderer,
  subAgentActivity: ((_item, payload) => ({
    body: text(payload["agentPath"]),
    collapsible: true,
    durationMs: null,
    status: text(payload["kind"]),
    title: "Subagent activity",
    tone: "info",
  })) satisfies Renderer,
  userMessage: ((_item, payload) => ({
    body: compactJson(payload["content"] ?? []),
    collapsible: false,
    durationMs: null,
    status: null,
    title: "You",
    tone: "info",
  })) satisfies Renderer,
  webSearch: ((_item, payload) => ({
    body: compactJson(payload["action"] ?? payload),
    collapsible: true,
    durationMs: null,
    status: null,
    title: "Web search",
    tone: "info",
  })) satisfies Renderer,
} satisfies Record<string, Renderer>;

export function toRenderBlock(item: NormalizedItem): RenderBlock {
  const payload = item.payload as unknown as Payload;
  const renderer = renderRegistry[item.type as keyof typeof renderRegistry] as Renderer | undefined;
  if (renderer === undefined) {
    return {
      key: item.key,
      kind: "unknown",
      title: `Unsupported block · ${item.type}`,
      body: compactJson(payload),
      status: null,
      durationMs: null,
      tone: "warning",
      collapsible: true,
      raw: payload,
      content: contentProjection(payload),
    };
  }
  return {
    key: item.key,
    kind: item.type,
    ...renderer(item, payload),
    raw: payload,
    content: contentProjection(payload),
  };
}

function contentProjection(payload: Payload): RenderContentProjection | null {
  const metadata = objectValue(payload["codewideContent"]);
  const fieldsValue = objectValue(metadata?.["fields"]);
  if (metadata?.["version"] !== 1 || fieldsValue === null) {
    return null;
  }
  const fields = Object.fromEntries(
    Object.entries(fieldsValue).flatMap(([pointer, value]) => {
      const reference = contentReference(value);
      return reference === null ? [] : [[pointer, reference]];
    }),
  );
  const whole = contentReference(metadata["whole"]);
  return Object.keys(fields).length === 0 && whole === null ? null : { fields, whole };
}

function contentReference(value: unknown): RenderContentReference | null {
  const reference = objectValue(value);
  if (
    reference === null ||
    typeof reference["id"] !== "string" ||
    !/^[a-f0-9]{64}$/.test(reference["id"]) ||
    typeof reference["byteLength"] !== "number" ||
    !Number.isSafeInteger(reference["byteLength"]) ||
    reference["byteLength"] < 0 ||
    typeof reference["contentType"] !== "string" ||
    reference["encoding"] !== "utf8"
  ) {
    return null;
  }
  return {
    byteLength: reference["byteLength"],
    contentType: reference["contentType"],
    encoding: "utf8",
    id: reference["id"],
  };
}

function boundedJson(value: unknown, maxChars: number): string {
  const remaining = { chars: maxChars, nodes: 1000 };
  const seen = new WeakSet<object>();
  const visit = (candidate: unknown, depth: number): unknown => {
    if (remaining.chars <= 0 || remaining.nodes <= 0) {
      return "…";
    }
    remaining.nodes -= 1;
    if (typeof candidate === "string") {
      const take = Math.min(candidate.length, remaining.chars);
      remaining.chars -= take;
      return take === candidate.length
        ? candidate
        : `${candidate.slice(0, Math.max(0, take - 1))}…`;
    }
    if (candidate === null || typeof candidate === "number" || typeof candidate === "boolean") {
      return candidate;
    }
    if (typeof candidate !== "object") {
      return String(candidate ?? "null");
    }
    if (depth >= 10 || seen.has(candidate)) {
      return "…";
    }
    seen.add(candidate);
    if (Array.isArray(candidate)) {
      return candidate.slice(0, 100).map((entry) => visit(entry, depth + 1));
    }
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(candidate)) {
      if (remaining.chars <= 0 || remaining.nodes <= 0) {
        break;
      }
      result[key] = visit(child, depth + 1);
    }
    return result;
  };
  return JSON.stringify(visit(value, 0), null, 2) ?? "null";
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Argument names that identify what a read-style tool looked at, in priority order. */
const DYNAMIC_TOOL_PRIMARY_ARGUMENTS = ["file_path", "pattern", "path"] as const;

/**
 * Names a dynamic tool call by its tool and primary argument, e.g. "Read src/a.ts",
 * so read-style calls show what they read instead of only the tool name.
 */
function dynamicToolTitle(payload: Payload): string {
  const tool = text(payload["tool"]) ?? "Dynamic tool";
  const args = objectValue(payload["arguments"]);
  if (args === null) {
    return tool;
  }
  for (const name of DYNAMIC_TOOL_PRIMARY_ARGUMENTS) {
    const value = args[name];
    if (typeof value === "string" && value.trim() !== "") {
      return `${tool} ${value.trim()}`;
    }
  }
  return tool;
}
