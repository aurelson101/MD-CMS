import nodemailer from "nodemailer";
import { adminize } from "./adminpath.mjs";

let transport;
const configured = () => Boolean(process.env.SMTP_USER && process.env.SMTP_TOKEN);

export async function sendMail({ to, subject, text, html, headers }) {
  if (!configured()) {
    console.warn("[mail] SMTP non configuré (SMTP_TOKEN vide) : message non envoyé.");
    return false;
  }
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.protonmail.ch",
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    requireTLS: true, // STARTTLS obligatoire, certificat vérifié
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_TOKEN },
  });
  try {
    await transport.sendMail({
      from: `"MD-CMS" <${process.env.SMTP_USER}>`,
      to,
      subject: String(subject).replace(/[\r\n]+/g, " ").slice(0, 150),
      text: text && adminize(text),
      html: html && adminize(html),
      headers,
    });
    return true;
  } catch (e) {
    console.error("[mail] échec d'envoi :", e.code || e.message);
    return false;
  }
}
