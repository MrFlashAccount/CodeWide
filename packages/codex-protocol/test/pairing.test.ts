import { describe, expect, it } from "vitest";

import { encodePairingLink, encodePairingPayload, parsePairingPayload } from "../src/pairing.js";

describe("CodeWide pairing QR", () => {
  it("round-trips a bounded one-time WSS payload", () => {
    const now = Date.now();
    const encoded = encodePairingPayload({
      type: "codewide-pairing",
      version: 1,
      endpoint: "wss://host.example/v1/sync",
      pairingToken: "x".repeat(43),
      expiresAt: now + 60_000,
      displayName: "Workstation",
      emoji: "🧪",
      tlsPinSha256: `sha256/${"A".repeat(43)}=`,
      identityExpiresAt: now + 365 * 24 * 60 * 60_000,
    });
    expect(encoded).toMatch(/^[\u0020-\u007E]+$/);
    expect(parsePairingPayload(encoded, now)).toMatchObject({
      emoji: "🧪",
      endpoint: "wss://host.example/v1/sync",
    });
  });

  it("rejects expired, oversized and cleartext remote payloads", () => {
    const base = {
      displayName: "Host",
      emoji: "🖥️",
      endpoint: "wss://host.example/v1/sync",
      expiresAt: 1_001_000,
      pairingToken: "x".repeat(43),
      tlsPinSha256: `sha256/${"A".repeat(43)}=`,
      type: "codewide-pairing",
      version: 1,
    } as const;
    expect(() =>
      parsePairingPayload(JSON.stringify({ ...base, expiresAt: 999_999 }), 1_000_000),
    ).toThrow("expired");
    expect(() =>
      parsePairingPayload(
        JSON.stringify({ ...base, endpoint: "ws://host.example/v1/sync" }),
        1_000_000,
      ),
    ).toThrow("WSS");
    expect(() => parsePairingPayload("x".repeat(4097), 1_000_000)).toThrow("too large");
  });

  it("accepts a cleartext carrier only for an explicit opaque relay route", () => {
    const now = Date.now();
    const routeId = "a".repeat(64);
    const payload = {
      type: "codewide-pairing",
      version: 1,
      endpoint: `ws://192.0.2.10:8780/c/${routeId}/v1/sync`,
      pairingToken: "x".repeat(43),
      expiresAt: now + 60_000,
      displayName: "Workstation",
      emoji: "🧪",
      tlsPinSha256: `sha256/${"A".repeat(43)}=`,
    } as const;
    expect(parsePairingPayload(JSON.stringify(payload), now)).toMatchObject({
      endpoint: payload.endpoint,
    });
    expect(() =>
      parsePairingPayload(
        JSON.stringify({ ...payload, endpoint: "ws://192.0.2.10:8780/c/short/v1/sync" }),
        now,
      ),
    ).toThrow("WSS");
  });

  it("round-trips a one-tap app link without weakening payload validation", () => {
    const now = Date.now();
    const link = encodePairingLink({
      type: "codewide-pairing",
      version: 1,
      endpoint: "wss://remote.example.test/v1/sync",
      pairingToken: "t".repeat(43),
      expiresAt: now + 60_000,
      displayName: "Home workstation",
      emoji: "🏠",
      tlsPinSha256: `sha256/${"A".repeat(43)}=`,
    });
    expect(link).toMatch(/^codewide:\/\/pair\?/);
    expect(parsePairingPayload(link, now)).toMatchObject({
      displayName: "Home workstation",
      emoji: "🏠",
      endpoint: "wss://remote.example.test/v1/sync",
    });
    expect(() => parsePairingPayload(link.replace("v=1", "v=2"), now)).toThrow(
      "Invalid Relay route",
    );
    expect(() =>
      parsePairingPayload(link.replace("codewide://pair", "codewide://thread"), now),
    ).toThrow("Unsupported");
  });

  it("round-trips a pinned Relay link with its route outside the URL", () => {
    const now = Date.now();
    const payload = {
      type: "codewide-pairing",
      version: 2,
      endpoint: "wss://192.0.2.10:8780/v1/sync",
      pairingToken: "x".repeat(43),
      expiresAt: now + 60_000,
      displayName: "Workstation",
      emoji: "🖥️",
      tlsPinSha256: `sha256/${"A".repeat(43)}=`,
      relayRouteId: "a".repeat(64),
      relayTlsPinSha256: `sha256/${"B".repeat(43)}=`,
    } as const;
    const link = encodePairingLink(payload);
    expect(parsePairingPayload(link, now)).toEqual(payload);
    expect(new URL(link).searchParams.get("e")).toBe(payload.endpoint);
    expect(() =>
      parsePairingPayload(JSON.stringify({ ...payload, relayRouteId: "bad" }), now),
    ).toThrow("Relay route");
    expect(() =>
      parsePairingPayload(
        JSON.stringify({ ...payload, endpoint: "ws://192.0.2.10:8780/v1/sync" }),
        now,
      ),
    ).toThrow("WSS");
  });

  it("accepts the legacy brand alias only when the payload remains securely pinned", () => {
    const now = Date.now();
    const legacy = {
      type: "codex-remote-pairing",
      version: 1,
      endpoint: "wss://legacy.example.test/v1/sync",
      pairingToken: "t".repeat(43),
      expiresAt: now + 60_000,
      displayName: "Legacy host",
      emoji: "🖥️",
      tlsPinSha256: `sha256/${"A".repeat(43)}=`,
    };
    expect(parsePairingPayload(JSON.stringify(legacy), now)).toMatchObject({
      endpoint: legacy.endpoint,
      type: "codewide-pairing",
    });
    const currentLink = encodePairingLink({ ...legacy, type: "codewide-pairing" });
    expect(
      parsePairingPayload(currentLink.replace("codewide://", "codexremote://"), now),
    ).toMatchObject({
      endpoint: legacy.endpoint,
      type: "codewide-pairing",
    });

    const legacyUnpinned = { ...legacy, tlsPinSha256: undefined };
    expect(() => parsePairingPayload(JSON.stringify(legacyUnpinned), now)).toThrow(
      "certificate pin",
    );
  });
});
