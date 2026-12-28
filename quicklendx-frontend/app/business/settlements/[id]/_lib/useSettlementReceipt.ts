"use client";

import { useCallback, useEffect, useState } from "react";
import { getInvoice, getSettlement } from "./data";
import { toReceiptViewModel, type ReceiptViewModel } from "./view-model";

export type SettlementReceiptState =
  | { status: "idle" | "loading" }
  | { status: "not-found" | "unauthorized" }
  | { status: "error"; message: string }
  | { status: "ready"; viewModel: ReceiptViewModel };

interface ReceiptError extends Error {
  code?: string;
  context?: { additionalData?: { status?: number } };
  response?: { status?: number };
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as ReceiptError;
  return (
    value.name === "BusinessLogicError" ||
    value.code === "NOT_FOUND" ||
    value.context?.additionalData?.status === 404 ||
    value.response?.status === 404 ||
    value.message?.toLowerCase().includes("not found") === true
  );
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "Failed to load settlement receipt";
}

export function useSettlementReceipt(
  id: string | null,
  address?: string
): SettlementReceiptState & { retry: () => void } {
  const [state, setState] = useState<SettlementReceiptState>({
    status: "idle",
  });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((current) => current + 1), []);

  useEffect(() => {
    if (!id || !address) {
      setState({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    setState({ status: "loading" });

    const loadReceipt = async () => {
      try {
        const settlement = await getSettlement(id, controller.signal);
        const invoice = await getInvoice(
          settlement.invoice_id,
          controller.signal
        );
        if (controller.signal.aborted) return;

        const viewModel = toReceiptViewModel(settlement, invoice);
        const authorized = [
          viewModel.invoice.business,
          viewModel.payer,
          viewModel.recipient,
        ].includes(address);
        setState(
          authorized
            ? { status: "ready", viewModel }
            : { status: "unauthorized" }
        );
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        if (isNotFound(error)) {
          setState({ status: "not-found" });
        } else {
          setState({
            status: "error",
            message: getErrorMessage(error),
          });
        }
      }
    };

    void loadReceipt();
    return () => controller.abort();
  }, [address, attempt, id]);

  return { ...state, retry };
}
