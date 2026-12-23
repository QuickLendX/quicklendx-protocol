import { createAdminClient, AdminApiError } from "../_lib/client";
import { BackfillRangeSchema } from "../_lib/schemas";

describe("createAdminClient", () => {
  const baseUrl = "http://localhost:3001/api/v1";

  it("attaches Bearer token and parses valid health response", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: "ok",
        statusService: "ok",
        webhookQueue: "ok",
        invariants: "ok",
        timestamp: "2026-01-01T00:00:00.000Z",
      }),
    });

    const client = createAdminClient({
      token: "qlx_admin_secret_123",
      baseUrl,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const health = await client.getHealth();
    expect(health.status).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${baseUrl}/admin/monitoring/health`);
    expect((init.headers as Headers).get("Authorization")).toBe(
      "Bearer qlx_admin_secret_123"
    );
  });

  it("calls onUnauthorized and throws on 401/403", async () => {
    const onUnauthorized = jest.fn();
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: "Unauthorized" } }),
    });

    const client = createAdminClient({
      token: "bad_token",
      baseUrl,
      onUnauthorized,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.getHealth()).rejects.toThrow(AdminApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("redacts token if echoed in server error message", async () => {
    const secret = "qlx_admin_top_secret";
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: `Invalid header ${secret}` } }),
    });

    const client = createAdminClient({
      token: secret,
      baseUrl,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.getHealth()).rejects.toThrow("Invalid header [REDACTED]");
  });

  it("validates backfill range correctly", () => {
    expect(
      BackfillRangeSchema.safeParse({ fromLedger: 100, toLedger: 200 }).success
    ).toBe(true);
    expect(
      BackfillRangeSchema.safeParse({ fromLedger: 200, toLedger: 100 }).success
    ).toBe(false);
    expect(
      BackfillRangeSchema.safeParse({ fromLedger: -1, toLedger: 10 }).success
    ).toBe(false);
  });

  it("rejects empty token without making a network request", async () => {
    const fetchMock = jest.fn();
    const client = createAdminClient({
      token: "",
      baseUrl,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.getHealth()).rejects.toThrow(AdminApiError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
