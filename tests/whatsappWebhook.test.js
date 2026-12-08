// Tests for src/lib/whatsappWebhook.js — pure event parsing for the
// Meta WhatsApp Cloud API webhook. No I/O here.
import { describe, expect, it } from "vitest";
import {
  extractWhatsappEvents,
  pickWhatsappButton,
  toWhatsappReplyRecord,
} from "@/lib/whatsappWebhook";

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
      contextId: null,
    });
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
