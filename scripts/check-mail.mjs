// Logs in to the SMTP server from .env without sending anything, so a wrong
// SMTP_URL shows up now instead of as a missing confirmation email later.
import { existsSync } from "node:fs";
import nodemailer from "nodemailer";

if (existsSync(".env")) process.loadEnvFile(".env");
const url = process.env.SMTP_URL;
if (!url) {
  console.log("❌ SMTP_URL is empty in .env — emails are printed to the server log instead.");
  process.exit(1);
}

// Show where we're connecting without revealing the password.
const shown = url.replace(/:\/\/([^:@/]*):[^@/]*@/, "://$1:•••@");
console.log(`Checking ${shown} …`);

try {
  await nodemailer.createTransport(url).verify();
  console.log("✅ The mail server accepted the login. Confirmation emails will be sent.");
} catch (err) {
  console.log(`❌ ${err.message}`);
  if (/535|Invalid login|Username and Password not accepted/i.test(err.message)) {
    console.log("   → Wrong username or app password. Remove spaces from the app password,");
    console.log("     and write the @ in your email as %40.");
  }
  process.exit(1);
}
