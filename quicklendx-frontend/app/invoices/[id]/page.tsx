"use client";

import { notFound, useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getInvoice } from "@/app/lib/api/endpoints";
import { isHexId } from "@/app/lib/ids";
import { useWallet } from "@/app/lib/wallet/WalletProvider";

export default function EmailInvoiceRedirectPage() {
  const params = useParams<{ id: string }>();
  const invoiceId = params?.id;
  const validInvoiceId = isHexId(invoiceId);
  const router = useRouter();
  const { address, state } = useWallet();
  const [invoiceBusiness, setInvoiceBusiness] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isHexId(invoiceId)) return;
    let active = true;

    getInvoice(invoiceId)
      .then((invoice) => {
        if (active) setInvoiceBusiness(invoice.business);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(
          cause instanceof Error && cause.message
            ? cause.message
            : "Unable to load this invoice."
        );
      });

    return () => {
      active = false;
    };
  }, [invoiceId]);

  useEffect(() => {
    if (
      !isHexId(invoiceId) ||
      invoiceBusiness === null ||
      state === "CONNECTING" ||
      state === "DISCONNECTING"
    ) {
      return;
    }

    const isBusiness =
      state === "CONNECTED" &&
      Boolean(address?.trim()) &&
      address?.trim() === invoiceBusiness.trim();
    router.replace(
      isBusiness
        ? `/business/invoices/${encodeURIComponent(invoiceId)}`
        : `/invest/invoices/${encodeURIComponent(invoiceId)}`
    );
  }, [address, invoiceBusiness, invoiceId, router, state]);

  if (!validInvoiceId) {
    notFound();
  }

  if (error) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div
          role="alert"
          className="rounded-lg bg-red-50 p-4 text-sm text-red-800"
        >
          Unable to open this invoice: {error}
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <p role="status" className="text-sm text-gray-600">
        Opening invoice…
      </p>
    </main>
  );
}
