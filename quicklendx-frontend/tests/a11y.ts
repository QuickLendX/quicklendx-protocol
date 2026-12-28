import { configureAxe, type JestAxeConfigureOptions } from "jest-axe";

/**
 * Shared axe-core runner for jsdom component tests.
 *
 * jsdom does not compute colour contrast, so only the `color-contrast` rule is
 * disabled here by default.
 */
const runAxe = configureAxe({
  rules: {
    // jsdom does not compute colour contrast.
    "color-contrast": { enabled: false },
  },
});

/**
 * Runs axe-core against a rendered DOM container and asserts there are no
 * accessibility violations.
 */
export async function expectNoA11yViolations(
  container: Element | string,
  options?: JestAxeConfigureOptions
): Promise<void> {
  const results = await runAxe(container, options);
  expect(results).toHaveNoViolations();
}
