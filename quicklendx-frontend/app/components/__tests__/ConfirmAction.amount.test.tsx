import { render, screen } from "@testing-library/react";
import { ConfirmAction } from "../ConfirmAction";

jest.mock("react-hot-toast", () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

it("calculates token fee rows exactly for values above Number precision", () => {
  render(
    <ConfirmAction
      isOpen
      onClose={jest.fn()}
      onConfirm={jest.fn().mockResolvedValue(undefined)}
      invoiceId="INV-001"
      bidId="BID-001"
      lockedAmountXlm="9007199254740993"
      lockUntilDate={new Date("2026-12-31T00:00:00Z")}
      fees={[
        {
          label: "Network fee",
          amount: "0.0000001",
          isEstimate: false,
        },
      ]}
      collateralisationRatio={1.15}
      stellarExplorerUrl="https://stellar.expert/explorer/testnet/account/GTEST"
    />
  );

  expect(screen.getAllByText("9,007,199,254,740,993.0000000 XLM")).toHaveLength(
    2
  );
  expect(screen.getByText("0.0000001 XLM")).toBeInTheDocument();
  expect(
    screen.getByText("9,007,199,254,740,992.9999999 XLM")
  ).toBeInTheDocument();
});
