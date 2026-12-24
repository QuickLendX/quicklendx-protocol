/**
 * Jest configuration.
 *
 * Two projects live side by side:
 *
 *  - `node`  — every `.test.ts` suite, wherever it lives, except under
 *              `e2e/` (Playwright).
 *  - `jsdom` — the new component tests (`.test.tsx`). They need a DOM,
 *              React's client renderer and Testing Library, which the node
 *              environment cannot provide.
 */

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: "node",
      preset: "ts-jest",
      testEnvironment: "node",
      testMatch: ["**/*.test.ts"],
      testPathIgnorePatterns: ["/node_modules/", "/e2e/"],
      moduleNameMapper: {
        "^@/(.*)$": "<rootDir>/$1",
      },
    },
    {
      displayName: "jsdom",
      preset: "ts-jest",
      testEnvironment: "jsdom",
      testMatch: ["**/*.test.tsx"],
      moduleNameMapper: {
        "^@/(.*)$": "<rootDir>/$1",
      },
      setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
      transform: {
        "^.+\\.tsx?$": [
          "ts-jest",
          {
            tsconfig: "<rootDir>/tsconfig.test.json",
          },
        ],
      },
    },
  ],
};
