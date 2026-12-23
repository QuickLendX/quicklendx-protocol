import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import DisputeResponsePage from "../page";

let mockParams: Record<string, string | undefined> = {
  id: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
};
const mockNotFound = jest.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

jest.mock("next/navigation", () => ({
  useParams: () => mockParams,
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
  }),
  usePathname: () => "/disputes/0x1234/respond",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => mockNotFound(),
}));

const VALID_ID =
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";

/** jsdom File whose `size` is pinned without allocating real bytes. */
function makeFile(name: string, type: string, size = 128): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function selectOption(label: string) {
  fireEvent.click(screen.getByLabelText(label));
}

function setMessage(value: string) {
  fireEvent.change(
    screen.getByLabelText(/Message|Explanation|Question|Reason/),
    {
      target: { value },
    }
  );
}

describe("DisputeResponsePage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { id: VALID_ID };
  });

  it("renders page with valid hex dispute ID", () => {
    render(<DisputeResponsePage />);

    expect(
      screen.getByText(`Respond to Dispute #${mockParams.id}`)
    ).toBeInTheDocument();
    expect(
      screen.getByText("How would you like to respond?")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Agree & Settle")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Disagree & Provide Evidence")
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Request More Information")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Escalate to Mediator")).toBeInTheDocument();
  });

  it("renders the deadline as an exact UTC timestamp", () => {
    render(<DisputeResponsePage />);

    expect(screen.getByText(/May 1, 2026, 14:30 UTC/)).toBeInTheDocument();
  });

  it("calls notFound() when dispute ID is not a valid hex string", () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    mockParams = { id: "invalid-id" };

    expect(() => render(<DisputeResponsePage />)).toThrow("NEXT_NOT_FOUND");
    expect(mockNotFound).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("calls notFound() when dispute ID is undefined instead of inventing one", () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    mockParams = { id: undefined };

    expect(() => render(<DisputeResponsePage />)).toThrow("NEXT_NOT_FOUND");
    expect(mockNotFound).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("DSP-");
    errorSpy.mockRestore();
  });

  it("blocks submit until an option is selected and shows the required message error", () => {
    render(<DisputeResponsePage />);

    const submitButton = screen.getByRole("button", {
      name: "Submit Response",
    });
    expect(submitButton).toBeDisabled();

    selectOption("Agree & Settle");
    expect(submitButton).not.toBeDisabled();

    // No message yet: submitting must be blocked and explain why.
    fireEvent.click(submitButton);
    expect(
      screen.queryByText("Confirm Response Submission?")
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Enter a message for the investor.")
    ).toBeInTheDocument();

    setMessage("I agree to settle this dispute.");
    fireEvent.click(submitButton);

    expect(
      screen.getByText("Confirm Response Submission?")
    ).toBeInTheDocument();
  });

  it("shows the per-option message field and the privacy warning", () => {
    render(<DisputeResponsePage />);

    selectOption("Disagree & Provide Evidence");
    expect(
      screen.getByLabelText("Detailed Explanation (Anonymous)")
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your response and files will be visible to the investor anonymously. Do not include PII."
      )
    ).toBeInTheDocument();

    selectOption("Request More Information");
    expect(
      screen.getByLabelText("Question for Investor (Anonymous)")
    ).toBeInTheDocument();
  });

  it("requires evidence for disagree_evidence", () => {
    render(<DisputeResponsePage />);

    selectOption("Disagree & Provide Evidence");
    setMessage("The invoice was already paid; see attached receipt.");
    fireEvent.click(screen.getByRole("button", { name: "Submit Response" }));

    expect(
      screen.getByText("Attach at least one document to support your case.")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Confirm Response Submission?")
    ).not.toBeInTheDocument();
  });

  it("accepts valid evidence files and rejects wrong-type and oversized files", () => {
    render(<DisputeResponsePage />);

    selectOption("Disagree & Provide Evidence");
    setMessage("The invoice was already paid; see attached receipt.");

    const upload = screen.getByLabelText("Upload a file");
    fireEvent.change(upload, {
      target: {
        files: [
          makeFile("receipt.pdf", "application/pdf"),
          makeFile("payload.exe", "application/octet-stream"),
          makeFile("scan.pdf", "application/pdf", 10 * 1024 * 1024 + 1),
        ],
      },
    });

    // The valid file is attached and removable; the two invalid ones are not.
    expect(screen.getByText("receipt.pdf")).toBeInTheDocument();
    expect(screen.queryByText("payload.exe")).not.toBeInTheDocument();
    expect(screen.queryByText("scan.pdf")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "payload.exe: Only PDF, JPEG and PNG files are accepted."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText("scan.pdf: Files must be 10 MB or smaller.")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Submit Response" }));
    expect(
      screen.getByText("Confirm Response Submission?")
    ).toBeInTheDocument();
    expect(screen.getByText(/Documents: receipt\.pdf/)).toBeInTheDocument();

    // Removing the only evidence file re-blocks submission.
    fireEvent.click(screen.getByRole("button", { name: "Remove receipt.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit Response" }));
    expect(
      screen.getByText("Attach at least one document to support your case.")
    ).toBeInTheDocument();
  });

  it("opens confirmation dialog when the form is valid and lists the response", () => {
    render(<DisputeResponsePage />);

    const submitButton = screen.getByRole("button", {
      name: "Submit Response",
    });
    selectOption("Agree & Settle");
    setMessage("I agree to settle this dispute.");
    fireEvent.click(submitButton);

    expect(
      screen.getByText("Confirm Response Submission?")
    ).toBeInTheDocument();
    expect(
      screen.getByText(/You are about to submit your response:/)
    ).toBeInTheDocument();

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    fireEvent.click(cancelButton);

    expect(
      screen.queryByText("Confirm Response Submission?")
    ).not.toBeInTheDocument();
  });
});
