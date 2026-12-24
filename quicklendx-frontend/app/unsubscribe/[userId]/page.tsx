"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { unsubscribeFromEmails } from "@/app/settings/notifications/_lib/data";

type UnsubscribeStatus =
  | "ready"
  | "submitting"
  | "success"
  | "invalid"
  | "error";

function isInvalidTokenError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "INVALID_UNSUBSCRIBE_TOKEN"
  );
}

export default function UnsubscribePage() {
  const params = useParams<{ userId: string }>();
  const searchParams = useSearchParams();
  const userId = params?.userId;
  const token = searchParams.get("token");
  const [status, setStatus] = useState<UnsubscribeStatus>(
    token ? "ready" : "invalid"
  );
  const [message, setMessage] = useState<string | null>(null);

  const handleUnsubscribe = async () => {
    if (!userId || !token || status === "submitting") {
      setStatus("invalid");
      return;
    }

    setStatus("submitting");
    setMessage(null);
    try {
      const result = await unsubscribeFromEmails(userId, token);
      setMessage(result.message);
      setStatus("success");
    } catch (error) {
      if (isInvalidTokenError(error)) {
        setStatus("invalid");
      } else {
        setMessage(
          error instanceof Error && error.message
            ? error.message
            : "Unable to unsubscribe right now. Please try again."
        );
        setStatus("error");
      }
    }
  };

  return (
    <main className="mx-auto max-w-xl px-4 py-16 sm:px-6">
      <section
        aria-labelledby="unsubscribe-title"
        className="rounded-xl border border-gray-200 bg-white p-8 shadow-sm"
      >
        <h1
          id="unsubscribe-title"
          className="text-2xl font-bold text-gray-900"
        >
          Email notification preferences
        </h1>

        {status === "ready" && (
          <>
            <p className="mt-4 text-sm text-gray-600">
              Confirm that you want to stop receiving email notifications.
            </p>
            <button
              type="button"
              onClick={() => void handleUnsubscribe()}
              className="mt-6 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Unsubscribe from emails
            </button>
          </>
        )}

        {status === "submitting" && (
          <p role="status" className="mt-4 text-sm text-gray-600">
            Updating your email preferences…
          </p>
        )}

        {status === "success" && (
          <div role="status" className="mt-4 text-sm text-green-800">
            <p>{message}</p>
            <Link
              href="/settings/notifications"
              className="mt-4 inline-block font-semibold text-blue-700 underline"
            >
              Manage notification settings
            </Link>
          </div>
        )}

        {status === "invalid" && (
          <div role="alert" className="mt-4 text-sm text-red-700">
            <p>This unsubscribe link is invalid or has expired.</p>
            <Link
              href="/settings/notifications"
              className="mt-4 inline-block font-semibold text-blue-700 underline"
            >
              Manage notification settings
            </Link>
          </div>
        )}

        {status === "error" && (
          <div role="alert" className="mt-4 text-sm text-red-700">
            <p>{message}</p>
            <Link
              href="/settings/notifications"
              className="mt-4 inline-block font-semibold text-blue-700 underline"
            >
              Manage notification settings
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
