// ============================================
// 💬 WhatsApp text formatting for the admin thread (display only)
// ============================================
//
// WhatsApp renders a line as bold when it is wrapped in single
// asterisks. The admin conversation view shows the raw text, so the
// auto-reply now reads "*تم تأكيد الطلب!*" with visible asterisks.
//
// This module turns a stored text into one entry per line, marking the
// lines WhatsApp would render bold. Nothing here changes the stored
// text, what was sent, the list preview, search or any toast: the page
// only uses it to decide which lines get a bold element.
//
// A line is bold only when ALL of these hold:
//   - it starts with "*" and ends with "*",
//   - it has no other "*" inside,
//   - the inside is not blank (so "**" and "*  *" stay literal).
// Everything else is returned exactly as it was written, so a customer
// message that happens to contain asterisks is untouched.

export function splitWhatsappLines(text) {
  const raw = typeof text === "string" ? text : "";
  return raw.split(/\r?\n/).map((line) => {
    const wrapped = line.length >= 3 && line.startsWith("*") && line.endsWith("*");
    const inner = wrapped ? line.slice(1, -1) : null;
    const bold =
      inner !== null && inner.trim() !== "" && !inner.includes("*");
    return { text: bold ? inner : line, bold };
  });
}
