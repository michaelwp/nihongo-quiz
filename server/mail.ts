import nodemailer from "nodemailer";
import { env } from "./env.ts";

// No SMTP_URL (local development): emails are printed to the server log
// instead, so the links can still be opened by hand.
const transport = env.smtpUrl ? nodemailer.createTransport(env.smtpUrl) : null;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

interface LinkEmail {
  to: string;
  name: string;
  subject: string;
  /** What the link is for, e.g. "Confirm your email address to finish creating your account:" */
  intro: string;
  buttonLabel: string;
  url: string;
  /** Shown after the link, e.g. what to do if you didn't ask for this. */
  footer: string;
  /** Label for the link in the log when SMTP isn't configured. */
  logLabel: string;
}

async function sendLinkEmail(email: LinkEmail): Promise<void> {
  if (!transport) {
    console.log(`[mail] (no SMTP_URL set — not sent) To: ${email.to}\n[mail] ${email.logLabel}: ${email.url}`);
    return;
  }
  await transport.sendMail({
    from: env.mailFrom,
    to: email.to,
    subject: email.subject,
    text: `Hi ${email.name},\n\n${email.intro}\n\n${email.url}\n\n${email.footer}`,
    html: `<p>Hi ${escapeHtml(email.name)},</p>
<p>${escapeHtml(email.intro)}</p>
<p><a href="${escapeHtml(email.url)}">${escapeHtml(email.buttonLabel)}</a></p>
<p>${escapeHtml(email.footer)}</p>`,
  });
}

export function sendVerificationEmail(to: string, name: string, url: string): Promise<void> {
  return sendLinkEmail({
    to,
    name,
    subject: "Confirm your email for Japanese Study App",
    intro: "Confirm your email address to finish creating your account:",
    buttonLabel: "Confirm my email",
    url,
    footer: "The link expires in 1 hour. If you didn't create an account, you can ignore this email.",
    logLabel: "Confirmation link",
  });
}

export function sendPasswordResetEmail(to: string, name: string, url: string): Promise<void> {
  return sendLinkEmail({
    to,
    name,
    subject: "Reset your Japanese Study App password",
    intro: "Someone (hopefully you) asked to reset your password. Choose a new one here:",
    buttonLabel: "Reset my password",
    url,
    footer:
      "The link expires in 1 hour and works once. If you didn't ask for this, ignore this email — your password stays the same.",
    logLabel: "Password reset link",
  });
}
