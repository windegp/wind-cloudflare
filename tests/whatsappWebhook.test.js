// Tests for src/lib/whatsappWebhook.js — pure event parsing for the
// Meta WhatsApp Cloud API webhook. No I/O here.
import { describe, expect, it } from "vitest";
import {
  extractWhatsappEvents,
  normalizeWhatsappIntent,
  pickWhatsappButton,
  toWhatsappReplyRecord,
  toWhatsappStatusRecord,
  verifyWhatsappSignature,
} from "@/lib/whatsappWebhook";
import { generateHmacSha256 } from "@/lib/cryptoFallback";

const APP_SECRET = "app-secret-value";
const RAW_BODY = '{"object":"whatsapp_business_account","entry":[]}';

async function validSignature(rawBody = RAW_BODY, secret = APP_SECRET) {
  return `sha256=${await generateHmacSha256(rawBody, secret)}`;
}

const WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSNzU0MDJGODcyNkIxOTlGNEQ1AA==";

function buttonReply(overrides = {}) {
  return {
    from: "201055351494",
    id: WAMID,
    timestamp: "1796728320",
    type: "button",
    button: { payload: "Confirm", text: "Confirm" },
    context: { id: "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSNzU0MDJGODcyNkIxOTlGNEQ1AA==" },
    ...overrides,
  };
}

describe("pickWhatsappButton", () => {
  it("reads template quick-reply buttons (type button)", () => {
    expect(pickWhatsappButton(buttonReply())).toEqual({
      text: "Confirm",
      id: "Confirm",
    });
  });

  it("reads interactive button_reply", () => {
    expect(
      pickWhatsappButton({
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "Cancel", title: "Cancel" } },
      }),
    ).toEqual({ text: "Cancel", id: "Cancel" });
  });

  it("reads interactive list_reply", () => {
    expect(
      pickWhatsappButton({
        type: "interactive",
        interactive: { type: "list_reply", list_reply: { id: "opt-1", title: "Option 1" } },
      }),
    ).toEqual({ text: "Option 1", id: "opt-1" });
  });

  it("returns nulls for text messages and malformed input", () => {
    expect(pickWhatsappButton({ type: "text", text: { body: "hello" } })).toEqual({
      text: null,
      id: null,
    });
    expect(pickWhatsappButton(null)).toEqual({ text: null, id: null });
    expect(pickWhatsappButton("nope")).toEqual({ text: null, id: null });
  });
});

describe("verifyWhatsappSignature", () => {
  it("accepts a valid sha256= HMAC of the raw body", async () => {
    expect(
      await verifyWhatsappSignature(RAW_BODY, await validSignature(), APP_SECRET),
    ).toBe(true);
  });

  it("rejects a signature made with the wrong secret", async () => {
    expect(
      await verifyWhatsappSignature(RAW_BODY, await validSignature(RAW_BODY, "other-secret"), APP_SECRET),
    ).toBe(false);
  });

  it("rejects a tampered body", async () => {
    expect(
      await verifyWhatsappSignature(
        '{"object":"whatsapp_business_account","entry":[{"tampered":true}]}',
        await validSignature(),
        APP_SECRET,
      ),
    ).toBe(false);
  });

  it("rejects a missing/malformed header and a missing secret", async () => {
    const valid = await validSignature();
    expect(await verifyWhatsappSignature(RAW_BODY, null, APP_SECRET)).toBe(false);
    expect(await verifyWhatsappSignature(RAW_BODY, "", APP_SECRET)).toBe(false);
    expect(
      await verifyWhatsappSignature(RAW_BODY, valid.replace("sha256=", ""), APP_SECRET),
    ).toBe(false);
    expect(await verifyWhatsappSignature(RAW_BODY, valid, "")).toBe(false);
    expect(await verifyWhatsappSignature("", valid, APP_SECRET)).toBe(false);
  });
});

describe("normalizeWhatsappIntent", () => {
  it("maps Confirm/Cancel buttons in both languages by button id", () => {
    expect(normalizeWhatsappIntent(buttonReply())).toBe("confirm");
    expect(
      normalizeWhatsappIntent({
        type: "button",
        button: { payload: "Cancel", text: "Cancel" },
      }),
    ).toBe("cancel");
    // Arabic template buttons: payload is the Arabic label.
    expect(
      normalizeWhatsappIntent({
        type: "button",
        button: { payload: "تأكيد", text: "تأكيد" },
      }),
    ).toBe("confirm");
    expect(
      normalizeWhatsappIntent({
        type: "button",
        button: { payload: "إلغاء", text: "إلغاء" },
      }),
    ).toBe("cancel");
    // Interactive replies: the stable id maps, not the title.
    expect(
      normalizeWhatsappIntent({
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "تأكيد", title: "تأكيد" } },
      }),
    ).toBe("confirm");
    expect(
      normalizeWhatsappIntent({
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "إلغاء", title: "إلغاء" } },
      }),
    ).toBe("cancel");
  });

  it("does NOT map from the button text — unknown id means null intent", () => {
    // A button whose label reads "Confirm" but whose id is not a known
    // template button id must not yield an intent: wording can change,
    // the id is the only trusted key.
    expect(
      normalizeWhatsappIntent({
        type: "button",
        button: { payload: "yes-please", text: "Confirm" },
      }),
    ).toBeNull();
    expect(
      normalizeWhatsappIntent({
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "opt-1", title: "Confirm" } },
      }),
    ).toBeNull();
    expect(
      normalizeWhatsappIntent({ type: "button", button: { text: "Confirm" } }),
    ).toBeNull();
  });

  it("maps digit replies per Islam's definition: 1 confirm, 2 cancel, 3 reschedule", () => {
    expect(normalizeWhatsappIntent({ type: "text", text: { body: "1" } })).toBe("confirm");
    expect(normalizeWhatsappIntent({ type: "text", text: { body: "2" } })).toBe("cancel");
    expect(normalizeWhatsappIntent({ type: "text", text: { body: "3" } })).toBe("reschedule");
    // Whitespace around the digit still maps.
    expect(normalizeWhatsappIntent({ type: "text", text: { body: " 3 " } })).toBe("reschedule");
  });

  it("does NOT guess an intent for other free text", () => {
    expect(
      normalizeWhatsappIntent({ type: "text", text: { body: "أكدت الطلب" } }),
    ).toBeNull();
    expect(normalizeWhatsappIntent({ type: "text", text: { body: "4" } })).toBeNull();
    expect(normalizeWhatsappIntent(null)).toBeNull();
  });
});

describe("toWhatsappStatusRecord", () => {
  it("normalises a delivery status into flat fields", () => {
    const record = toWhatsappStatusRecord({
      id: WAMID,
      status: "delivered",
      recipient_id: "201055351494",
      timestamp: "1796728320",
    });
    expect(record).toMatchObject({
      id: WAMID,
      status: "delivered",
      to: "201055351494",
      timestamp: "1796728320",
    });
    expect(record.receivedAt).toBe("2026-12-08T11:12:00.000Z");
    expect(typeof record.rawJson).toBe("string");
  });
});

describe("toWhatsappReplyRecord", () => {
  it("normalises a Confirm tap into flat Firestore-safe fields", () => {
    const record = toWhatsappReplyRecord(buttonReply());
    expect(record).toMatchObject({
      id: WAMID,
      from: "201055351494",
      timestamp: "1796728320",
      type: "button",
      text: null,
      buttonText: "Confirm",
      buttonId: "Confirm",
      intent: "confirm",
      contextId: "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSNzU0MDJGODcyNkIxOTlGNEQ1AA==",
    });
    expect(record.receivedAt).toBe("2026-12-08T11:12:00.000Z");
    // Raw payload is a JSON string, not a nested map (admin store is flat).
    expect(typeof record.rawJson).toBe("string");
    expect(JSON.parse(record.rawJson)).toMatchObject({ id: WAMID, type: "button" });
  });

  it("keeps free-form text and a null button", () => {
    const record = toWhatsappReplyRecord({
      from: "201001234567",
      id: "wamid.text1",
      timestamp: "1796728400",
      type: "text",
      text: { body: "أكدت الطلب" },
    });
    expect(record).toMatchObject({
      id: "wamid.text1",
      type: "text",
      text: "أكدت الطلب",
      buttonText: null,
      buttonId: null,
      intent: null,
      contextId: null,
    });
  });

  it("stores a digit reply with its raw text and mapped intent", () => {
    const record = toWhatsappReplyRecord({
      from: "201001234567",
      id: "wamid.digit1",
      timestamp: "1796728400",
      type: "text",
      text: { body: "1" },
    });
    expect(record).toMatchObject({ text: "1", intent: "confirm" });
    const reschedule = toWhatsappReplyRecord({
      from: "201001234567",
      id: "wamid.digit3",
      timestamp: "1796728400",
      type: "text",
      text: { body: "3" },
    });
    expect(reschedule).toMatchObject({ text: "3", intent: "reschedule" });
  });

  it("tolerates a missing id and timestamp", () => {
    const record = toWhatsappReplyRecord({ from: "201001234567", type: "text" });
    expect(record.id).toBeNull();
    expect(record.timestamp).toBeNull();
    expect(typeof record.receivedAt).toBe("string");
  });
});

describe("extractWhatsappEvents", () => {
  it("splits messages and statuses across entries and changes", () => {
    const { messages, statuses } = extractWhatsappEvents({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "1143539221919746",
          changes: [
            {
              field: "messages",
              value: {
                messages: [buttonReply()],
                statuses: [{ id: WAMID, status: "read", recipient_id: "201055351494" }],
              },
            },
            { field: "messages", value: { messages: [{ type: "text", id: "wamid.x" }] } },
          ],
        },
        { id: "1143539221919746", changes: [{ field: "messages", value: {} }] },
      ],
    });
    expect(messages).toHaveLength(2);
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ status: "read" });
  });

  it("returns empty arrays for wrong objects and malformed bodies", () => {
    expect(extractWhatsappEvents({ object: "page", entry: [] })).toEqual({
      messages: [],
      statuses: [],
    });
    expect(extractWhatsappEvents(null)).toEqual({ messages: [], statuses: [] });
    expect(extractWhatsappEvents({})).toEqual({ messages: [], statuses: [] });
    expect(extractWhatsappEvents({ entry: "not-an-array" })).toEqual({
      messages: [],
      statuses: [],
    });
  });
});
