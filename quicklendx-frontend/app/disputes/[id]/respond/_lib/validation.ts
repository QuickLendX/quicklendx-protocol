/**
 * validation.ts: rules for the Dispute Response Composer
 * (app/disputes/[id]/respond/page.tsx). Pure functions only, so every rule is
 * testable without rendering anything.
 *
 * Where each rule comes from:
 *  - docs/ux/dispute-response-composer.md §1: every response option requires a
 *    message (settlement message, detailed explanation, question for the
 *    investor, or reason for escalation).
 *  - docs/ux/dispute-response-composer.md §4: evidence is limited to PDF, JPEG
 *    and PNG files of at most 10 MB each. The type is checked by MIME type and
 *    by file-name extension, and both must agree, so a file whose headers or
 *    extension lie is rejected.
 *  - docs/ux/dispute-response-composer.md §3 / docs/ux/defaults-spec.md: the
 *    deadline display itself is delegated to DeadlineCountdown.
 *
 * Submission stays local for now: the backend has no dispute-response write
 * endpoint yet, so nothing here builds a request payload.
 */

/** The four intents the composer offers, keyed like the UX spec's radio set. */
export type DisputeResponseOption =
  | "agree_settle"
  | "disagree_evidence"
  | "request_info"
  | "escalate";

export const DISPUTE_RESPONSE_OPTIONS: ReadonlyArray<{
  id: DisputeResponseOption;
  label: string;
  description: string;
}> = [
  {
    id: "agree_settle",
    label: "Agree & Settle",
    description: "Closes the dispute and triggers a refund.",
  },
  {
    id: "disagree_evidence",
    label: "Disagree & Provide Evidence",
    description: "Submit documents to support your case.",
  },
  {
    id: "request_info",
    label: "Request More Information",
    description: "Ask the investor for clarification.",
  },
  {
    id: "escalate",
    label: "Escalate to Mediator",
    description: "Request a neutral third-party review.",
  },
];

/** Label of the message field each option expands, per the spec's field table. */
export const MESSAGE_LABEL: Record<DisputeResponseOption, string> = {
  agree_settle: "Settlement Message",
  disagree_evidence: "Detailed Explanation",
  request_info: "Question for Investor",
  escalate: "Reason for Escalation",
};

/** Structural stand-in for a File; the page maps File -> this so tests need no DOM. */
export interface EvidenceFileLike {
  name: string;
  /** Size in bytes. */
  size: number;
  /** MIME type, e.g. `application/pdf`. */
  type: string;
}

export interface DisputeResponseFormValues {
  option: DisputeResponseOption | "";
  message: string;
  evidence: readonly EvidenceFileLike[];
}

export interface DisputeResponseErrors {
  /** Shown next to the message textarea. */
  message?: string;
  /** Shown next to the evidence upload zone. */
  evidence?: string;
  /** One accessible message per rejected file, e.g. `notes.pdf: ...`. */
  evidenceFiles?: string[];
}

export type DisputeResponseValidation =
  | { ok: true }
  | { ok: false; errors: DisputeResponseErrors };

/** Max characters of the response message. */
export const MAX_MESSAGE_LENGTH = 2_000;

/** Spec §4: at most 10 MB per evidence file. */
export const MAX_EVIDENCE_FILE_BYTES = 10 * 1024 * 1024;

/** Extensions accepted by the upload zone, leading dot included. */
export const ALLOWED_EVIDENCE_EXTENSIONS = [
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
] as const;

/** MIME types accepted by the upload zone. */
export const ALLOWED_EVIDENCE_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
] as const;

const EXTENSION_PATTERN = /\.[^.]+$/;

/**
 * Validate a single evidence file.
 *
 * Returns `null` when the file may be attached, otherwise a message suitable
 * for display next to the upload zone.
 */
export function validateEvidenceFile(file: EvidenceFileLike): string | null {
  const extension = (
    file.name.match(EXTENSION_PATTERN)?.[0] ?? ""
  ).toLowerCase();
  const type = file.type.trim().toLowerCase();

  if (
    !(ALLOWED_EVIDENCE_EXTENSIONS as readonly string[]).includes(extension) ||
    !(ALLOWED_EVIDENCE_MIME_TYPES as readonly string[]).includes(type)
  ) {
    return "Only PDF, JPEG and PNG files are accepted.";
  }

  // A `.jpg`/`.jpeg` extension must not carry a PNG (or PDF) MIME type, and
  // vice versa: both signals must point at the same family.
  const extFamily =
    extension === ".pdf"
      ? "application/pdf"
      : extension === ".png"
        ? "image/png"
        : "image/jpeg";
  if (type !== extFamily) {
    return "The file's extension and type do not match.";
  }

  if (!Number.isFinite(file.size) || file.size < 0) {
    return "The file's size could not be read.";
  }
  if (file.size > MAX_EVIDENCE_FILE_BYTES) {
    return "Files must be 10 MB or smaller.";
  }
  return null;
}

/**
 * Validate the whole composer form. Message rules apply to every option; the
 * evidence rules apply to whatever files are attached, and at least one valid
 * file is required for `disagree_evidence`.
 */
export function validateDisputeResponse(
  values: DisputeResponseFormValues
): DisputeResponseValidation {
  const errors: DisputeResponseErrors = {};

  if (values.option === "") {
    errors.message = "Select how you would like to respond first.";
    return { ok: false, errors };
  }

  const message = values.message.trim();
  if (message.length === 0) {
    errors.message = "Enter a message for the investor.";
  } else if (message.length > MAX_MESSAGE_LENGTH) {
    errors.message = `The message must be ${MAX_MESSAGE_LENGTH.toLocaleString(
      "en-US"
    )} characters or fewer.`;
  }

  const fileErrors = values.evidence
    .map((file) => validateEvidenceFile(file))
    .filter((error): error is string => error !== null);
  if (fileErrors.length > 0) {
    errors.evidenceFiles = fileErrors;
  }

  if (values.option === "disagree_evidence" && values.evidence.length === 0) {
    errors.evidence = "Attach at least one document to support your case.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true };
}
