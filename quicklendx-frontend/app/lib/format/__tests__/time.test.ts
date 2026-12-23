import { formatUtcDate, formatUtcDateTime, toDate } from "../time";

// 2024-01-01T23:30:00Z: already Jan 2 in any timezone east of UTC.
const SECONDS = 1704151800;
const MILLISECONDS = SECONDS * 1000;

describe("toDate", () => {
  it("reads values below 10,000,000,000 as seconds", () => {
    expect(toDate(SECONDS).toISOString()).toBe("2024-01-01T23:30:00.000Z");
    expect(toDate(0).getTime()).toBe(0);
    expect(toDate(9_999_999_999).getTime()).toBe(9_999_999_999_000);
  });

  it("reads values from 10,000,000,000 up as milliseconds", () => {
    expect(toDate(MILLISECONDS).toISOString()).toBe("2024-01-01T23:30:00.000Z");
    expect(toDate(10_000_000_000).getTime()).toBe(10_000_000_000);
  });
});

describe("formatUtcDateTime", () => {
  it("formats seconds and milliseconds identically, labelled UTC", () => {
    // Newer ICU versions put a narrow no-break space before AM/PM.
    const expected = /^Jan 1, 2024, 11:30\sPM UTC$/;
    expect(formatUtcDateTime(SECONDS)).toMatch(expected);
    expect(formatUtcDateTime(MILLISECONDS)).toMatch(expected);
  });

  it("returns invalid timestamps as text", () => {
    expect(formatUtcDateTime(NaN)).toBe("NaN");
  });
});

describe("formatUtcDate", () => {
  it("formats the UTC calendar date for seconds and milliseconds", () => {
    expect(formatUtcDate(SECONDS)).toBe("Jan 1, 2024");
    expect(formatUtcDate(MILLISECONDS)).toBe("Jan 1, 2024");
  });

  it("uses the UTC day on both sides of midnight", () => {
    expect(formatUtcDate(1704067199)).toBe("Dec 31, 2023");
    expect(formatUtcDate(1704067200)).toBe("Jan 1, 2024");
  });

  it("returns invalid timestamps as text", () => {
    expect(formatUtcDate(NaN)).toBe("NaN");
  });
});
