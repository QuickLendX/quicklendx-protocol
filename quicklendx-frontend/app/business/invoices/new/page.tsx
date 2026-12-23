import { notFound } from "next/navigation";
import { env } from "@/app/lib/env";
import NewInvoiceForm from "./_components/NewInvoiceForm";

export default function NewInvoicePage() {
  if (!env.NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE) {
    notFound();
  }
  return <NewInvoiceForm />;
}
