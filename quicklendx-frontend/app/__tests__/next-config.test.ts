import nextConfig, { securityHeaders } from "../../next.config";
import {
  buildCspHeader,
  CSP_HEADER,
  CSP_REPORT_ONLY_HEADER,
} from "../lib/security/csp";

describe("Next.js security configuration", () => {
  const originalCspEnforce = process.env.CSP_ENFORCE;

  afterEach(() => {
    if (originalCspEnforce === undefined) {
      delete process.env.CSP_ENFORCE;
    } else {
      process.env.CSP_ENFORCE = originalCspEnforce;
    }
  });

  it("disables the X-Powered-By header", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("includes the expected security header values", () => {
    expect(securityHeaders).toEqual(
      expect.arrayContaining([
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ])
    );
  });

  it("applies the security headers to every route", async () => {
    const headerRules = await nextConfig.headers?.();

    expect(headerRules).toEqual([
      {
        source: "/:path*",
        headers: [...securityHeaders, buildCspHeader(process.env)],
      },
    ]);
  });

  it("includes a report-only CSP header by default", async () => {
    delete process.env.CSP_ENFORCE;

    const headerRules = await nextConfig.headers?.();
    const headers = headerRules?.[0]?.headers ?? [];

    expect(headers).toEqual(
      expect.arrayContaining([
        {
          key: CSP_REPORT_ONLY_HEADER,
          value: buildCspHeader(process.env).value,
        },
      ])
    );
    expect(headers.some((header) => header.key === CSP_HEADER)).toBe(false);
  });

  it("includes an enforced CSP header when CSP_ENFORCE=1", async () => {
    process.env.CSP_ENFORCE = "1";

    const headerRules = await nextConfig.headers?.();
    const headers = headerRules?.[0]?.headers ?? [];

    expect(headers).toEqual(
      expect.arrayContaining([
        {
          key: CSP_HEADER,
          value: buildCspHeader(process.env).value,
        },
      ])
    );
    expect(
      headers.some((header) => header.key === CSP_REPORT_ONLY_HEADER)
    ).toBe(false);
  });
});
