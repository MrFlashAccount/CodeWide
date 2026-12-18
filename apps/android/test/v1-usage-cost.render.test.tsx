import { describe, expect, it } from "@jest/globals";
import type { TurnUsageProjection } from "@codewide/sync-client";
import { render } from "@testing-library/react-native";

import { CostBreakdownContent } from "../src/features/accounts/CostBreakdownContent";
import { TurnFooter } from "../src/features/conversation/turns/TurnFooter";
import type { TokenCostEstimate } from "../src/turn-cost";

const counts = {
  cachedInputTokens: 1000,
  cacheWriteInputTokens: 300,
  inputTokens: 1400,
  outputTokens: 20,
  reasoningOutputTokens: 0,
  totalTokens: 1420,
};

const reported: TokenCostEstimate = {
  basis: "providerReported",
  cachedInputTokens: 1000,
  cacheHitPercent: 71.4,
  cacheWriteInputTokens: 300,
  currency: "USD",
  model: "claude-sonnet-4-6",
  outputTokens: 20,
  pricingVersion: "list",
  totalCostUsd: 0.0123,
  uncachedInputTokens: 100,
};

function usage(cost: TokenCostEstimate | null): TurnUsageProjection {
  return {
    latestRequest: counts,
    modelContextWindow: 200_000,
    status: "final",
    thread: { cost, tokens: counts },
    turn: { cost, tokens: counts },
    version: 1,
  };
}

describe("usage cost presentation", () => {
  it("labels an agent-reported cost as an estimate with token counts and only its total", () => {
    const view = render(<CostBreakdownContent estimate={reported} />);
    expect(view.getByText("claude-sonnet-4-6")).toBeTruthy();
    expect(view.getByText("Cache write")).toBeTruthy();
    expect(view.getByText("Estimated total")).toBeTruthy();
    expect(view.getByText(/Estimate reported by the agent from its list prices/)).toBeTruthy();
    expect(view.queryByText(/API-equivalent/)).toBeNull();
  });

  it("heads the breakdown with the provider's name of the model", () => {
    const view = render(
      <CostBreakdownContent
        estimate={{ ...reported, model: "claude-opus-5-5", modelLabel: "Opus 5.5" }}
      />,
    );
    expect(view.getByText("Opus 5.5")).toBeOnTheScreen();
    expect(view.queryByText("claude-opus-5-5")).toBeNull();
  });

  it("says the cost is unavailable when a finished turn's usage has no price", () => {
    const view = render(
      <TurnFooter
        completedAt={null}
        durationMs={1000}
        model="claude-sonnet-4-6"
        status="completed"
        usage={usage(null)}
      />,
    );
    expect(view.getByLabelText("Cost not available for claude-sonnet-4-6")).toBeTruthy();
    expect(view.getByText("cost n/a")).toBeTruthy();
    view.rerender(
      <TurnFooter completedAt={null} durationMs={1000} status="completed" usage={null} />,
    );
    expect(view.queryByText("cost n/a")).toBeNull();
  });
});
