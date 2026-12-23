"use client";

import React, { useRef, useState } from "react";
import { useParams, notFound } from "next/navigation";
import Dialog from "@/app/components/Dialog";
import DeadlineCountdown from "@/app/components/DeadlineCountdown";
import { isHexId } from "../../../lib/ids";
import {
  DISPUTE_RESPONSE_OPTIONS,
  MAX_MESSAGE_LENGTH,
  MESSAGE_LABEL,
  validateDisputeResponse,
  validateEvidenceFile,
  type DisputeResponseErrors,
  type DisputeResponseOption,
  type EvidenceFileLike,
} from "./_lib/validation";

/**
 * PLACEHOLDER — the dispute read API does not expose a response deadline yet,
 * so the composer renders the deadline the spec uses as its worked example
 * (docs/ux/dispute-response-composer.md §3). Replace this constant with the
 * dispute's deadline field once the API lands.
 */
const PLACEHOLDER_DISPUTE_DEADLINE_UNIX_SECONDS = 1_777_645_800; // 2026-05-01T14:30:00Z

export default function DisputeResponsePage() {
  const params = useParams();
  const disputeId =
    typeof params?.id === "string" ? (params.id as string) : undefined;

  const [selectedOption, setSelectedOption] = useState<
    DisputeResponseOption | ""
  >("");
  const [message, setMessage] = useState("");
  const [evidence, setEvidence] = useState<EvidenceFileLike[]>([]);
  const [errors, setErrors] = useState<DisputeResponseErrors>({});
  const [showConfirmation, setShowConfirmation] = useState(false);

  // Ref to "Submit Response" button so focus returns there when modal closes
  const submitBtnRef = useRef<HTMLButtonElement>(null);

  // Reject malformed identifiers before any API call is made: dispute ids are
  // on-chain hex strings (`0x` + hex digits, see
  // `backend/src/validators/shared.ts` `hexStringSchema`). There is no
  // placeholder id: a route without a well-formed id has nothing to respond to.
  if (disputeId === undefined || !isHexId(disputeId)) {
    notFound();
  }
  const disputeIdString = disputeId as string;

  const confirmationTitleId = "dispute-confirm-title";
  const confirmationDescId = "dispute-confirm-desc";

  const handleOptionChange = (option: DisputeResponseOption) => {
    setSelectedOption(option);
    setErrors({});
  };

  const handleMessageChange = (value: string) => {
    setMessage(value);
    if (errors.message !== undefined) {
      setErrors((previous) => ({ ...previous, message: undefined }));
    }
  };

  const handleEvidenceChange = (files: FileList | null) => {
    const accepted: EvidenceFileLike[] = [];
    const rejected: string[] = [];
    Array.from(files ?? []).forEach((file) => {
      const candidate: EvidenceFileLike = {
        name: file.name,
        size: file.size,
        type: file.type,
      };
      const error = validateEvidenceFile(candidate);
      if (error === null) {
        accepted.push(candidate);
      } else {
        rejected.push(`${file.name}: ${error}`);
      }
    });
    setEvidence((previous) => [...previous, ...accepted]);
    setErrors((previous) => ({ ...previous, evidenceFiles: rejected }));
  };

  const removeEvidenceFile = (index: number) => {
    setEvidence((previous) => previous.filter((_, i) => i !== index));
  };

  const handleSubmitClick = () => {
    const result = validateDisputeResponse({
      option: selectedOption,
      message,
      evidence,
    });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setShowConfirmation(true);
  };

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">
            Respond to Dispute #{disputeIdString}
          </h1>
          <div className="mt-2 flex items-center">
            <DeadlineCountdown
              deadline={PLACEHOLDER_DISPUTE_DEADLINE_UNIX_SECONDS}
            />
          </div>
        </div>

        {/* Composer */}
        <div className="bg-white shadow sm:rounded-lg overflow-hidden">
          <div className="px-4 py-5 sm:p-6">
            <fieldset>
              <legend className="text-base font-medium text-gray-900">
                How would you like to respond?
              </legend>
              <div className="mt-4 space-y-4">
                {DISPUTE_RESPONSE_OPTIONS.map((option) => (
                  <div key={option.id} className="relative flex items-start">
                    <div className="flex items-center h-5">
                      <input
                        id={option.id}
                        name="response-option"
                        type="radio"
                        checked={selectedOption === option.id}
                        onChange={() => handleOptionChange(option.id)}
                        className="focus:ring-indigo-500 h-4 w-4 text-indigo-600 border-gray-300"
                      />
                    </div>
                    <div className="ml-3 text-sm">
                      <label
                        htmlFor={option.id}
                        className="font-medium text-gray-700 cursor-pointer"
                      >
                        {option.label}
                      </label>
                      <p className="text-gray-500">{option.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>

            {/* Conditional Fields */}
            {selectedOption && (
              <div className="mt-8 border-t border-gray-200 pt-6">
                <div className="space-y-6">
                  <div>
                    <label
                      htmlFor="message"
                      className="block text-sm font-medium text-gray-700"
                    >
                      {MESSAGE_LABEL[selectedOption]} (Anonymous)
                    </label>
                    <div className="mt-1">
                      <textarea
                        id="message"
                        name="message"
                        rows={4}
                        value={message}
                        maxLength={MAX_MESSAGE_LENGTH}
                        onChange={(event) =>
                          handleMessageChange(event.target.value)
                        }
                        aria-invalid={errors.message !== undefined}
                        aria-describedby={
                          errors.message !== undefined
                            ? "message-error"
                            : undefined
                        }
                        className="shadow-sm focus:ring-indigo-500 focus:border-indigo-500 block w-full sm:text-sm border border-gray-300 rounded-md p-2"
                        placeholder="Provide details for your response..."
                      />
                    </div>
                    {errors.message !== undefined && (
                      <p
                        id="message-error"
                        role="alert"
                        className="mt-2 text-sm text-red-600"
                      >
                        {errors.message}
                      </p>
                    )}
                  </div>

                  {(selectedOption === "disagree_evidence" ||
                    selectedOption === "escalate") && (
                    <div>
                      <div className="block text-sm font-medium text-gray-700">
                        Evidence Upload
                      </div>
                      <div className="mt-1 flex justify-center px-6 pt-5 pb-6 border-2 border-gray-300 border-dashed rounded-md">
                        <div className="space-y-1 text-center">
                          {/* Decorative upload icon — hidden from AT */}
                          <svg
                            className="mx-auto h-12 w-12 text-gray-400"
                            stroke="currentColor"
                            fill="none"
                            viewBox="0 0 48 48"
                            aria-hidden="true"
                            focusable="false"
                          >
                            <path
                              d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <div className="flex text-sm text-gray-600">
                            <label
                              htmlFor="file-upload"
                              className="relative cursor-pointer bg-white rounded-md font-medium text-indigo-600 hover:text-indigo-500 focus-within:outline-none focus-within:ring-2 focus-within:ring-offset-2 focus-within:ring-indigo-500"
                            >
                              <span>Upload a file</span>
                              <input
                                id="file-upload"
                                name="file-upload"
                                type="file"
                                className="sr-only"
                                multiple
                                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                onChange={(event) =>
                                  handleEvidenceChange(event.target.files)
                                }
                              />
                            </label>
                            <p className="pl-1">or drag and drop</p>
                          </div>
                          <p className="text-xs text-gray-500">
                            PDF, JPEG or PNG, up to 10MB per file
                          </p>
                        </div>
                      </div>

                      {evidence.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {evidence.map((file, index) => (
                            <li
                              key={`${file.name}-${index}`}
                              className="flex items-center justify-between text-sm text-gray-700"
                            >
                              <span>{file.name}</span>
                              <button
                                type="button"
                                onClick={() => removeEvidenceFile(index)}
                                aria-label={`Remove ${file.name}`}
                                className="ml-4 text-xs font-medium text-indigo-600 hover:text-indigo-500"
                              >
                                Remove
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}

                      {errors.evidence !== undefined && (
                        <p
                          id="evidence-error"
                          role="alert"
                          className="mt-2 text-sm text-red-600"
                        >
                          {errors.evidence}
                        </p>
                      )}
                      {errors.evidenceFiles !== undefined &&
                        errors.evidenceFiles.length > 0 && (
                          <ul
                            id="evidence-file-errors"
                            aria-label="Rejected files"
                            className="mt-2 space-y-1"
                          >
                            {errors.evidenceFiles.map((error) => (
                              <li
                                key={error}
                                role="alert"
                                className="text-sm text-red-600"
                              >
                                {error}
                              </li>
                            ))}
                          </ul>
                        )}
                    </div>
                  )}

                  <div className="p-4 bg-blue-50 rounded-md">
                    <div className="flex">
                      <div className="flex-shrink-0">
                        {/* Decorative info icon — hidden from AT */}
                        <svg
                          className="h-5 w-5 text-blue-400"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                          aria-hidden="true"
                          focusable="false"
                        >
                          <path
                            fillRule="evenodd"
                            d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </div>
                      <div className="ml-3">
                        <p className="text-sm text-blue-700">
                          Your response and files will be visible to the
                          investor anonymously. Do not include PII.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="px-4 py-4 sm:px-6 bg-gray-50 text-right">
            <button
              ref={submitBtnRef}
              disabled={!selectedOption}
              onClick={handleSubmitClick}
              className="inline-flex justify-center py-2 px-4 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              Submit Response
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog — SC 4.1.2, SC 2.4.3, SC 2.1.1 */}
      <Dialog
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        triggerRef={submitBtnRef}
        role="alertdialog"
        labelId={confirmationTitleId}
        descriptionId={confirmationDescId}
        dismissible={true}
        panelClassName="top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg mx-4 sm:mx-0 bg-white rounded-lg shadow-xl p-6"
      >
        <div>
          <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-full bg-amber-100">
            {/* Decorative warning icon — hidden from AT */}
            <svg
              className="h-6 w-6 text-amber-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
              focusable="false"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <div className="mt-3 text-center sm:mt-5">
            <h3
              id={confirmationTitleId}
              className="text-lg leading-6 font-medium text-gray-900"
            >
              Confirm Response Submission?
            </h3>
            <div id={confirmationDescId} className="mt-2 text-sm text-gray-500">
              <p>
                You are about to submit your response:{" "}
                <strong>
                  {
                    DISPUTE_RESPONSE_OPTIONS.find(
                      (option) => option.id === selectedOption
                    )?.label
                  }
                </strong>
                .
              </p>
              {evidence.length > 0 && (
                <p className="mt-2">
                  Documents: {evidence.map((file) => file.name).join(", ")}
                </p>
              )}
              <p className="mt-2">
                Once submitted, this response is immutable and will be logged
                on-chain. It will be visible to the investor anonymously.
              </p>
            </div>
          </div>
        </div>
        <div className="mt-5 sm:mt-6 sm:grid sm:grid-cols-2 sm:gap-3 sm:grid-flow-row-dense">
          <button
            onClick={() => setShowConfirmation(false)}
            className="w-full inline-flex justify-center rounded-md border border-transparent shadow-sm px-4 py-2 bg-indigo-600 text-base font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 sm:col-start-2 sm:text-sm"
          >
            Confirm &amp; Send
          </button>
          <button
            onClick={() => setShowConfirmation(false)}
            className="mt-3 w-full inline-flex justify-center rounded-md border border-gray-300 shadow-sm px-4 py-2 bg-white text-base font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 sm:mt-0 sm:col-start-1 sm:text-sm"
          >
            Cancel
          </button>
        </div>
      </Dialog>
    </div>
  );
}
