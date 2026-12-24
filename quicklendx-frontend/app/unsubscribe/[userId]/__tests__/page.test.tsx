import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import UnsubscribePage from "../page";
import { unsubscribeFromEmails } from "@/app/settings/notifications/_lib/data";

let mockUserId = "user-id";
let mockToken: string | null = "signed-token";

jest.mock("next/navigation", () => ({
  useParams: () => ({ userId: mockUserId }),
  useSearchParams: () =>
    new URLSearchParams(mockToken ? `token=${mockToken}` : ""),
}));

jest.mock("@/app/settings/notifications/_lib/data", () => ({
  unsubscribeFromEmails: jest.fn(),
}));

const mockUnsubscribe = jest.mocked(unsubscribeFromEmails);

describe("UnsubscribePage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUserId = "user-id";
    mockToken = "signed-token";
    mockUnsubscribe.mockResolvedValue({
      success: true,
      email_enabled: false,
      message: "Successfully unsubscribed from email notifications",
    });
  });

  it("waits for explicit confirmation before unsubscribing", async () => {
    render(<UnsubscribePage />);

    expect(mockUnsubscribe).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Unsubscribe from emails" })
    );

    await waitFor(() =>
      expect(mockUnsubscribe).toHaveBeenCalledWith("user-id", "signed-token")
    );
    expect(
      await screen.findByText(
        "Successfully unsubscribed from email notifications"
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Manage notification settings" })
    ).toHaveAttribute("href", "/settings/notifications");
  });

  it("shows an invalid-link message for an invalid unsubscribe token", async () => {
    mockUnsubscribe.mockRejectedValue(
      Object.assign(new Error("Invalid token"), {
        status: 403,
        code: "INVALID_UNSUBSCRIBE_TOKEN",
      })
    );

    render(<UnsubscribePage />);
    fireEvent.click(
      screen.getByRole("button", { name: "Unsubscribe from emails" })
    );

    expect(
      await screen.findByText(
        "This unsubscribe link is invalid or has expired."
      )
    ).toBeInTheDocument();
  });

  it("shows an error state when the request fails for another reason", async () => {
    mockUnsubscribe.mockRejectedValue(new Error("Service unavailable"));

    render(<UnsubscribePage />);
    fireEvent.click(
      screen.getByRole("button", { name: "Unsubscribe from emails" })
    );

    expect(await screen.findByText("Service unavailable")).toBeInTheDocument();
  });
});
