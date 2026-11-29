import type { NextConfig } from "next";
import {
  buildCspHeader,
  CSP_HEADER,
  CSP_REPORT_ONLY_HEADER,
} from "./app/lib/security/csp";

export const securityHeaders = [
  {
    key: "X-DNS-Prefetch-Control",
    value: "on",
  },
  {
    key: "X-Frame-Options",
    value: "SAMEORIGIN",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  buildCspHeader(process.env),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  // Image optimization
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [],
  },

  // Security headers
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          ...securityHeaders.filter(
            (header) =>
              header.key !== CSP_HEADER && header.key !== CSP_REPORT_ONLY_HEADER
          ),
          buildCspHeader(process.env),
        ],
      },
    ];
  },
};

export default nextConfig;
