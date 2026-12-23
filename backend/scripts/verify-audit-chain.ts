import path from "node:path";
import { parseArgs } from "node:util";
import { auditService } from "../src/services/auditService";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;

export interface VerifyChainResult {
  ok: boolean;
  brokenAt?: number;
}

export interface VerifyAuditChainDeps {
  verifyChain?: (date: string) => VerifyChainResult;
  stdout?: (message: string) => void;
  stderr?: (message: string) => void;
}

function getUsageLines(): string[] {
  return [
    "Usage:",
    "  npm run audit:verify -- <YYYY-MM-DD>",
    "  npm run audit:verify -- --from <YYYY-MM-DD> --to <YYYY-MM-DD>",
    "",
    "Examples:",
    "  npm run audit:verify -- 2026-04-25",
    "  npm run audit:verify -- --from 2026-04-01 --to 2026-04-25",
    "",
    `Verifies the integrity of the audit log hash chain (ranges capped at ${MAX_RANGE_DAYS} days).`,
    "Exit codes: 0 (valid), 1 (broken chain), 2 (usage error).",
  ];
}

function printUsage(write: (message: string) => void): void {
  for (const line of getUsageLines()) {
    write(line);
  }
}

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function expandDateRange(from: string, to: string): string[] {
  const dates: string[] = [];
  const current = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);

  while (current.getTime() <= end.getTime()) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
}

export function verifyAuditChainCli(
  argv: string[],
  deps: VerifyAuditChainDeps = {},
): number {
  const verifyChain = deps.verifyChain ?? ((date: string) => auditService.verifyChain(date));
  const stdout = deps.stdout ?? ((msg: string) => console.log(msg));
  const stderr = deps.stderr ?? ((msg: string) => console.error(msg));

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        from: { type: "string" },
        to: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    stderr(`Error: ${error instanceof Error ? error.message : String(error)}`);
    stderr("");
    printUsage(stderr);
    return 2;
  }

  const values = parsed.values as { from?: string; to?: string; help?: boolean };
  const positionals = parsed.positionals;

  if (values.help) {
    printUsage(stdout);
    return 0;
  }

  const hasFrom = values.from !== undefined;
  const hasTo = values.to !== undefined;
  let dates: string[];

  if (hasFrom || hasTo) {
    if (positionals.length > 0) {
      stderr("Error: Provide either a single date or --from/--to, not both.");
      stderr("");
      printUsage(stderr);
      return 2;
    }
    if (!hasFrom || !hasTo) {
      stderr("Error: Both --from and --to are required when specifying a range.");
      stderr("");
      printUsage(stderr);
      return 2;
    }
    const from = values.from as string;
    const to = values.to as string;
    if (!isValidDate(from) || !isValidDate(to)) {
      stderr("Error: Invalid date format. Expected YYYY-MM-DD.");
      stderr("");
      printUsage(stderr);
      return 2;
    }
    if (from > to) {
      stderr("Error: --from date must be on or before --to date.");
      stderr("");
      printUsage(stderr);
      return 2;
    }
    dates = expandDateRange(from, to);
    if (dates.length > MAX_RANGE_DAYS) {
      stderr(`Error: Date range exceeds maximum of ${MAX_RANGE_DAYS} days.`);
      stderr("");
      printUsage(stderr);
      return 2;
    }
  } else {
    if (positionals.length !== 1) {
      stderr("Error: Missing or invalid date argument.");
      stderr("");
      printUsage(stderr);
      return 2;
    }
    const dateArg = positionals[0];
    if (!isValidDate(dateArg)) {
      stderr(`Error: Invalid date "${dateArg}". Expected YYYY-MM-DD.`);
      stderr("");
      printUsage(stderr);
      return 2;
    }
    dates = [dateArg];
  }

  let hasFailure = false;

  for (const date of dates) {
    stdout(`Verifying audit chain for ${date}...`);
    const result = verifyChain(date);

    if (result.ok) {
      stdout(`Success: Audit chain for ${date} is valid.`);
    } else {
      hasFailure = true;
      stderr(
        `Failure: Audit chain for ${date} is broken at line ${result.brokenAt ?? "unknown"}.`,
      );
    }
  }

  return hasFailure ? 1 : 0;
}

if (
  process.argv[1] &&
  ["verify-audit-chain.ts", "verify-audit-chain.js"].includes(
    path.basename(process.argv[1]),
  )
) {
  process.exitCode = verifyAuditChainCli(process.argv.slice(2));
}
