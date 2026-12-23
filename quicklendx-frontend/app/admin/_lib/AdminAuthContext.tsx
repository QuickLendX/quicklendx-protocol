"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { createAdminClient, type AdminClient } from "./client";

interface AdminAuthContextValue {
  token: string | null;
  setToken: (token: string) => void;
  clearToken: () => void;
  client: AdminClient | null;
  authMessage: string | null;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  // Held strictly in React memory — never persisted to localStorage, sessionStorage, or cookies.
  const [token, setTokenState] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  const setToken = useCallback((nextToken: string) => {
    const trimmed = nextToken.trim();
    if (!trimmed) return;
    setTokenState(trimmed);
    setAuthMessage(null);
  }, []);

  const clearToken = useCallback((reason?: string) => {
    setTokenState(null);
    setAuthMessage(reason ?? null);
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearToken("Admin token was rejected or expired. Please enter a valid token.");
  }, [clearToken]);

  const client = useMemo(() => {
    if (!token) return null;
    return createAdminClient({
      token,
      onUnauthorized: handleUnauthorized,
    });
  }, [token, handleUnauthorized]);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      token,
      setToken,
      clearToken: () => clearToken(),
      client,
      authMessage,
    }),
    [token, setToken, clearToken, client, authMessage]
  );

  return (
    <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error("useAdminAuth must be used within AdminAuthProvider");
  }
  return ctx;
}
