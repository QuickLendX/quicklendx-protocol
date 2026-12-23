/**
 * Tests for the Dispute Response Composer rules
 * (app/disputes/[id]/respond/_lib/validation.ts).
 *
 * Run with: npx jest app/disputes/[id]/respond/__tests__/validation.test.ts
 */

import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_MESSAGE_LENGTH,
  validateDisputeResponse,
  validateEvidenceFile,
  type DisputeResponseFormValues,
  type EvidenceFileLike,
} from "../_lib/validation";

const TEN_MB = 10 * 1024 * 1024;

function pdf(name = "contract.pdf", size = 1024): EvidenceFileLike {
  return { name, size, type: "application/pdf" };
}

/** A valid form for any option that needs no evidence. */
function values(
  overrides: Partial<DisputeResponseFormValues> = {}
): DisputeResponseFormValues {
  return {
    option: "agree_settle",
    message: "I agree to settle this dispute for the invoiced amount.",
    evidence: [],
    ...overrides,
  };
}

describe("validateEvidenceFile", () => {
  it.each([
    ["contract.pdf", "application/pdf"],
    ["scan.jpg", "image/jpeg"],
    ["scan.jpeg", "image/jpeg"],
    ["screenshot.png", "image/png"],
  ])("accepts %s with its MIME type", (name, type) => {
    expect(validateEvidenceFile({ name, size: 1024, type })).toBeNull();
  });

  it.each([
    ["notes.gif", "image/gif"],
    ["virus.exe", "application/octet-stream"],
    ["no-extension", "application/pdf"],
    ["invoice.pdf", "application/octet-stream"],
    ["photo.heic", "image/jpeg"],
  ])("rejects %s (%s)", (name, type) => {
    expect(validateEvidenceFile({ name, size: 1024, type })).not.toBeNull();
  });

  it("rejects an extension and MIME type from different families", () => {
    expect(
      validateEvidenceFile({ name: "trap.pdf", size: 1024, type: "image/png" })
    ).not.toBeNull();
    expect(
      validateEvidenceFile({
        name: "trap.png",
        size: 1024,
        type: "application/pdf",
      })
    ).not.toBeNull();
    expect(
      validateEvidenceFile({ name: "trap.jpg", size: 1024, type: "image/png" })
    ).not.toBeNull();
  });

  it("accepts a file of exactly 10 MB and rejects one byte more", () => {
    expect(validateEvidenceFile({ ...pdf(), size: TEN_MB })).toBeNull();
    expect(validateEvidenceFile({ ...pdf(), size: TEN_MB + 1 })).toBe(
      "Files must be 10 MB or smaller."
    );
  });

  it("rejects unreadable sizes", () => {
    expect(validateEvidenceFile({ ...pdf(), size: Number.NaN })).not.toBeNull();
    expect(validateEvidenceFile({ ...pdf(), size: -1 })).not.toBeNull();
  });

  it("matches MAX_EVIDENCE_FILE_BYTES with the spec's 10 MB", () => {
    expect(MAX_EVIDENCE_FILE_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe("validateDisputeResponse", () => {
  it("accepts a complete response without evidence", () => {
    expect(validateDisputeResponse(values())).toEqual({ ok: true });
  });

  it("requires an option to be selected", () => {
    const result = validateDisputeResponse(
      values({ option: "", message: "hello" })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.message).toContain("Select");
    }
  });

  it("requires a message for every option", () => {
    for (const option of [
      "agree_settle",
      "disagree_evidence",
      "request_info",
      "escalate",
    ] as const) {
      const result = validateDisputeResponse(values({ option, message: "" }));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.message).toContain("Enter a message");
      }
    }
  });

  it("treats a whitespace-only message as missing", () => {
    const result = validateDisputeResponse(values({ message: "   \n\t " }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.message).toContain("Enter a message");
    }
  });

  it("rejects a message longer than the limit", () => {
    const result = validateDisputeResponse(
      values({ message: "a".repeat(MAX_MESSAGE_LENGTH + 1) })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.message).toContain("2,000 characters or fewer");
    }
  });

  it("accepts a message of exactly the limit", () => {
    expect(
      validateDisputeResponse(
        values({ message: "a".repeat(MAX_MESSAGE_LENGTH) })
      )
    ).toEqual({ ok: true });
  });

  it("requires at least one evidence file for disagree_evidence", () => {
    const result = validateDisputeResponse(
      values({ option: "disagree_evidence", evidence: [] })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.evidence).toContain("Attach at least one document");
    }
  });

  it("accepts disagree_evidence with one valid evidence file", () => {
    expect(
      validateDisputeResponse(
        values({ option: "disagree_evidence", evidence: [pdf()] })
      )
    ).toEqual({ ok: true });
  });

  it("does not require evidence for the other options", () => {
    expect(
      validateDisputeResponse(values({ option: "request_info", evidence: [] }))
    ).toEqual({ ok: true });
    expect(
      validateDisputeResponse(values({ option: "escalate", evidence: [] }))
    ).toEqual({ ok: true });
  });

  it("reports every invalid evidence file, even when one is valid", () => {
    const result = validateDisputeResponse(
      values({
        option: "disagree_evidence",
        evidence: [
          pdf(),
          { name: "payload.exe", size: 5, type: "application/octet-stream" },
        ],
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.evidenceFiles).toEqual([
        "Only PDF, JPEG and PNG files are accepted.",
      ]);
    }
  });

  it("reports an oversized evidence file", () => {
    const result = validateDisputeResponse(
      values({
        option: "disagree_evidence",
        evidence: [
          { name: "big.pdf", size: TEN_MB + 1, type: "application/pdf" },
        ],
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.evidenceFiles).toEqual([
        "Files must be 10 MB or smaller.",
      ]);
    }
  });
});
