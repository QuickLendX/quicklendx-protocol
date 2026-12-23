import { describe, expect, it, jest } from "@jest/globals";
import nodemailer, { type Transporter } from "nodemailer";
import { load } from "../config";
import { createMailTransport, mailTransport } from "../lib/mailTransport";
import { EmailTransport } from "../services/alerts/transports/EmailTransport";
import { notificationService } from "../services/notificationService";
import { AlertStatus, Severity } from "../types/reconciliation";

function productionEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    ADMIN_API_KEY: "a".repeat(32),
    EXPORT_SECRET: "b".repeat(32),
    NOTIFICATION_LINK_SECRET: "c".repeat(32),
    ...overrides,
  };
}

describe("mail configuration", () => {
  it("parses SMTP port and secure values explicitly", () => {
    expect(load({ SMTP_PORT: "465", SMTP_SECURE: "true" })).toMatchObject({
      SMTP_PORT: 465,
      SMTP_SECURE: true,
    });
    expect(load({ SMTP_SECURE: "false" }).SMTP_SECURE).toBe(false);
    expect(() => load({ SMTP_SECURE: "yes" })).toThrow(/SMTP_SECURE/);
  });

  it.each(["0", "65536", "587.5", "not-a-port"])(
    "rejects invalid SMTP port %s",
    (port) => {
      expect(() => load({ SMTP_PORT: port })).toThrow(/SMTP_PORT/);
    },
  );

  it("validates sender email and frontend URL", () => {
    expect(() => load({ FROM_EMAIL: "not-an-email" })).toThrow(/FROM_EMAIL/);
    expect(() => load({ FRONTEND_URL: "not-a-url" })).toThrow(/FRONTEND_URL/);
  });

  it("requires explicit SMTP host and sender only when production alert recipients are configured", () => {
    expect(() => load(productionEnv())).not.toThrow();
    expect(() => load(productionEnv({ ALERT_EMAIL_RECIPIENTS: "ops@example.com" })))
      .toThrow(/SMTP_HOST/);
    expect(() => load(productionEnv({
      ALERT_EMAIL_RECIPIENTS: "ops@example.com",
      SMTP_HOST: "smtp.example.com",
    }))).toThrow(/FROM_EMAIL/);

    expect(load(productionEnv({
      ALERT_EMAIL_RECIPIENTS: "ops@example.com",
      SMTP_HOST: "smtp.example.com",
      FROM_EMAIL: "alerts@example.com",
    })).FROM_EMAIL).toBe("alerts@example.com");
  });

  it("requires SMTP username and password together", () => {
    expect(() => load({ SMTP_USER: "mailer" })).toThrow(/SMTP_USER, SMTP_PASS/);
    expect(() => load({ SMTP_PASS: "secret" })).toThrow(/SMTP_USER, SMTP_PASS/);
  });
});

describe("shared mail transport", () => {
  it("creates a transport with the configured SMTP options", () => {
    const createTransportSpy = jest.spyOn(nodemailer, "createTransport");
    const transport = createMailTransport({
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: 465,
      SMTP_SECURE: true,
      SMTP_USER: "mailer",
      SMTP_PASS: "secret",
    });

    expect(createTransportSpy).toHaveBeenLastCalledWith({
      host: "smtp.example.com",
      port: 465,
      secure: true,
      auth: { user: "mailer", pass: "secret" },
    });

    transport.close();
    createTransportSpy.mockRestore();
  });

  it("uses the same transport instance for notifications and alert email", () => {
    const notificationTransport = (notificationService as unknown as {
      transporter: Transporter;
    }).transporter;
    const alertTransport = (new EmailTransport(["ops@example.com"]) as unknown as {
      transporter: Transporter;
    }).transporter;

    expect(notificationTransport).toBe(mailTransport);
    expect(alertTransport).toBe(mailTransport);
  });

  it("strips CR/LF from alert subjects", async () => {
    const sendMailSpy = jest.spyOn(mailTransport, "sendMail")
      .mockResolvedValue({ messageId: "mock-message" } as never);
    const emailTransport = new EmailTransport(["ops@example.com"]);

    try {
      await emailTransport.send({
        alertKey: "smtp-header-injection",
        severity: Severity.HIGH,
        message: "System halted\r\nBcc: attacker@example.com",
        status: AlertStatus.Open,
        createdAt: Date.now(),
      });

      const message = sendMailSpy.mock.calls[0][0] as { subject: string };
      expect(message.subject).toBe("[HIGH] QuickLendX Alert: System halted Bcc: attacker@example.com");
      expect(message.subject).not.toMatch(/[\r\n]/);
    } finally {
      sendMailSpy.mockRestore();
    }
  });
});
