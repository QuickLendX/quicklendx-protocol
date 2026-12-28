import {
  formatAtomicAmount,
  formatTokenAmount,
  parseTokenAmount,
} from "../amount";

describe("formatTokenAmount", () => {
  it.each([
    ["5000000000", "500", "USDC"],
    ["-12345678", "-1.2345678", "XLM"],
    ["0", "0", "USDC"],
    ["1", "0.0000001", "XLM"],
    [
      "170141183460469231731687303715884105727",
      "17,014,118,346,046,923,173,168,730,371,588.4105727",
      undefined,
    ],
  ])("formats exact base units %s", (amount, expected, currency) => {
    expect(
      formatTokenAmount(amount, {
        decimals: 7,
        currency,
      })
    ).toBe(currency ? `${expected} ${currency}` : expected);
  });

  it("supports grouping, minimum fractional digits, and no grouping", () => {
    expect(
      formatTokenAmount("12345000000", {
        decimals: 7,
        currency: "USDC",
        minFractionDigits: 2,
      })
    ).toBe("1,234.50 USDC");
    expect(
      formatTokenAmount("12345000000", { decimals: 7, grouping: false })
    ).toBe("1234.5");
  });

  it("round-trips positive, negative, zero, and max i128 values", () => {
    const values = [
      0n,
      1n,
      -1n,
      123456789012345678901234567890n,
      170141183460469231731687303715884105727n,
      -170141183460469231731687303715884105728n,
    ];
    for (const value of values) {
      expect(
        parseTokenAmount(formatTokenAmount(value, { decimals: 7 }), 7)
      ).toBe(value);
    }
  });

  it("does not round-trip through Number for values above the safe integer range", () => {
    const value = "170141183460469231731687303715884105727";
    const formatted = formatTokenAmount(value, { decimals: 7 });

    expect(formatted).toBe(
      "17,014,118,346,046,923,173,168,730,371,588.4105727"
    );
    expect(parseTokenAmount(formatted, 7).toString()).toBe(value);
  });

  it("rejects excess precision and malformed grouping", () => {
    expect(() => parseTokenAmount("1.00000001", 7)).toThrow(
      "more fractional digits"
    );
    expect(() => parseTokenAmount("12,34.5", 2)).toThrow(
      "invalid digit grouping"
    );
  });

  it("keeps the legacy fixed-scale formatter behavior", () => {
    expect(formatAtomicAmount("5000000000", 7)).toBe("500.0000000");
  });
});

describe("parseTokenAmount", () => {
  it("accepts fractional-only input exactly", () => {
    expect(parseTokenAmount(".5", 7)).toBe(5000000n);
  });
});
