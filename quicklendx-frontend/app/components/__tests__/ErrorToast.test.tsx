import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Providers } from "../../providers";
import { ErrorToast, ErrorToastManager } from "../ErrorToast";
import {
  AppError,
  ErrorCategory,
  ErrorSeverity,
  NetworkError,
} from "../../lib/errors";
import { expectNoA11yViolations } from "../../../tests/a11y";

describe("ErrorToast", () => {
  const manager = ErrorToastManager.getInstance();

  afterEach(() => {
    act(() => {
      manager.dismissAll();
    });
    jest.clearAllMocks();
  });

  it("renders a retry action and runs the retry callback", async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn().mockResolvedValue(undefined);

    render(<Providers>{null}</Providers>);

    act(() => {
      manager.showError(new NetworkError("x"), { onRetry });
    });

    const retryButton = await screen.findByRole("button", { name: "Retry" });

    await user.click(retryButton);

    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
  });

  it("does not render a retry action without an onRetry callback", async () => {
    render(<Providers>{null}</Providers>);

    act(() => {
      manager.showError(new NetworkError("x"));
    });

    expect(await screen.findByText("x")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry" })
    ).not.toBeInTheDocument();
  });

  it("shows a new toast when the retry rejects", async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn().mockRejectedValue(new Error("boom"));

    render(<Providers>{null}</Providers>);

    act(() => {
      manager.showError(new NetworkError("x"), { onRetry });
    });

    const retryButton = await screen.findByRole("button", { name: "Retry" });
    await user.click(retryButton);

    expect(await screen.findByText("boom")).toBeInTheDocument();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("does not show the fake 'Retrying operation...' success toast", async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn().mockResolvedValue(undefined);

    render(<Providers>{null}</Providers>);

    act(() => {
      manager.showError(new NetworkError("x"), { onRetry });
    });

    await user.click(await screen.findByRole("button", { name: "Retry" }));

    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Retrying operation...")).not.toBeInTheDocument();
  });

  it("generates unique toast IDs without Node crypto module", async () => {
    render(<Providers>{null}</Providers>);

    const toastIds = new Set<string>();

    // Generate multiple toasts and collect their IDs (synchronously)
    act(() => {
      for (let i = 0; i < 5; i++) {
        const toastId = manager.showError(new NetworkError(`error-${i}`));
        toastIds.add(toastId);
      }
    });

    // Verify uniqueness: 5 distinct IDs
    expect(toastIds.size).toBe(5);

    // Verify all IDs start with 'error-' prefix and are properly formatted
    toastIds.forEach((id) => {
      expect(typeof id).toBe("string");
      expect(id).toMatch(/^error-/);
      expect(id.length).toBeGreaterThan(6); // At least 'error-' + some ID
    });

    // Cleanup
    act(() => {
      manager.dismissAll();
    });
  });
});
