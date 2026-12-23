"use client";

/**
 * DeadlineCountdown — shared countdown for protocol deadlines.
 *
 * Spec: docs/ux/dispute-response-composer.md §3 and docs/ux/defaults-spec.md:
 * critical deadlines are never shown as relative-only copy, so the exact UTC
 * timestamp is always printed next to the remaining time.
 *
 * Bands (colour paired with a word, never colour alone):
 *   - more than 48 h left  -> neutral (gray)
 *   - less than 48 h left  -> warning (amber)
 *   - less than 12 h left  -> urgent (red)
 *   - deadline passed      -> expired (red)
 *
 * The countdown refreshes every minute. A visually hidden aria-live region
 * announces only band changes (e.g. warning -> urgent), so screen readers are
 * not interrupted every minute by routine time updates.
 *
 * `getNow` is injectable so tests can pin or advance the clock; the default
 * reads the real clock.
 */

import React, { useEffect, useRef, useState } from "react";

export type DeadlineBand = "neutral" | "warning" | "urgent" | "expired";

/** Below this much time left the band turns warning. */
export const WARNING_BAND_SECONDS = 48 * 60 * 60;
/** Below this much time left the band turns urgent. */
export const URGENT_BAND_SECONDS = 12 * 60 * 60;

export interface DeadlineCountdownProps {
  /** Deadline as unix seconds (same unit the contract/API timestamps use). */
  deadline: number;
  /** Clock source, injectable for tests. Defaults to the real clock. */
  getNow?: () => number;
}

/** Band of a deadline at a given time. Exactly 48 h / 12 h left is still the calmer band. */
export function deadlineBand(deadline: number, now: number): DeadlineBand {
  const left = deadline - now;
  if (left <= 0) return "expired";
  if (left < URGENT_BAND_SECONDS) return "urgent";
  if (left < WARNING_BAND_SECONDS) return "warning";
  return "neutral";
}

/** Unix seconds -> `May 1, 2026, 14:30 UTC` (the format the UX spec mandates). */
export function formatUtcTimestamp(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")} ${get("day")}, ${get("year")}, ${get("hour")}:${get(
    "minute"
  )} UTC`;
}

/**
 * Seconds left -> `2 days, 4 hours remaining` (spec §3 format).
 * Below a day only hours are shown, below an hour only minutes.
 */
export function formatRemaining(secondsLeft: number): string {
  if (secondsLeft <= 0) return "Deadline passed";
  const totalMinutes = Math.floor(secondsLeft / 60);
  const hours = Math.floor(totalMinutes / 60);
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  const minutes = totalMinutes % 60;
  const plural = (n: number, unit: string) =>
    `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (days > 0) {
    return `${plural(days, "day")}, ${plural(remHours, "hour")} remaining`;
  }
  if (hours > 0) {
    return `${plural(hours, "hour")}, ${plural(minutes, "minute")} remaining`;
  }
  if (minutes > 0) {
    return `${plural(minutes, "minute")} remaining`;
  }
  return "less than a minute remaining";
}

/** Band -> tailwind text colour class. Expired is the darkest red of all bands. */
const BAND_CLASS: Record<DeadlineBand, string> = {
  neutral: "text-gray-600",
  warning: "text-amber-600",
  urgent: "text-red-600",
  expired: "text-red-700",
};

/** Remaining-time copy for each band; carries the band word so colour is never the only cue. */
const BAND_PREFIX: Record<DeadlineBand, string> = {
  neutral: "",
  warning: "Warning — ",
  urgent: "Urgent — ",
  expired: "",
};

const TICK_INTERVAL_MS = 60_000;

export function DeadlineCountdown({
  deadline,
  getNow,
}: DeadlineCountdownProps) {
  const getNowRef = useRef(getNow ?? defaultGetNow);
  useEffect(() => {
    getNowRef.current = getNow ?? defaultGetNow;
  }, [getNow]);

  const [now, setNow] = useState<number>(() => getNowRef.current());
  const [liveMessage, setLiveMessage] = useState("");

  useEffect(() => {
    const id = setInterval(() => setNow(getNowRef.current()), TICK_INTERVAL_MS);
    return () => clearInterval(id);
  }, []);

  const band = deadlineBand(deadline, now);
  const prevBandRef = useRef<DeadlineBand | null>(null);

  // Announce band transitions only; routine minute updates stay silent.
  useEffect(() => {
    const previous = prevBandRef.current;
    if (previous !== null && previous !== band) {
      setLiveMessage(
        band === "expired"
          ? "The response deadline has passed."
          : `Deadline status is now ${band}.`
      );
    }
    prevBandRef.current = band;
  }, [band]);

  const remaining =
    band === "expired" ? "Deadline passed" : formatRemaining(deadline - now);

  return (
    <p className={`text-sm font-medium ${BAND_CLASS[band]}`}>
      Deadline: {formatUtcTimestamp(deadline)} ({BAND_PREFIX[band]}
      {remaining})
      <span className="sr-only" aria-live="polite">
        {liveMessage}
      </span>
    </p>
  );
}

function defaultGetNow(): number {
  return Math.floor(Date.now() / 1000);
}

export default DeadlineCountdown;
