/**
 * Tests for DeadlineCountdown (app/components/DeadlineCountdown.tsx).
 *
 * Spec: docs/ux/dispute-response-composer.md §3 — exact UTC timestamp plus
 * remaining time, neutral above 48 h, warning below 48 h, urgent below 12 h.
 *
 * Run with: npx jest app/components/__tests__/DeadlineCountdown.test.tsx
 */

import React from "react";
import { render, screen, act } from "@testing-library/react";
import "@testing-library/jest-dom";
import {
  DeadlineCountdown,
  URGENT_BAND_SECONDS,
  WARNING_BAND_SECONDS,
  deadlineBand,
  formatRemaining,
  formatUtcTimestamp,
} from "../DeadlineCountdown";

const NOW_S = 1_800_000_000; // unix seconds, minute-aligned

/** May 1, 2026 14:30 UTC — the timestamp the spec uses as its example. */
const SPEC_DEADLINE_S = Math.floor(Date.UTC(2026, 4, 1, 14, 30, 0) / 1000);

function hours(n: number): number {
  return n * 60 * 60;
}

describe("deadlineBand boundaries", () => {
  it("maps the documented thresholds", () => {
    const now = NOW_S;
    expect(deadlineBand(now + hours(72), now)).toBe("neutral");
    // Exactly 48 h left is still neutral; one second less turns warning.
    expect(deadlineBand(now + WARNING_BAND_SECONDS, now)).toBe("neutral");
    expect(deadlineBand(now + WARNING_BAND_SECONDS - 1, now)).toBe("warning");
    expect(deadlineBand(now + hours(24), now)).toBe("warning");
    // Exactly 12 h left is still warning; one second less turns urgent.
    expect(deadlineBand(now + URGENT_BAND_SECONDS, now)).toBe("warning");
    expect(deadlineBand(now + URGENT_BAND_SECONDS - 1, now)).toBe("urgent");
    expect(deadlineBand(now + hours(1), now)).toBe("urgent");
    expect(deadlineBand(now, now)).toBe("expired");
    expect(deadlineBand(now - 1, now)).toBe("expired");
  });
});

describe("formatting helpers", () => {
  it("formats unix seconds as the spec's UTC timestamp", () => {
    expect(formatUtcTimestamp(SPEC_DEADLINE_S)).toBe("May 1, 2026, 14:30 UTC");
    expect(formatUtcTimestamp(Date.UTC(2026, 0, 9, 3, 7) / 1000)).toBe(
      "Jan 9, 2026, 03:07 UTC"
    );
  });

  it("formats remaining time with days and hours", () => {
    expect(formatRemaining(hours(52) + 30 * 60)).toBe(
      "2 days, 4 hours remaining"
    );
  });

  it("formats sub-day and sub-hour remainders", () => {
    expect(formatRemaining(hours(4) + 5 * 60)).toBe(
      "4 hours, 5 minutes remaining"
    );
    expect(formatRemaining(9 * 60)).toBe("9 minutes remaining");
    expect(formatRemaining(1)).toBe("less than a minute remaining");
  });

  it("labels a passed deadline", () => {
    expect(formatRemaining(0)).toBe("Deadline passed");
    expect(formatRemaining(-5)).toBe("Deadline passed");
  });
});

describe("DeadlineCountdown component", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW_S * 1000);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function countdownParagraph(): HTMLElement {
    return screen.getByText(/Deadline:/);
  }

  function liveRegion(): HTMLElement {
    const region = document.querySelector('[aria-live="polite"]');
    if (region === null) throw new Error("missing aria-live region");
    return region as HTMLElement;
  }

  it("renders the exact UTC timestamp with remaining time", () => {
    render(
      <DeadlineCountdown
        deadline={SPEC_DEADLINE_S}
        getNow={() => SPEC_DEADLINE_S - hours(52) - 30 * 60}
      />
    );

    expect(countdownParagraph()).toHaveTextContent(
      "May 1, 2026, 14:30 UTC (2 days, 4 hours remaining)"
    );
  });

  it("uses the neutral band above 48 h", () => {
    render(<DeadlineCountdown deadline={NOW_S + hours(72)} />);
    const paragraph = countdownParagraph();
    expect(paragraph).toHaveClass("text-gray-600");
    expect(paragraph).not.toHaveTextContent("Warning");
    expect(paragraph).not.toHaveTextContent("Urgent");
  });

  it("uses the warning band below 48 h", () => {
    render(<DeadlineCountdown deadline={NOW_S + hours(24)} />);
    const paragraph = countdownParagraph();
    expect(paragraph).toHaveClass("text-amber-600");
    expect(paragraph).toHaveTextContent("Warning — ");
    expect(paragraph).toHaveTextContent("1 day, 0 hours remaining");
  });

  it("uses the urgent band below 12 h", () => {
    render(<DeadlineCountdown deadline={NOW_S + hours(6)} />);
    const paragraph = countdownParagraph();
    expect(paragraph).toHaveClass("text-red-600");
    expect(paragraph).toHaveTextContent("Urgent — ");
    expect(paragraph).toHaveTextContent("6 hours, 0 minutes remaining");
  });

  it("labels an expired deadline", () => {
    render(<DeadlineCountdown deadline={NOW_S - 60} />);
    const paragraph = countdownParagraph();
    expect(paragraph).toHaveClass("text-red-700");
    expect(paragraph).toHaveTextContent("Deadline passed");
  });

  it("updates the remaining time every minute", () => {
    const deadline = NOW_S + hours(2) + 5 * 60;
    render(<DeadlineCountdown deadline={deadline} />);

    expect(countdownParagraph()).toHaveTextContent(
      "2 hours, 5 minutes remaining"
    );

    act(() => {
      jest.advanceTimersByTime(60_000);
    });

    expect(countdownParagraph()).toHaveTextContent(
      "2 hours, 4 minutes remaining"
    );
  });

  it("keeps the live region quiet until the band changes", () => {
    render(<DeadlineCountdown deadline={NOW_S + hours(72)} />);
    expect(liveRegion()).toHaveTextContent("");

    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    // Still the neutral band, so nothing is announced.
    expect(liveRegion()).toHaveTextContent("");
  });

  it("announces a band change through the polite live region", () => {
    // 50 h left: neutral now, urgent after the clock advances ~39 h.
    render(<DeadlineCountdown deadline={NOW_S + hours(50)} />);
    expect(liveRegion()).toHaveTextContent("");

    act(() => {
      jest.advanceTimersByTime(hours(39) * 1000);
    });

    expect(liveRegion()).toHaveTextContent(/urgent/);
    expect(countdownParagraph()).toHaveTextContent("Urgent — ");
  });
});
