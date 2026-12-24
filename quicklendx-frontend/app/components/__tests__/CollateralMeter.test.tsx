import React from "react";
import { render, screen } from "@testing-library/react";
import { CollateralMeter } from "../CollateralMeter";
import { expectNoA11yViolations } from "../../../tests/a11y";

describe("CollateralMeter", () => {
  it("has no accessibility violations in healthy live state", async () => {
    const { container } = render(<CollateralMeter ratio={140} isLive={true} />);

    expect(screen.getByRole("meter")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations in caution state", async () => {
    const { container } = render(
      <CollateralMeter ratio={115} isLive={false} />
    );

    expect(screen.getByRole("meter")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations in at-risk state", async () => {
    const { container } = render(<CollateralMeter ratio={105} isLive={true} />);

    expect(screen.getByRole("meter")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations in critical state", async () => {
    const { container } = render(<CollateralMeter ratio={95} isLive={false} />);

    expect(screen.getByRole("meter")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});
