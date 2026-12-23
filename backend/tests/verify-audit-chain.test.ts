import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { auditService } from "../src/services/auditService";
import { verifyAuditChainCli } from "../scripts/verify-audit-chain";

describe("verifyAuditChainCli", () => {
  let tempDir: string;
  let originalAuditDir: string | undefined;

  beforeEach(() => {
    originalAuditDir = process.env.AUDIT_DIR;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "quicklendx-audit-verify-"));
    auditService.setAuditDir(tempDir);
  });

  afterEach(() => {
    if (originalAuditDir === undefined) {
      delete process.env.AUDIT_DIR;
    } else {
      process.env.AUDIT_DIR = originalAuditDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function appendSampleEntry(effect: string) {
    return auditService.append({
      actor: "test-operator",
      operation: "MAINTENANCE_MODE",
      params: { enabled: true },
      redactedParams: { enabled: true },
      ip: "127.0.0.1",
      userAgent: "jest",
      effect,
      success: true,
    });
  }

  it("returns 0 for a valid audit chain", () => {
    const entry = appendSampleEntry("first valid entry");
    appendSampleEntry("second valid entry");
    const date = entry.timestamp.slice(0, 10);

    const stdout: string[] = [];
    const stderr: string[] = [];

    const code = verifyAuditChainCli([date], {
      stdout: (msg) => stdout.push(msg),
      stderr: (msg) => stderr.push(msg),
    });

    expect(code).toBe(0);
    expect(stderr).toHaveLength(0);
    expect(stdout.some((line) => line.includes("valid"))).toBe(true);
  });

  it("returns 1 and prints the broken line number when a line is tampered", () => {
    const entry = appendSampleEntry("first valid entry");
    appendSampleEntry("second entry to tamper");
    const date = entry.timestamp.slice(0, 10);
    const logPath = path.join(tempDir, `audit-${date}.jsonl`);

    const lines = fs.readFileSync(logPath, "utf8").trim().split("\n");
    const tampered = JSON.parse(lines[1]);
    tampered.effect = "tampered effect";
    lines[1] = JSON.stringify(tampered);
    fs.writeFileSync(logPath, `${lines.join("\n")}\n`, "utf8");

    const stdout: string[] = [];
    const stderr: string[] = [];

    const code = verifyAuditChainCli([date], {
      stdout: (msg) => stdout.push(msg),
      stderr: (msg) => stderr.push(msg),
    });

    expect(code).toBe(1);
    expect(stderr.join("\n")).toContain("line 2");
  });

  it("returns 2 with usage text for a bad date", () => {
    const stdout: string[] = [];
    const stderr: string[] = [];

    const code = verifyAuditChainCli(["not-a-date"], {
      stdout: (msg) => stdout.push(msg),
      stderr: (msg) => stderr.push(msg),
    });

    expect(code).toBe(2);
    expect(stderr.join("\n")).toContain("Usage:");
  });

  it("supports --from/--to date ranges and caps ranges at 366 days", () => {
    const entry = appendSampleEntry("range entry");
    const date = entry.timestamp.slice(0, 10);

    const okCode = verifyAuditChainCli(["--from", date, "--to", date], {
      stdout: () => {},
      stderr: () => {},
    });
    expect(okCode).toBe(0);

    const stderr: string[] = [];
    const tooLongCode = verifyAuditChainCli(
      ["--from", "2025-01-01", "--to", "2026-01-02"],
      {
        stdout: () => {},
        stderr: (msg) => stderr.push(msg),
      },
    );
    expect(tooLongCode).toBe(2);
    expect(stderr.join("\n")).toContain("366");
  });
});
