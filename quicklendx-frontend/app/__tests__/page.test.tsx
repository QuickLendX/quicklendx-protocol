import React from "react";
import { render, screen } from "@testing-library/react";
import Home from "../page";

jest.mock("next/image", () => ({
  __esModule: true,
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => <img {...props} />,
}));

describe("Landing page", () => {
  it("renders business and investor CTAs to the expected routes", () => {
    render(<Home />);

    expect(screen.getByRole("link", { name: "Start as business" })).toHaveAttribute(
      "href",
      "/business/invoices"
    );
    expect(screen.getByRole("link", { name: "Upload invoice" })).toHaveAttribute(
      "href",
      "/business/invoices"
    );
    expect(screen.getByRole("link", { name: "Explore investing" })).toHaveAttribute(
      "href",
      "/invest"
    );
    expect(screen.getByRole("link", { name: "Browse invoices" })).toHaveAttribute(
      "href",
      "/invest"
    );
  });

  it("removes placeholder copy and keeps heading order", () => {
    const { container } = render(<Home />);

    expect(container.textContent).not.toMatch(/under active development/i);
    expect(container.textContent).not.toMatch(/Smart contracts are deployed and ready for integration/i);

    const headings = screen.getAllByRole("heading").map((h) => ({
      level: Number(h.tagName.slice(1)),
      name: h.textContent?.trim() ?? "",
    }));

    expect(headings[0]).toMatchObject({
      level: 1,
      name: "Invoice financing with on-chain transparency",
    });

    const h2Names = headings.filter((h) => h.level === 2).map((h) => h.name);
    expect(h2Names).toEqual([
      "Protocol visibility",
      "For businesses",
      "For investors",
      "Why teams use QuickLendX",
    ]);

    const levels = headings.map((h) => h.level);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
    }
  });
});
