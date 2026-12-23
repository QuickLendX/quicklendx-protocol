import React from "react";
import { notFound } from "next/navigation";
import { env } from "@/app/lib/env";
import { AdminAuthProvider } from "./_lib/AdminAuthContext";
import { AdminShell } from "./_components/AdminShell";

export const dynamic = "force-dynamic";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!env.NEXT_PUBLIC_ENABLE_ADMIN_CONSOLE) {
    notFound();
  }

  return (
    <AdminAuthProvider>
      <AdminShell>{children}</AdminShell>
    </AdminAuthProvider>
  );
}
