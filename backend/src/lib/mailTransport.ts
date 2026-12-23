import nodemailer, { type Transporter } from "nodemailer";
import { config, type Config } from "../config";

type MailTransportConfig = Pick<
  Config,
  "SMTP_HOST" | "SMTP_PORT" | "SMTP_SECURE" | "SMTP_USER" | "SMTP_PASS"
>;

export function createMailTransport(cfg: MailTransportConfig = config): Transporter {
  const hasUser = cfg.SMTP_USER !== undefined;
  const hasPassword = cfg.SMTP_PASS !== undefined;
  if (hasUser !== hasPassword) {
    throw new Error("Invalid configuration: SMTP_USER, SMTP_PASS");
  }

  const auth = hasUser && hasPassword
    ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS }
    : undefined;

  return nodemailer.createTransport({
    host: cfg.SMTP_HOST,
    port: cfg.SMTP_PORT,
    secure: cfg.SMTP_SECURE,
    ...(auth ? { auth } : {}),
  });
}

export const mailTransport = createMailTransport();
