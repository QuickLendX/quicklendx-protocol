/**
 * Webhook SSRF address classification (#3546).
 *
 * Covers the extended IPv4 blocklist (198.18.0.0/15 benchmarking and
 * 240.0.0.0/4 reserved) and IPv4 addresses embedded in NAT64 (64:ff9b::/96)
 * and 6to4 (2002::/16) IPv6 addresses.
 *
 * Run with: npx jest tests/blocked-address.test.ts
 */

import { describe, expect, it } from "@jest/globals";
import {
  areAllDnsResultsPublicForWebhook,
  isBlockedDestinationIP,
} from "../src/services/webhook/blockedAddress";

const BLOCKED: [string, string][] = [
  ["198.18.0.1 (benchmarking first half)", "198.18.0.1"],
  ["198.19.0.1 (benchmarking second half)", "198.19.0.1"],
  ["198.19.255.255 (benchmarking last)", "198.19.255.255"],
  ["240.0.0.0 (reserved first)", "240.0.0.0"],
  ["240.0.0.1 (reserved)", "240.0.0.1"],
  ["250.1.2.3 (reserved)", "250.1.2.3"],
  ["255.255.255.254 (reserved last)", "255.255.255.254"],
  ["64:ff9b::7f00:1 (NAT64 loopback)", "64:ff9b::7f00:1"],
  ["64:ff9b::a00:1 (NAT64 10.0.0.1)", "64:ff9b::a00:1"],
  ["64:ff9b::a9fe:a9fe (NAT64 metadata)", "64:ff9b::a9fe:a9fe"],
  ["2002:7f00:1:: (6to4 loopback)", "2002:7f00:1::"],
  ["2002:a00:1:: (6to4 10.0.0.1)", "2002:a00:1::"],
];

const ALLOWED: [string, string][] = [
  ["198.17.255.255 (just below benchmarking)", "198.17.255.255"],
  ["198.20.0.1 (just above benchmarking)", "198.20.0.1"],
  ["223.255.255.255 (just below reserved)", "223.255.255.255"],
  ["8.8.8.8 (public IPv4)", "8.8.8.8"],
  ["64:ff9b::808:808 (NAT64 for 8.8.8.8)", "64:ff9b::808:808"],
  ["2002:808:808:: (6to4 for 8.8.8.8)", "2002:808:808::"],
];

describe("webhook blocked address classification (#3546)", () => {
  it.each(BLOCKED)("blocks %s: %s", (_note, ip) => {
    expect(isBlockedDestinationIP(ip)).toBe(true);
  });

  it.each(ALLOWED)("allows %s: %s", (_note, ip) => {
    expect(isBlockedDestinationIP(ip)).toBe(false);
  });

  it.each(BLOCKED)("rejects a DNS answer for %s: %s", (_note, ip) => {
    expect(areAllDnsResultsPublicForWebhook([{ address: ip }])).toBe(false);
  });

  it.each(ALLOWED)("accepts a DNS answer for %s: %s", (_note, ip) => {
    expect(areAllDnsResultsPublicForWebhook([{ address: ip }])).toBe(true);
  });
});
