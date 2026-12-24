"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

export interface CopyButtonProps {
  /** Full value to copy to the clipboard. */
  value: string;
  /** Accessible label for the copy button. */
  label?: string;
  /** Optional className override for spacing/styling. */
  className?: string;
}

/**
 * CopyButton — copies a value to the clipboard with visual check feedback,
 * live-region announcement, and error handling.
 */
export const CopyButton: React.FC<CopyButtonProps> = ({
  value,
  label = "Copy full address to clipboard",
  className = "",
}) => {
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      try {
        if (!navigator.clipboard?.writeText) {
          throw new Error("Clipboard API not available");
        }
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setErrorMessage(null);
        if (liveRef.current) {
          liveRef.current.textContent = "Copied!";
        }
        if (timeoutRef.current !== null) {
          clearTimeout(timeoutRef.current);
        }
        timeoutRef.current = setTimeout(() => {
          setCopied(false);
          if (liveRef.current) {
            liveRef.current.textContent = "";
          }
          timeoutRef.current = null;
        }, 2000);
      } catch {
        const message = "Couldn't copy, select the address manually";
        setErrorMessage(message);
        if (liveRef.current) {
          liveRef.current.textContent = message;
        }
        if (timeoutRef.current !== null) {
          clearTimeout(timeoutRef.current);
        }
        timeoutRef.current = setTimeout(() => {
          setErrorMessage(null);
          if (liveRef.current) {
            liveRef.current.textContent = "";
          }
          timeoutRef.current = null;
        }, 3000);
      }
    },
    [value]
  );

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? "Copied!" : label}
        title={copied ? "Copied!" : label}
        className={`ml-1 inline-flex items-center text-neutral-500 hover:text-neutral-900 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] rounded p-0.5 ${className}`}
      >
        {copied ? (
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3 8l4 4 6-6"
              stroke="#10B981"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="5"
              y="5"
              width="8"
              height="8"
              rx="1"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M3 11V3h8"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        )}
      </button>
      {copied && (
        <span
          aria-hidden="true"
          className="ml-1 text-xs font-sans font-medium text-[#10B981]"
        >
          Copied
        </span>
      )}
      <span
        ref={liveRef}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      />
      {errorMessage && (
        <div
          role="alert"
          className="absolute bottom-full left-1/2 z-50 mb-2 -translate-x-1/2 whitespace-nowrap rounded bg-red-900 px-2 py-1 text-xs text-white shadow-lg"
        >
          {errorMessage}
        </div>
      )}
    </span>
  );
};

export default CopyButton;
