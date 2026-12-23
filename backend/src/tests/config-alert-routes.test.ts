import { load, parseAlertRoutes } from "../config";

describe("parseAlertRoutes failure boundaries", () => {
  it("returns undefined routes when the setting is absent", () => {
    expect(parseAlertRoutes(undefined)).toEqual({ routes: undefined });
  });

  it("parses valid routes without changing their order", () => {
    expect(
      parseAlertRoutes(
        JSON.stringify({
          routes: [
            { severity: "HIGH", channels: ["slack", "pagerduty"] },
            { severity: "LOW", channels: ["email"] },
          ],
        })
      )
    ).toEqual({
      routes: [
        { severity: "HIGH", channels: ["slack", "pagerduty"] },
        { severity: "LOW", channels: ["email"] },
      ],
    });
  });

  it.each([
    ["malformed JSON", "{not-json"],
    ["a JSON primitive", "null"],
    ["a JSON array", "[]"],
    ["a non-array routes value", JSON.stringify({ routes: {} })],
    ["a route with no channels", JSON.stringify({ routes: [{ severity: "HIGH", channels: [] }] })],
    ["an unsupported severity", JSON.stringify({ routes: [{ severity: "CRITICAL", channels: ["email"] }] })],
    ["an unsupported channel", JSON.stringify({ routes: [{ severity: "HIGH", channels: ["sms"] }] })],
    ["duplicate severities", JSON.stringify({ routes: [
      { severity: "HIGH", channels: ["slack"] },
      { severity: "HIGH", channels: ["email"] },
    ] })],
    ["duplicate channels", JSON.stringify({ routes: [{ severity: "HIGH", channels: ["slack", "slack"] }] })],
  ])("rejects %s with a stable error", (_label, raw) => {
    expect(() => parseAlertRoutes(raw)).toThrow("Invalid ALERT_ROUTES_JSON configuration");
  });

  it("does not include the raw setting in the thrown error", () => {
    const raw = JSON.stringify({ routes: [{ severity: "SECRET_VALUE", channels: ["email"] }] });
    let thrown: unknown;
    try {
      parseAlertRoutes(raw);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("Invalid ALERT_ROUTES_JSON configuration");
    expect((thrown as Error).message).not.toContain("SECRET_VALUE");
  });
});

describe("snapshot HMAC configuration", () => {
  const productionEnv: NodeJS.ProcessEnv = {
    NODE_ENV: "production",
    ADMIN_API_KEY: "a".repeat(32),
    EXPORT_SECRET: "b".repeat(32),
    NOTIFICATION_LINK_SECRET: "c".repeat(32),
  };

  it("requires SNAPSHOT_HMAC_SECRET in production", () => {
    expect(() => load(productionEnv)).toThrow("Invalid configuration: SNAPSHOT_HMAC_SECRET");
  });

  it("requires at least 32 characters in production", () => {
    expect(() =>
      load({ ...productionEnv, SNAPSHOT_HMAC_SECRET: "short" }),
    ).toThrow("Invalid configuration: SNAPSHOT_HMAC_SECRET");
  });

  it("provides a development-only default outside production", () => {
    expect(load({ NODE_ENV: "test" }).SNAPSHOT_HMAC_SECRET).toBe(
      "development-only-snapshot-hmac-secret-32-chars",
    );
  });
});
