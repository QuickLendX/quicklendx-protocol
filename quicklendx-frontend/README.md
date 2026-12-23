# QuickLendX Frontend

[![Next.js](https://img.shields.io/badge/Next.js-15.5.12-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4.0-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

Modern, production-ready frontend application for the QuickLendX invoice financing protocol. Built with Next.js 15, TypeScript, and Tailwind CSS, providing a seamless user experience for businesses and investors.

> **Note**: This is the frontend application. For the full project documentation, see the [main README](../README.md).

## ?? Overview

The QuickLendX frontend provides a comprehensive interface for:

- **Businesses**: Upload invoices, manage KYC verification, track invoice status, and receive funding
- **Investors**: Browse available invoices, place bids, manage investments, and track returns
- **Administrators**: Monitor platform metrics, manage verifications, and handle disputes

## ?? Quick Start

### Prerequisites

- **Node.js** 18+ ([Download](https://nodejs.org/))
- **npm** or **yarn** package manager
- Access to deployed QuickLendX smart contracts

### Installation

1. **Navigate to frontend directory**

```bash
cd quicklendx-frontend
```

2. **Install dependencies**

```bash
npm install
# or
yarn install
```

3. **Set up environment variables**

Copy `.env.example` to `.env.local` in the `quicklendx-frontend` directory, then adjust the values for your environment. `.env.local` is ignored by Git.

4. **Run development server**

```bash
npm run dev
# or
yarn dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## ?? Project Structure

```
quicklendx-frontend/
??? app/                      # Next.js App Router
?   ??? components/           # React components
?   ?   ??? ClientOnly.tsx   # Client-side only wrapper
?   ?   ??? ErrorBoundary.tsx # Error boundary component
?   ?   ??? ErrorToast.tsx    # Error notification component
?   ??? lib/                  # Utility libraries
?   ?   ??? api-client.ts     # Contract API client
?   ?   ??? errors.ts         # Error handling
?   ?   ??? validation.ts     # Input validation
?   ??? globals.css           # Global styles
?   ??? layout.tsx            # Root layout
?   ??? page.tsx              # Home page
??? public/                   # Static assets
?   ??? quicklendx.png        # Brand assets
??? next.config.ts            # Next.js configuration
??? package.json              # Dependencies
??? postcss.config.mjs        # PostCSS configuration
??? tsconfig.json             # TypeScript configuration
```

## ??? Development

### Available Scripts

- `npm run dev` - Start development server with Turbopack (`next dev --turbopack`)
- `npm run build` - Build for production (`next build`)
- `npm run build:e2e` - Build with test-only wallet injection enabled for E2E tests (`cross-env NEXT_PUBLIC_E2E=1 next build`)
- `npm run start` - Start production server (`next start`)
- `npm run lint` - Run ESLint (`eslint .`)
- `npm test` - Run Jest tests (`jest --passWithNoTests`)
- `npm run test:watch` - Run Jest tests in watch mode (`jest --watch`)
- `npm run test:e2e` - Run Playwright browser tests (`playwright test`)

### Quality Checks

Before submitting a pull request, run the exact quality checks enforced by CI (`.github/workflows/frontend-ci.yml`):

```bash
# Type-check the codebase
npx tsc --noEmit

# Lint source files with ESLint
npm run lint

# Check code formatting with Prettier
npx prettier --check .

# Run unit and component test suites
npm test

# Run Playwright browser tests
npm run test:e2e
```

### Code Organization

- **Components**: Reusable UI components in `app/components/`
- **API Client**: Contract interaction logic in `app/lib/api-client.ts`
- **Validation**: Input validation schemas in `app/lib/validation.ts`
- **Error Handling**: Centralized error handling in `app/lib/errors.ts`

### Styling

The project uses **Tailwind CSS 4.0** for styling. Global styles and theme configuration are in `app/globals.css`.

## ?? Configuration

### Next.js Configuration

The `next.config.ts` file contains Next.js configuration. Key settings:

- React strict mode enabled
- Image optimization configured
- TypeScript strict mode

### Environment Variables

All `NEXT_PUBLIC_*` environment variables are validated through `app/lib/env.ts`. Boolean flags accept `true`, `false`, `1`, or `0` (case-insensitive) and default to `false`.

| Variable                               | Default                        | Description                                                                                                                                                                                                               |
| -------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`                  | `http://localhost:3001/api/v1` | Base URL for the API. Include the `/api/v1` prefix.                                                                                                                                                                       |
| `NEXT_PUBLIC_NETWORK`                  | `testnet`                      | Stellar network: `testnet`, `public`, or `mainnet` (alias of `public`). Case-insensitive. An unrecognised value falls back to `testnet` and logs a one-time console warning.                                              |
| `NEXT_PUBLIC_E2E`                      | `0`                            | Test-only wallet injection is enabled with `1` or `true` by the E2E build.                                                                                                                                                |
| `NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE` | `false`                        | Enables the new business invoice route when set to `true` or `1`.                                                                                                                                                         |
| `NEXT_PUBLIC_ENABLE_ADMIN_CONSOLE`     | `false`                        | Enables the `/admin` operator console (monitoring, reconciliation, webhooks DLQ, feature flags, audit log) when set to `true` or `1`. When `false`, `/admin` returns `404`.                                               |
| `NEXT_PUBLIC_ENABLE_BID_FLOW`          | `false`                        | Shows the place-bid form on `/invest/invoices/[id]` when set to `true` or `1`. The backend authenticates `POST /bids` with an API key and an HMAC request signature, so enable it only where the browser can supply both. |
| `NEXT_PUBLIC_ANALYTICS_ENABLED`        | `false`                        | Telemetry is opt-in; set to `true` or `1` to enable it.                                                                                                                                                                   |
| `NEXT_PUBLIC_ANALYTICS_PROVIDER`       | `noop`                         | Provider: `noop`, `mixpanel`, `ga`/`google-analytics`, or `self-hosted`.                                                                                                                                                  |
| `NEXT_PUBLIC_MIXPANEL_TOKEN`           | Unset                          | Required when the provider is `mixpanel`.                                                                                                                                                                                 |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`        | Unset                          | Required for `ga`; must match `G-` followed by at least four uppercase letters or digits.                                                                                                                                 |
| `NEXT_PUBLIC_ANALYTICS_ENDPOINT`       | Unset                          | Required for `self-hosted`; use HTTPS in production.                                                                                                                                                                      |

## 🧪 Testing

### Run Linter

```bash
npm run lint
```

### Build for Production

```bash
npm run build
```

This will:

- Type-check the codebase
- Build optimized production bundle
- Generate static assets

### UI and End-to-End Tests

```bash
npm test
npx playwright install chromium
npm run test:e2e
```

Jest runs the existing `*.test.ts` suites in Node and `*.test.tsx` component
tests in jsdom. Playwright starts a production build with the test-only wallet
injection enabled, then captures responsive settlement-list states and runs an
axe accessibility check. The wallet injection is guarded by
`NEXT_PUBLIC_E2E=1` and is not enabled in normal production builds.

## ?? Deployment

### Vercel (Recommended)

1. Push your code to GitHub
2. Import project in [Vercel](https://vercel.com)
3. Configure environment variables
4. Deploy

### Other Platforms

The application can be deployed to any platform supporting Next.js:

- **Netlify**: Use Next.js build preset
- **AWS Amplify**: Configure build settings
- **Docker**: Use provided Dockerfile (if available)

### Production Checklist

- [ ] Environment variables configured
- [ ] Contract addresses updated
- [ ] Analytics configured (if used)
- [ ] Error tracking set up
- [ ] Performance optimization verified
- [ ] SEO metadata configured
- [ ] Security headers configured

## ?? Dependencies

### Core Dependencies

- **next** (15.5.12): React framework
- **react** (19.1.0): UI library
- **react-dom** (19.1.0): React DOM bindings
- **typescript** (5.x): Type safety
- **@stellar/freighter-api** (6.0.1): Stellar wallet integration

### UI & Styling

- **tailwindcss** (4.0): Utility-first CSS framework
- **@tailwindcss/postcss** (4.0): PostCSS plugin

### Utilities

- **axios** (1.13.2): HTTP client
- **zod** (3.22.4): Schema validation
- **react-hot-toast** (2.4.1): Toast notifications
- **react-error-boundary** (4.0.12): Error handling

## ?? Integration with Smart Contracts

The frontend interacts with QuickLendX smart contracts through:

1. **API Client** (`app/lib/api-client.ts`): Wraps contract function calls
2. **Validation** (`app/lib/validation.ts`): Validates inputs before submission
3. **Error Handling** (`app/lib/errors.ts`): Handles contract errors gracefully

### Example Usage

```typescript
import { apiClient } from "@/lib/api-client";

// Get invoice details
const invoice = await apiClient.getInvoice(invoiceId);

// Place a bid
await apiClient.placeBid({
  investor: address,
  invoiceId: invoiceId,
  bidAmount: amount,
  expectedReturn: returnAmount,
});
```

## ?? UI Components

### Available Components

- **ClientOnly**: Wraps components that require client-side rendering
- **ErrorBoundary**: Catches and displays React errors
- **ErrorToast**: Displays error notifications

### Component Guidelines

- Use TypeScript for all components
- Follow Next.js App Router conventions
- Implement proper error handling
- Ensure accessibility (a11y) compliance
- Optimize for performance

## ?? Security Considerations

- Never expose private keys in client-side code
- Validate all user inputs
- Sanitize data before rendering
- Use HTTPS in production
- Implement proper CORS policies
- Rate limit API calls

## ?? Resources

- [Next.js Documentation](https://nextjs.org/docs)
- [TypeScript Documentation](https://www.typescriptlang.org/docs/)
- [Tailwind CSS Documentation](https://tailwindcss.com/docs)
- [Stellar Documentation](https://developers.stellar.org/)
- [Soroban Documentation](https://soroban.stellar.org/)

## ?? Contributing

See the [main Contributing Guide](../quicklendx-contracts/CONTRIBUTING.md) for contribution guidelines.

### Frontend-Specific Guidelines

- Follow TypeScript best practices
- Use functional components with hooks
- Implement proper error boundaries
- Write accessible components
- Optimize bundle size
- Test in multiple browsers

## ?? License

This project is licensed under the MIT License - see the [LICENSE](../LICENSE) file for details.

---

**Built with Next.js and Stellar Soroban**
