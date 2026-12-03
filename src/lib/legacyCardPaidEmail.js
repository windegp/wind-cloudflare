import { ADMIN_EMAIL, EMAIL_FROM, SITE_NAME } from "@/lib/constants";
import { buildCheckoutEmails } from "@/lib/checkoutEmailTemplate";
import { claimOrderSend, releaseOrderSend } from "@/lib/orderSendCap";

function formDataFromOrder(order = {}) {
  const name = String(order["Billing Name"] || "").trim();
  const [firstName = "", ...rest] = name.split(/\s+/);
  return {
    firstName,
    lastName: rest.join(" "),
    email: order.Email || "",
    phone: order.Phone || order["Shipping Phone"] || "",
    altPhone: order["Alternate Phone"] || "",
    address: order["Shipping Address1"] || "",
    city: order["Shipping City"] || "",
    governorate: order["Shipping Province"] || "",
    postalCode: order["Shipping Zip"] || "",
  };
}

function quoteFromOrder(order = {}) {
  const lineItems = Array.isArray(order.lineItems) ? order.lineItems : [];
  return {
    subtotal: Number(order.Subtotal) || 0,
    shipping: Number(order.Shipping) || 0,
    total: Number(order.Total) || 0,
    discount: Number(order["Discount Amount"]) || 0,
    originalSubtotal: Number(order["Original Subtotal"]) || Number(order.Subtotal) || 0,
    discountLines: Array.isArray(order["Discount Breakdown"]) ? order["Discount Breakdown"] : [],
    cartItems: lineItems,
    lineItems,
  };
}

async function sendEmail({ to, subject, html, idempotencyKey }) {
  if (!process.env.RESEND_API_KEY || !to) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ from: EMAIL_FROM, to, subject, html }),
    });
    return response.ok;
  } catch (_) {
    return false;
  }
}

/**
 * Send the paid legacy-card confirmation from the webhook. A customer can close
 * the thank-you page before the webhook lands, so the page cannot be the only
 * sender. The shared one-send claim makes the webhook and the page mutually
 * exclusive; a failed send releases the claim so the page can retry.
 */
export async function sendLegacyCardPaidEmails({ orderId, orderData, signedQuote } = {}) {
  if (!orderId || !orderData) return { sent: false, reason: "MISSING_ORDER" };
  if (!(await claimOrderSend(orderId, 1))) return { sent: false, alreadySent: true };

  const formData = formDataFromOrder(orderData);
  const quote = signedQuote || quoteFromOrder(orderData);
  const { adminHtml, customerHtml } = buildCheckoutEmails({
    paymentMethod: "card_success",
    formData,
    orderNumber: orderId,
    signedQuote: quote,
    orderId,
  });

  // Customer first: if the page is open and races this webhook, the customer
  // copy is the one that must not be lost.
  const customerOk = formData.email
    ? await sendEmail({
        to: formData.email,
        subject: `تأكيد طلبك من ${SITE_NAME} — #${orderId}`,
        html: customerHtml,
        idempotencyKey: `order-${orderId}-card-paid-customer`,
      })
    : true;
  const adminOk = await sendEmail({
    to: ADMIN_EMAIL,
    subject: `طلب جديد من ${formData.firstName} #${orderId}`,
    html: adminHtml,
    idempotencyKey: `order-${orderId}-card-paid-admin`,
  });

  if (!adminOk || !customerOk) {
    await releaseOrderSend(orderId);
    return { sent: false, adminOk, customerOk };
  }
  return { sent: true, adminOk, customerOk };
}
