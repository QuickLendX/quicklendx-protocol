import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog } from "../Dialog";
import { expectNoA11yViolations } from "../../../tests/a11y";

describe("Dialog", () => {
  it("renders nothing and has no accessibility violations when closed", async () => {
    const { baseElement } = render(
      <Dialog isOpen={false} onClose={jest.fn()} labelId="closed-title">
        <h2 id="closed-title">Closed dialog</h2>
      </Dialog>
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await expectNoA11yViolations(baseElement);
  });

  it("has no accessibility violations when open as a dialog", async () => {
    const onClose = jest.fn();
    const { baseElement } = render(
      <Dialog
        isOpen={true}
        onClose={onClose}
        labelId="dialog-title"
        descriptionId="dialog-desc"
      >
        <h2 id="dialog-title">Invoice details</h2>
        <p id="dialog-desc">Review the invoice terms before continuing.</p>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </Dialog>
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await expectNoA11yViolations(baseElement);
  });

  it("has no accessibility violations when open as a non-dismissible alertdialog", async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const { baseElement } = render(
      <Dialog
        isOpen={true}
        onClose={onClose}
        role="alertdialog"
        dismissible={false}
        labelId="alert-title"
        descriptionId="alert-desc"
      >
        <h2 id="alert-title">Confirm irreversible action</h2>
        <p id="alert-desc">This action cannot be undone.</p>
        <button type="button" onClick={onClose}>
          Confirm
        </button>
      </Dialog>
    );

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await expectNoA11yViolations(baseElement);
  });
});
