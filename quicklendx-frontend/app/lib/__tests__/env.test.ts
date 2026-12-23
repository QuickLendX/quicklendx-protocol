import { DEFAULT_API_URL, DEFAULT_NETWORK, parseEnv } from "../env";

describe("env validation", () => {
  describe("defaults", () => {
    it("applies default values when all variables are unset", () => {
      const result = parseEnv({});

      expect(result).toEqual({
        NEXT_PUBLIC_API_URL: DEFAULT_API_URL,
        NEXT_PUBLIC_NETWORK: DEFAULT_NETWORK,
        NEXT_PUBLIC_E2E: false,
        NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: false,
        NEXT_PUBLIC_ENABLE_ADMIN_CONSOLE: false,
        NEXT_PUBLIC_ENABLE_BID_FLOW: false,
        NEXT_PUBLIC_ANALYTICS_ENABLED: false,
        NEXT_PUBLIC_ANALYTICS_PROVIDER: "noop",
        NEXT_PUBLIC_MIXPANEL_TOKEN: undefined,
        NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
        NEXT_PUBLIC_ANALYTICS_ENDPOINT: undefined,
      });
    });
  });

  describe("valid values", () => {
    it("accepts valid http and https URLs ending with /api/v1", () => {
      expect(
        parseEnv({
          NEXT_PUBLIC_API_URL: "http://localhost:4000/api/v1",
        }).NEXT_PUBLIC_API_URL
      ).toBe("http://localhost:4000/api/v1");

      expect(
        parseEnv({
          NEXT_PUBLIC_API_URL: "https://api.quicklendx.io/api/v1",
        }).NEXT_PUBLIC_API_URL
      ).toBe("https://api.quicklendx.io/api/v1");
    });

    it("accepts testnet and public for NEXT_PUBLIC_NETWORK", () => {
      expect(
        parseEnv({ NEXT_PUBLIC_NETWORK: "testnet" }).NEXT_PUBLIC_NETWORK
      ).toBe("testnet");
      expect(
        parseEnv({ NEXT_PUBLIC_NETWORK: "public" }).NEXT_PUBLIC_NETWORK
      ).toBe("public");
    });

    it("normalises case and whitespace for NEXT_PUBLIC_NETWORK", () => {
      expect(
        parseEnv({ NEXT_PUBLIC_NETWORK: "PUBLIC" }).NEXT_PUBLIC_NETWORK
      ).toBe("public");
      expect(
        parseEnv({ NEXT_PUBLIC_NETWORK: "  TestNet  " }).NEXT_PUBLIC_NETWORK
      ).toBe("testnet");
    });

    it("accepts mainnet as an alias of public", () => {
      expect(
        parseEnv({ NEXT_PUBLIC_NETWORK: "mainnet" }).NEXT_PUBLIC_NETWORK
      ).toBe("public");
      expect(
        parseEnv({ NEXT_PUBLIC_NETWORK: "  MAINNET  " }).NEXT_PUBLIC_NETWORK
      ).toBe("public");
    });

    it("treats an empty NEXT_PUBLIC_NETWORK as testnet", () => {
      expect(parseEnv({ NEXT_PUBLIC_NETWORK: "" }).NEXT_PUBLIC_NETWORK).toBe(
        "testnet"
      );
      expect(parseEnv({ NEXT_PUBLIC_NETWORK: "   " }).NEXT_PUBLIC_NETWORK).toBe(
        "testnet"
      );
    });

    it("parses boolean flags from true/false/1/0 strings", () => {
      expect(
        parseEnv({
          NEXT_PUBLIC_E2E: "1",
          NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: "true",
          NEXT_PUBLIC_ENABLE_BID_FLOW: "1",
          NEXT_PUBLIC_ANALYTICS_ENABLED: "TRUE",
        })
      ).toMatchObject({
        NEXT_PUBLIC_E2E: true,
        NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: true,
        NEXT_PUBLIC_ENABLE_BID_FLOW: true,
        NEXT_PUBLIC_ANALYTICS_ENABLED: true,
      });

      expect(
        parseEnv({
          NEXT_PUBLIC_ENABLE_BID_FLOW: "true",
        }).NEXT_PUBLIC_ENABLE_BID_FLOW
      ).toBe(true);

      expect(
        parseEnv({
          NEXT_PUBLIC_E2E: "0",
          NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: "false",
          NEXT_PUBLIC_ENABLE_BID_FLOW: "0",
          NEXT_PUBLIC_ANALYTICS_ENABLED: "FALSE",
        })
      ).toMatchObject({
        NEXT_PUBLIC_E2E: false,
        NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: false,
        NEXT_PUBLIC_ENABLE_BID_FLOW: false,
        NEXT_PUBLIC_ANALYTICS_ENABLED: false,
      });
    });

    it("parses analytics string variables and treats empty strings as unset", () => {
      expect(
        parseEnv({
          NEXT_PUBLIC_ANALYTICS_PROVIDER: "ga",
          NEXT_PUBLIC_MIXPANEL_TOKEN: "mp_123",
          NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-ABC123",
          NEXT_PUBLIC_ANALYTICS_ENDPOINT:
            "https://analytics.example.com/events",
        })
      ).toMatchObject({
        NEXT_PUBLIC_ANALYTICS_PROVIDER: "ga",
        NEXT_PUBLIC_MIXPANEL_TOKEN: "mp_123",
        NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-ABC123",
        NEXT_PUBLIC_ANALYTICS_ENDPOINT: "https://analytics.example.com/events",
      });

      expect(
        parseEnv({
          NEXT_PUBLIC_ANALYTICS_PROVIDER: "  ",
          NEXT_PUBLIC_MIXPANEL_TOKEN: "",
          NEXT_PUBLIC_GA_MEASUREMENT_ID: "",
          NEXT_PUBLIC_ANALYTICS_ENDPOINT: "",
        })
      ).toMatchObject({
        NEXT_PUBLIC_ANALYTICS_PROVIDER: "noop",
        NEXT_PUBLIC_MIXPANEL_TOKEN: undefined,
        NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
        NEXT_PUBLIC_ANALYTICS_ENDPOINT: undefined,
      });
    });
  });

  describe("NEXT_PUBLIC_API_URL failures", () => {
    it("rejects a relative URL with a readable message", () => {
      expect(() => parseEnv({ NEXT_PUBLIC_API_URL: "/api/v1" })).toThrow(
        /Invalid environment configuration:/
      );
      expect(() => parseEnv({ NEXT_PUBLIC_API_URL: "/api/v1" })).toThrow(
        /NEXT_PUBLIC_API_URL must be an absolute http\(s\) URL/
      );
    });

    it("rejects a non-http(s) protocol with a readable message", () => {
      expect(() =>
        parseEnv({ NEXT_PUBLIC_API_URL: "ftp://localhost:3001/api/v1" })
      ).toThrow(
        /NEXT_PUBLIC_API_URL must use http:\/\/ or https:\/\/ protocol/
      );
    });

    it("rejects a URL not ending with /api/v1", () => {
      expect(() =>
        parseEnv({ NEXT_PUBLIC_API_URL: "http://localhost:3001" })
      ).toThrow(/NEXT_PUBLIC_API_URL must end with \/api\/v1/);

      expect(() =>
        parseEnv({ NEXT_PUBLIC_API_URL: "https://api.example.com/api/v2" })
      ).toThrow(/NEXT_PUBLIC_API_URL must end with \/api\/v1/);

      expect(() =>
        parseEnv({ NEXT_PUBLIC_API_URL: "http://localhost:3001/api/v1/" })
      ).toThrow(/NEXT_PUBLIC_API_URL must end with \/api\/v1/);
    });

    it("rejects an empty string", () => {
      expect(() => parseEnv({ NEXT_PUBLIC_API_URL: "" })).toThrow(
        /NEXT_PUBLIC_API_URL must be an absolute http\(s\) URL/
      );
    });
  });

  describe("NEXT_PUBLIC_NETWORK failures", () => {
    it("rejects unknown network values with a readable message", () => {
      expect(() => parseEnv({ NEXT_PUBLIC_NETWORK: "mainet" })).toThrow(
        /NEXT_PUBLIC_NETWORK must be either "testnet" or "public"/
      );
    });
  });

  describe("boolean flag failures", () => {
    it("rejects invalid NEXT_PUBLIC_E2E values with a readable message", () => {
      expect(() => parseEnv({ NEXT_PUBLIC_E2E: "yes" })).toThrow(
        /NEXT_PUBLIC_E2E must be a boolean flag/
      );
    });

    it("rejects invalid NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE values", () => {
      expect(() =>
        parseEnv({ NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: "enabled" })
      ).toThrow(/NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE must be a boolean flag/);
    });

    it("rejects invalid NEXT_PUBLIC_ENABLE_BID_FLOW values", () => {
      expect(() => parseEnv({ NEXT_PUBLIC_ENABLE_BID_FLOW: "yes" })).toThrow(
        /NEXT_PUBLIC_ENABLE_BID_FLOW must be a boolean flag/
      );
    });

    it("rejects invalid NEXT_PUBLIC_ANALYTICS_ENABLED values", () => {
      expect(() => parseEnv({ NEXT_PUBLIC_ANALYTICS_ENABLED: "2" })).toThrow(
        /NEXT_PUBLIC_ANALYTICS_ENABLED must be a boolean flag/
      );
    });
  });

  describe("multiple failures and process.env integration", () => {
    const originalEnv = process.env;

    beforeEach(() => {
      jest.resetModules();
      process.env = { ...originalEnv };
      delete process.env.NEXT_PUBLIC_API_URL;
      delete process.env.NEXT_PUBLIC_NETWORK;
      delete process.env.NEXT_PUBLIC_E2E;
      delete process.env.NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE;
      delete process.env.NEXT_PUBLIC_ENABLE_ADMIN_CONSOLE;
      delete process.env.NEXT_PUBLIC_ENABLE_BID_FLOW;
      delete process.env.NEXT_PUBLIC_ANALYTICS_ENABLED;
      delete process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER;
      delete process.env.NEXT_PUBLIC_MIXPANEL_TOKEN;
      delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
      delete process.env.NEXT_PUBLIC_ANALYTICS_ENDPOINT;
    });

    afterAll(() => {
      process.env = originalEnv;
    });

    it("reports all invalid variables together", () => {
      expect(() =>
        parseEnv({
          NEXT_PUBLIC_API_URL: "not-a-url",
          NEXT_PUBLIC_NETWORK: "invalid",
          NEXT_PUBLIC_E2E: "nope",
        })
      ).toThrow(
        /Invalid environment configuration:[\s\S]*NEXT_PUBLIC_API_URL[\s\S]*NEXT_PUBLIC_NETWORK[\s\S]*NEXT_PUBLIC_E2E/
      );
    });

    it("validates process.env on module load", async () => {
      process.env.NEXT_PUBLIC_API_URL = "https://staging.example.com/api/v1";
      process.env.NEXT_PUBLIC_NETWORK = "public";
      process.env.NEXT_PUBLIC_E2E = "1";

      const { env } = await import("../env");

      expect(env.NEXT_PUBLIC_API_URL).toBe(
        "https://staging.example.com/api/v1"
      );
      expect(env.NEXT_PUBLIC_NETWORK).toBe("public");
      expect(env.NEXT_PUBLIC_E2E).toBe(true);
    });
  });
});
