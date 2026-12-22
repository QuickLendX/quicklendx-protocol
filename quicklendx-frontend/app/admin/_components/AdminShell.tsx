"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAdminAuth } from "../_lib/AdminAuthContext";

const TABS = [
  { href: "/admin/health", label: "System Health" },
  { href: "/admin/reconciliation", label: "Reconciliation" },
  { href: "/admin/webhooks", label: "Webhooks DLQ" },
  { href: "/admin/flags", label: "Feature Flags" },
  { href: "/admin/audit", label: "Audit Log" },
] as const;

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { token, setToken, clearToken, authMessage } = useAdminAuth();
  const [inputValue, setInputValue] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim()) return;
    setToken(inputValue.trim());
    setInputValue("");
  };

  if (!token) {
    return (
      <main className="mx-auto max-w-lg px-6 py-16">
        <div className="rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-semibold text-slate-900">
            Admin Operator Console
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Enter an admin bearer token to continue. The token is held strictly
            in memory for this tab session and is never stored in localStorage,
            cookies, or telemetry.
          </p>

          {authMessage && (
            <div
              role="alert"
              className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              {authMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="admin-bearer-token"
                className="block text-sm font-medium text-slate-700"
              >
                Admin bearer token
              </label>
              <input
                id="admin-bearer-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="qlx_admin_..."
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-200"
              />
            </div>
            <button
              type="submit"
              disabled={!inputValue.trim()}
              className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Unlock console
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Admin Operator Console
            </h1>
            <p className="text-xs text-slate-600">
              Token held in memory only • Cleared on tab close or 401/403
            </p>
          </div>
          <button
            type="button"
            onClick={clearToken}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Lock console
          </button>
        </div>
        <nav
          aria-label="Admin console sections"
          className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-6"
        >
          {TABS.map((tab) => {
            const active = pathname === tab.href;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "whitespace-nowrap border-b-2 border-slate-900 px-3 py-2.5 text-sm font-medium text-slate-900"
                    : "whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-sm font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-6">{children}</main>
    </div>
  );
}
