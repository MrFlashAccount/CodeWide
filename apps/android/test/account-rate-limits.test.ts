import type {
  GetAccountRateLimitsResponse,
  RateLimitSnapshot,
  Thread,
} from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";

import {
  ACCOUNT_RATE_LIMITS_REFRESH_MS,
  accountRateLimitResetWindows,
  currentThreadContextUsage,
  currentThreadUsageProjection,
  mergeAccountRateLimits,
  mergeAccountPoolRateLimits,
  accountProfileRateLimitsStale,
  accountRateLimitsStale,
  relativeResetTime,
  selectWeeklyRateLimit,
} from "../src/data/account-rate-limits";

const rateLimit = (overrides: Partial<RateLimitSnapshot> = {}): RateLimitSnapshot => ({
  credits: null,
  individualLimit: null,
  limitId: "codex",
  limitName: "Codex",
  normalModelSlug: null,
  planType: null,
  primary: { resetsAt: 2000, usedPercent: 25, windowDurationMins: 300 },
  rateLimitReachedType: null,
  secondary: { resetsAt: 3000, usedPercent: 40, windowDurationMins: 10_080 },
  spendControlReached: null,
  ...overrides,
});

const response = (snapshot = rateLimit()): GetAccountRateLimitsResponse => ({
  accountId: null,
  ordinaryUsageAllowed: null,
  rateLimitResetCredits: null,
  rateLimits: snapshot,
  rateLimitsByLimitId: { codex: snapshot },
  rateLimitUpsell: null,
});

describe("account rate limits", () => {
  it("retains account permission and model metadata across sparse updates", () => {
    const previous: GetAccountRateLimitsResponse = {
      ...response(rateLimit({ normalModelSlug: "gpt-6-astra" })),
      accountId: "account-test",
      ordinaryUsageAllowed: false,
      rateLimitUpsell: { banner: "usage" },
    };
    for (const rateLimitsByLimitId of [previous.rateLimitsByLimitId, null]) {
      const merged = mergeAccountRateLimits(
        { ...previous, rateLimitsByLimitId },
        {
          rateLimits: rateLimit({
            primary: { resetsAt: 5000, usedPercent: 0, windowDurationMins: 300 },
          }),
        },
      );
      expect(merged).toMatchObject({
        accountId: "account-test",
        ordinaryUsageAllowed: false,
        rateLimits: { normalModelSlug: "gpt-6-astra", primary: { usedPercent: 0 } },
        rateLimitUpsell: { banner: "usage" },
      });
    }
    expect(mergeAccountRateLimits(null, { rateLimits: rateLimit() })).toMatchObject({
      accountId: null,
      ordinaryUsageAllowed: null,
      rateLimitUpsell: null,
    });
  });

  it("selects the weekly window instead of assuming the primary window is weekly", () => {
    const weekly = selectWeeklyRateLimit(response());
    expect(weekly?.window.windowDurationMins).toBe(10_080);
    expect(weekly?.remainingPercent).toBe(60);
  });

  it("orders reset-bearing windows and keeps unmatched availability reconciliation visible", () => {
    const profile = {
      active: true,
      email: null,
      enabled: true,
      exhaustedIndefinitely: false,
      exhaustedUntil: 4000,
      id: "primary",
      lastUsedAt: null,
      planType: "pro",
      priority: 0,
      rateLimits: response(),
      rateLimitsError: null,
      rateLimitsUpdatedAt: 10,
    };
    expect(accountRateLimitResetWindows(profile)).toEqual([
      { durationMins: 300, resetsAt: 2000, slot: "primary", usedPercent: 25 },
      { durationMins: 10_080, resetsAt: 3000, slot: "secondary", usedPercent: 40 },
      { durationMins: null, resetsAt: 4000, slot: "availability", usedPercent: null },
    ]);
  });

  it("selects the canonical Codex allowance instead of another weekly bucket", () => {
    const codex = rateLimit({
      primary: { resetsAt: 3000, usedPercent: 100, windowDurationMins: 10_080 },
      secondary: null,
    });
    const baseModelInference = rateLimit({
      limitId: "base_model_inference",
      limitName: "gpt-reserve",
      primary: { resetsAt: 4000, usedPercent: 0, windowDurationMins: 10_080 },
      secondary: null,
    });
    const weekly = selectWeeklyRateLimit({
      accountId: null,
      ordinaryUsageAllowed: null,
      rateLimitResetCredits: null,
      rateLimits: codex,
      rateLimitsByLimitId: { base_model_inference: baseModelInference, codex },
      rateLimitUpsell: null,
    });
    expect(weekly?.snapshot.limitId).toBe("codex");
    expect(weekly?.remainingPercent).toBe(0);
  });

  it("does not mislabel a non-weekly window as the weekly allowance", () => {
    const snapshot = rateLimit({ secondary: null });
    expect(selectWeeklyRateLimit(response(snapshot))).toBeNull();
  });

  it("merges sparse rolling updates without clearing unavailable metadata", () => {
    const merged = mergeAccountRateLimits(response(), {
      rateLimits: rateLimit({
        limitName: null,
        primary: { resetsAt: null, usedPercent: 31, windowDurationMins: null },
        secondary: null,
      }),
    });
    expect(merged.rateLimits.limitName).toBe("Codex");
    expect(merged.rateLimits.primary).toEqual({
      resetsAt: 2000,
      usedPercent: 31,
      windowDurationMins: 300,
    });
    expect(merged.rateLimits.secondary?.windowDurationMins).toBe(10_080);
  });

  it("merges the rolling update into the active pool profile without refreshing inactive accounts", () => {
    const pool = {
      activeProfileId: "primary",
      allExhausted: false,
      nextResetAt: null,
      profiles: [
        {
          active: true,
          email: null,
          enabled: true,
          exhaustedIndefinitely: false,
          exhaustedUntil: null,
          id: "primary",
          lastUsedAt: null,
          planType: "pro",
          priority: 0,
          rateLimits: response(),
          rateLimitsError: "stale",
          rateLimitsUpdatedAt: 10,
        },
        {
          active: false,
          email: null,
          enabled: true,
          exhaustedIndefinitely: false,
          exhaustedUntil: null,
          id: "backup",
          lastUsedAt: null,
          planType: "pro",
          priority: 1,
          rateLimits: response(
            rateLimit({ primary: { resetsAt: 4000, usedPercent: 5, windowDurationMins: 300 } }),
          ),
          rateLimitsError: null,
          rateLimitsUpdatedAt: 20,
        },
      ],
    };
    const merged = mergeAccountPoolRateLimits(
      pool,
      {
        rateLimits: rateLimit({
          primary: { resetsAt: null, usedPercent: 31, windowDurationMins: null },
        }),
      },
      30,
    );
    expect(merged?.profiles[0]?.rateLimits?.rateLimits.primary?.usedPercent).toBe(31);
    expect(merged?.profiles[0]?.rateLimitsUpdatedAt).toBe(30);
    expect(merged?.profiles[0]?.rateLimitsError).toBeNull();
    expect(merged?.profiles[1]).toBe(pool.profiles[1]);
  });

  it("uses the last model request for active context, not cumulative thread usage", () => {
    const thread = {
      id: "thread",
      turns: [
        {
          codewide: {
            usage: {
              latestRequest: { totalTokens: 42_000 },
              modelContextWindow: 200_000,
              status: "live",
              thread: { cost: null, tokens: { totalTokens: 180_000 } },
              turn: { cost: null, tokens: { totalTokens: 42_000 } },
              version: 1,
            },
          },
          id: "turn",
        },
      ],
    } as unknown as Thread;
    const usage = currentThreadContextUsage(thread);
    expect(usage).toEqual({
      remainingTokens: 158_000,
      totalTokens: 200_000,
      usedPercent: 21,
      usedTokens: 42_000,
    });
    expect(currentThreadUsageProjection(thread)?.thread.tokens.totalTokens).toBe(180_000);
  });

  it("formats a stable relative reset countdown", () => {
    expect(relativeResetTime(10_000, 10_000_000 - (2 * 24 * 60 + 3 * 60) * 60_000)).toBe(
      "in 2d 3h",
    );
    expect(relativeResetTime(10_000, 10_000_001)).toBe("reset due");
  });

  it("retries an errored refresh even while the previous snapshot is fresh", () => {
    expect(
      accountRateLimitsStale(
        {
          connectionId: "server",
          error: "offline",
          id: "server",
          snapshot: response(),
          status: "error",
          updatedAt: 9999,
        },
        10_000,
      ),
    ).toBe(true);
  });

  it("refreshes when an enabled fallback account has no usage snapshot", () => {
    expect(
      accountRateLimitsStale(
        {
          id: "server",
          connectionId: "server",
          status: "ready",
          snapshot: response(),
          accountPool: {
            activeProfileId: "primary",
            allExhausted: false,
            nextResetAt: null,
            profiles: [
              {
                active: true,
                email: "one@example.com",
                enabled: true,
                exhaustedIndefinitely: false,
                exhaustedUntil: null,
                id: "primary",
                lastUsedAt: null,
                planType: "pro",
                priority: 0,
                rateLimits: response(),
                rateLimitsError: null,
                rateLimitsUpdatedAt: 10,
              },
              {
                active: false,
                email: "two@example.com",
                enabled: true,
                exhaustedIndefinitely: false,
                exhaustedUntil: null,
                id: "backup",
                lastUsedAt: null,
                planType: "prolite",
                priority: 1,
                rateLimits: null,
                rateLimitsError: null,
                rateLimitsUpdatedAt: null,
              },
            ],
          },
          error: null,
          updatedAt: 9999,
        },
        10_000,
      ),
    ).toBe(true);
  });

  it("does not present an expired inactive-account snapshot as current", () => {
    const profile = {
      active: false,
      email: "two@example.com",
      enabled: true,
      exhaustedIndefinitely: false,
      exhaustedUntil: null,
      id: "backup",
      lastUsedAt: null,
      planType: "pro",
      priority: 1,
      rateLimits: response(),
      rateLimitsError: null,
      rateLimitsUpdatedAt: 1,
    };
    expect(accountProfileRateLimitsStale(profile, ACCOUNT_RATE_LIMITS_REFRESH_MS + 1001)).toBe(
      true,
    );
  });

  it("retries a profile whose last isolated refresh failed", () => {
    const profile = {
      active: false,
      email: "two@example.com",
      enabled: true,
      exhaustedIndefinitely: false,
      exhaustedUntil: null,
      id: "backup",
      lastUsedAt: null,
      planType: "pro",
      priority: 1,
      rateLimits: response(),
      rateLimitsError: "refresh failed",
      rateLimitsUpdatedAt: 10,
    };
    expect(accountProfileRateLimitsStale(profile, 10_001)).toBe(true);
  });
});
