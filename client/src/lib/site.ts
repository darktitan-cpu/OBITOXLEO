/**
 * Site config — edit the WhatsApp number here and every button updates.
 * Use international format, digits only (no +, spaces, or dashes).
 * e.g. "447700900123" for +44 7700 900123
 */
export const WHATSAPP_NUMBER = "447700900123";

export const whatsappLink = (message = "Hey Kamran 👋 I saw your site and wanted to say hi!") =>
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;

export const SITE = {
  name: "Kamran Mohammed",
  role: "Creator & Problem Solver",
  tagline: "Building clean things for the real world.",
  location: "United Kingdom",
};
