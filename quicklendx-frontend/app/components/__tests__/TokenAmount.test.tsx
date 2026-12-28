import { render, screen } from "@testing-library/react";
import { TokenAmount } from "../TokenAmount";

it("shows grouped token units while exposing the full-precision amount accessibly", () => {
  render(
    <TokenAmount
      amount="5000000000"
      decimals={7}
      currency="USDC"
      data-testid="token-amount"
    />
  );

  expect(screen.getByTestId("token-amount")).toHaveTextContent("500 USDC");
  expect(screen.getByTestId("token-amount")).toHaveAttribute(
    "title",
    "500.0000000 USDC"
  );
  expect(screen.getByLabelText("500.0000000 USDC")).toBeInTheDocument();
});
