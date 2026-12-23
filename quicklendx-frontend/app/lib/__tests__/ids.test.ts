import { isHexId, truncateAddress } from "../ids";

describe("isHexId", () => {
  it("accepts hex identifiers", () => {
    expect(isHexId("0x1a")).toBe(true);
    expect(isHexId("0xABCDEF0123456789")).toBe(true);
    expect(isHexId("0x0")).toBe(true);
  });

  it("rejects identifiers that are not hex strings", () => {
    expect(isHexId("REC-1")).toBe(false);
    expect(isHexId("0x")).toBe(false);
    expect(isHexId("0xZZ")).toBe(false);
  });

  it("rejects values that are not strings", () => {
    expect(isHexId(undefined)).toBe(false);
    expect(isHexId(null)).toBe(false);
    expect(isHexId(42)).toBe(false);
    expect(isHexId(["0x1a"])).toBe(false);
  });

  it("requires the 0x prefix", () => {
    expect(isHexId("1a")).toBe(false);
    expect(isHexId("abc123")).toBe(false);
  });
});

describe("truncateAddress", () => {
  it("keeps the first six and last four characters", () => {
    expect(
      truncateAddress("GBBXKXTNVC3QDNK7LVHRWCNVMCLK4QNKR4IQHZXR4IQHZXR4KZ")
    ).toBe("GBBXKX…R4KZ");
  });

  it("leaves short addresses unchanged", () => {
    expect(truncateAddress("0xabc")).toBe("0xabc");
    expect(truncateAddress("1234567890")).toBe("1234567890");
    expect(truncateAddress("")).toBe("");
  });

  it("truncates only above 13 characters by default", () => {
    expect(truncateAddress("1234567890123")).toBe("1234567890123");
    expect(truncateAddress("12345678901234")).toBe("123456…1234");
  });

  it("accepts custom prefix and suffix lengths", () => {
    const address = "GBSXABCDEFGH12345678907C5K";
    expect(truncateAddress(address, { prefix: 4 })).toBe("GBSX…7C5K");
    expect(truncateAddress(address, { suffix: 6 })).toBe("GBSXAB…907C5K");
    expect(truncateAddress(address, { prefix: 8, suffix: 0 })).toBe(
      "GBSXABCD…"
    );
  });
});
