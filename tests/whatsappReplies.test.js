// Tests for the pure WhatsApp-replies helpers (src/lib/whatsappReplies.js):
// conversation building, phone matching, Cairo dates, search.
import { describe, expect, it } from "vitest";

import {
  buildConversations,
  conversationMatchesSearch,
  conversationStatus,
  formatCairoDate,
  formatCairoDateTime,
  formatCairoTime,
  normalizePhoneForMatch,
  normalizeSearchText,
  parseOrderCreatedMs,
  toOrderSummary,
} from "@/lib/whatsappReplies";

function reply(overrides = {}) {
  return {
    _id: "wamid.r1",
    from: "201158473555",
    receivedAt: "2026-12-09T11:13:00.000Z",
    type: "button",
    buttonText: "Confirm",
    buttonId: "Confirm",
    intent: "confirm",
    contextId: "wamid.s1",
    ...overrides,
  };
}

function status(overrides = {}) {
  return {
    _id: "wamid.s1",
    status: "read",
    to: "201158473555",
    receivedAt: "2026-12-09T11:00:00.000Z",
    ...overrides,
  };
}

function order(overrides = {}) {
  return {
    _docId: "order-1",
    "Billing Name": "شيريهان محمد",
    Phone: "01158473555",
    "Order Number": 1003,
    Total: 742,
    "Payment Method": "cod",
    "Shipping Address1": "4 شارع حامد احمد علي",
    "Shipping City": "فيصل",
    "Shipping Province": "الجيزة",
    "Created at": "2026-12-08 21:39:00 +0200",
    lineItems: [
      { name: "بلوفر نسائي بياقة عالية - عنابي", quantity: 1, price: 252 },
      { name: "بلوفر نسائي بياقة عالية - بيج", quantity: 1, price: 420 },
    ],
    ...overrides,
  };
}

describe("normalizePhoneForMatch", () => {
  it("converts a 20-prefixed number to the 01 form", () => {
    expect(normalizePhoneForMatch("201055351494")).toBe("01055351494");
    expect(normalizePhoneForMatch("+20 105 535 1494")).toBe("01055351494");
    expect(normalizePhoneForMatch("01055351494")).toBe("01055351494");
    expect(normalizePhoneForMatch("")).toBe("");
    expect(normalizePhoneForMatch(null)).toBe("");
  });
});

describe("parseOrderCreatedMs", () => {
  it("parses ISO and Cairo-text dates to the same instant", () => {
    // 2026-12-08 21:39:00 +0200 == 2026-12-08T19:39:00Z
    expect(parseOrderCreatedMs("2026-12-08 21:39:00 +0200")).toBe(
      Date.parse("2026-12-08T19:39:00.000Z"),
    );
    expect(parseOrderCreatedMs("2026-12-08T19:39:00.000Z")).toBe(
      Date.parse("2026-12-08T19:39:00.000Z"),
    );
    expect(parseOrderCreatedMs("nonsense")).toBe(null);
    expect(parseOrderCreatedMs(null)).toBe(null);
  });
});

describe("Cairo date formatting", () => {
  // 23:30 UTC is 01:30 the NEXT day in Cairo — the old page (no
  // timeZone) showed this as 8 December on a UTC device.
  it("renders 2026-12-08T23:30:00Z as 9 December in Cairo", () => {
    expect(formatCairoDate("2026-12-08T23:30:00.000Z")).toBe(
      "9 ديسمبر 2026",
    );
    expect(formatCairoTime("2026-12-08T23:30:00.000Z")).toBe("01:30 صباحًا");
    expect(formatCairoDateTime("2026-12-08T23:30:00.000Z")).toBe(
      "9 ديسمبر 2026 · 01:30 صباحًا",
    );
  });

  it("renders an afternoon time with the full period word", () => {
    // 13:13 UTC == 15:13 Cairo
    expect(formatCairoTime("2026-12-09T13:13:00.000Z")).toBe("03:13 مساءً");
  });

  it("also parses the Cairo-text order format", () => {
    // "Created at" في الطلبات نص قاهرة، لا ISO — يجب أن يُعرض
    // بالتاريخ الصحيح حتى لو لم يفهمه محلل التاريخ في المتصفح.
    expect(formatCairoDate("2026-12-08 21:39:00 +0200")).toBe(
      "8 ديسمبر 2026",
    );
    expect(formatCairoTime("2026-12-08 21:39:00 +0200")).toBe("09:39 مساءً");
  });

  it("returns — for missing or invalid values", () => {
    expect(formatCairoDate(null)).toBe("—");
    expect(formatCairoTime("not-a-date")).toBe("—");
    expect(formatCairoDateTime(undefined)).toBe("—");
  });
});

describe("normalizeSearchText", () => {
  it("folds Arabic-Indic digits and strips spaces, dashes and #", () => {
    expect(normalizeSearchText("٠١٠٥٥٣٥١٤٩٤")).toBe("01055351494");
    expect(normalizeSearchText("  #1003 ")).toBe("1003");
    expect(normalizeSearchText("0105-535-1494")).toBe("01055351494");
  });
});

describe("toOrderSummary", () => {
  it("returns null for a missing order", () => {
    expect(toOrderSummary(null)).toBe(null);
  });

  it("summarises items, totals, payment and address", () => {
    const summary = toOrderSummary(order());
    expect(summary.label).toBe("#1003");
    expect(summary.total).toBe(742);
    expect(summary.paymentMethod).toBe("الدفع عند الاستلام");
    expect(summary.address).toBe(
      "4 شارع حامد احمد علي، فيصل، الجيزة",
    );
    expect(summary.customerName).toBe("شيريهان محمد");
    expect(summary.items).toHaveLength(2);
    expect(summary.items[0]).toMatchObject({
      baseName: "بلوفر نسائي بياقة عالية",
      variant: "عنابي",
      quantity: 1,
      price: 252,
      lineTotal: 252,
    });
    expect(summary.items[1].lineTotal).toBe(420);
  });

  it("keeps a plain name without a variant", () => {
    const summary = toOrderSummary(
      order({ lineItems: [{ name: "بلوفر", quantity: 2 }] }),
    );
    expect(summary.items[0]).toMatchObject({
      baseName: "بلوفر",
      variant: null,
      quantity: 2,
      price: null,
      lineTotal: null,
    });
  });
});

describe("conversationStatus", () => {
  it("labels waiting, confirmed, cancelled, rescheduled and text replies", () => {
    expect(conversationStatus({ kind: "waiting" })).toEqual({
      key: "waiting",
      label: "في انتظار الرد",
    });
    expect(conversationStatus({ kind: "reply", intent: "confirm" })).toEqual({
      key: "confirm",
      label: "تم التأكيد",
    });
    expect(conversationStatus({ kind: "reply", intent: "cancel" })).toEqual({
      key: "cancel",
      label: "تم الإلغاء",
    });
    expect(
      conversationStatus({ kind: "reply", intent: "reschedule" }),
    ).toEqual({ key: "reschedule", label: "تغيير الموعد" });
    expect(conversationStatus({ kind: "reply", intent: null })).toEqual({
      key: "text",
      label: "رد نصي",
    });
  });
});

describe("conversationMatchesSearch", () => {
  const conv = {
    from: "201055351494",
    customerName: "شيريهان محمد",
    order: { number: 1003, label: "#1003" },
  };

  it("matches phone, order number and name", () => {
    expect(conversationMatchesSearch(conv, "")).toBe(true);
    expect(conversationMatchesSearch(conv, "01055351494")).toBe(true);
    expect(conversationMatchesSearch(conv, "201055351494")).toBe(true);
    expect(conversationMatchesSearch(conv, "٠١٠٥٥٣٥١٤٩٤")).toBe(true);
    expect(conversationMatchesSearch(conv, "#1003")).toBe(true);
    expect(conversationMatchesSearch(conv, "1003")).toBe(true);
    expect(conversationMatchesSearch(conv, "شيريهان")).toBe(true);
    expect(conversationMatchesSearch(conv, "01111111111")).toBe(false);
    expect(conversationMatchesSearch(conv, "1004")).toBe(false);
  });
});

describe("buildConversations", () => {
  it("joins a reply to its order and its delivery status", () => {
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order()],
    });
    expect(conv).toMatchObject({
      id: "wamid.r1",
      kind: "reply",
      from: "201158473555",
      customerName: "شيريهان محمد",
      intent: "confirm",
      replyText: "Confirm",
      status: "read",
      isTest: false,
    });
    expect(conv.order.label).toBe("#1003");
    expect(conv.order.total).toBe(742);
  });

  it("does not duplicate a status answered by a reply", () => {
    const convs = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order()],
    });
    expect(convs).toHaveLength(1);
    expect(convs[0].kind).toBe("reply");
  });

  it("creates a waiting card for an unanswered sent message", () => {
    const convs = buildConversations({
      replies: [],
      statuses: [
        status({
          _id: "wamid.s2",
          status: "delivered",
          to: "201222222222",
          receivedAt: "2026-12-09T10:00:00.000Z",
        }),
      ],
      orders: [],
    });
    expect(convs).toHaveLength(1);
    expect(convs[0]).toMatchObject({
      id: "wamid.s2",
      kind: "waiting",
      from: "201222222222",
      customerName: null,
      order: null,
      status: "delivered",
    });
  });

  it("joins a reply without contextId to the latest status for its phone", () => {
    const convs = buildConversations({
      replies: [
        reply({
          _id: "wamid.r2",
          from: "201222222222",
          contextId: null,
          text: "تمام",
          buttonText: null,
          intent: null,
        }),
      ],
      statuses: [
        status({
          _id: "wamid.s2",
          status: "delivered",
          to: "201222222222",
          receivedAt: "2026-12-09T10:00:00.000Z",
        }),
      ],
      orders: [],
    });
    expect(convs).toHaveLength(1);
    expect(convs[0]).toMatchObject({
      kind: "reply",
      status: "delivered",
      replyText: "تمام",
      // الرد بلا contextId: الـ statusId هو الطريق الوحيد لحذف سجل
      // التسليم معه، وإلا رجعت بطاقة "في انتظار الرد".
      contextId: null,
      statusId: "wamid.s2",
    });
  });

  it("matches the most recent order for a phone", () => {
    const older = order({
      _docId: "order-old",
      "Order Number": 1001,
      "Created at": "2026-12-01 10:00:00 +0200",
    });
    const newer = order({
      _docId: "order-new",
      "Order Number": 1003,
      "Created at": "2026-12-08T19:39:00.000Z",
    });
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [older, newer],
    });
    expect(conv.order.label).toBe("#1003");
    expect(conv.order.id).toBe("order-new");
  });

  it("flags test orders and the default test phone", () => {
    const [fromTestOrder] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order({ isTest: true })],
    });
    expect(fromTestOrder.isTest).toBe(true);

    const [fromTestPhone] = buildConversations({
      replies: [reply({ from: "201055351494" })],
      statuses: [status({ to: "201055351494" })],
      orders: [],
    });
    expect(fromTestPhone.isTest).toBe(true);

    const [real] = buildConversations({
      replies: [reply({ from: "201222222222" })],
      statuses: [],
      orders: [order({ Phone: "01222222222" })],
    });
    expect(real.isTest).toBe(false);
  });

  it("sorts newest first and caps at 50", () => {
    const replies = Array.from({ length: 60 }, (_, i) =>
      reply({
        _id: `wamid.r${i}`,
        from: `2010000000${String(i).padStart(2, "0")}`,
        contextId: null,
        receivedAt: `2026-12-09T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
      }),
    );
    const convs = buildConversations({ replies, statuses: [], orders: [] });
    expect(convs).toHaveLength(50);
    expect(convs[0].activityMs).toBeGreaterThanOrEqual(
      convs[convs.length - 1].activityMs,
    );
  });

  it("tolerates missing inputs", () => {
    expect(buildConversations({})).toEqual([]);
    expect(buildConversations({ replies: null, statuses: null, orders: null })).toEqual(
      [],
    );
  });
});
