import { z } from "zod";
import { apiClient } from "@/app/lib/api-client";

/** Values mirror backend/src/types/contract.ts. */
export const NotificationType = {
  InvoiceFunded: "invoice_funded",
  PaymentReceived: "payment_received",
  DisputeOpened: "dispute_opened",
  DisputeResolved: "dispute_resolved",
} as const;

export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];

const notificationsSchema = z.object({
  [NotificationType.InvoiceFunded]: z.boolean(),
  [NotificationType.PaymentReceived]: z.boolean(),
  [NotificationType.DisputeOpened]: z.boolean(),
  [NotificationType.DisputeResolved]: z.boolean(),
});

const preferencesSchema = z.object({
  email_enabled: z.boolean(),
  email_address: z.string().email().optional(),
  notifications: notificationsSchema,
});

const updatePreferencesSchema = z.object({
  email_enabled: z.boolean().optional(),
  email_address: z.string().email().optional(),
  notifications: notificationsSchema.partial().optional(),
});

const updateResponseSchema = z.union([
  z.object({ success: z.literal(true) }),
  z.object({ verification_required: z.literal(true) }),
]);

const unsubscribeResponseSchema = z.object({
  success: z.literal(true),
  email_enabled: z.literal(false),
  message: z.string(),
});

export type NotificationPreferences = z.infer<typeof preferencesSchema>;
export type UpdateNotificationPreferences = z.infer<
  typeof updatePreferencesSchema
>;
export type UpdateNotificationPreferencesResult = z.infer<
  typeof updateResponseSchema
>;
export type UnsubscribeFromEmailsResult = z.infer<
  typeof unsubscribeResponseSchema
>;

function preferencesUrl(userId: string): string {
  return `/notifications/preferences/${encodeURIComponent(userId)}`;
}

export async function getNotificationPreferences(
  userId: string
): Promise<NotificationPreferences> {
  const response = await apiClient.get<unknown>(preferencesUrl(userId));
  return preferencesSchema.parse(response);
}

export async function updateNotificationPreferences(
  userId: string,
  updates: UpdateNotificationPreferences
): Promise<UpdateNotificationPreferencesResult> {
  const payload = updatePreferencesSchema.parse(updates);
  const response = await apiClient.put<unknown>(
    preferencesUrl(userId),
    payload,
    { retry: false }
  );
  return updateResponseSchema.parse(response);
}

export async function unsubscribeFromEmails(
  userId: string,
  token: string
): Promise<UnsubscribeFromEmailsResult> {
  const url = `/notifications/unsubscribe/${encodeURIComponent(userId)}?token=${encodeURIComponent(token)}`;
  const response = await apiClient.post<unknown>(url, undefined, {
    retry: false,
  });
  return unsubscribeResponseSchema.parse(response);
}
