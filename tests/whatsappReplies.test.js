// Tests for the pure WhatsApp-replies helpers (src/lib/whatsappReplies.js):
// conversation building, phone matching, Cairo dates, search.
import { describe, expect, it } from "vitest";

import {
  ARCHIVE_IDLE_MS,
  ARCHIVE_TERMINAL_MS,
  buildConversations,
  buildThreads,
  conversationMatchesSearch,
  conversationStatus,
  deletePayloadFor,
  threadsRemovedByDelete,
  splitThreads,
  threadArchiveState,
  threadMatchesSearch,
  threadStatus,
  detectOutgoingLanguage,
  formatCairoDate,
  formatCairoDateTime,
  formatCairoTime,
  incomingReplyWord,
  normalizePhoneForMatch,
  normalizeSearchText,
  parseOrderCreatedMs,
  reconstructOutgoing,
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

  it("brings every shape of the same mobile to one key", () => {
    const shapes = [
      "01055351494",
      "1055351494",
      "201055351494",
      "+201055351494",
      "+20 105 535 1494",
      "00201055351494",
      "0020 105 535 1494",
      "2001055351494",
      "+2001055351494",
      " 0105 535 1494 ",
    ];
    for (const shape of shapes) {
      expect(normalizePhoneForMatch(shape)).toBe("01055351494");
    }
  });

  it("leaves anything that is not an Egyptian mobile alone", () => {
    expect(normalizePhoneForMatch("0233456789")).toBe("0233456789");
    expect(normalizePhoneForMatch("+1 415 555 0100")).toBe("14155550100");
    expect(normalizePhoneForMatch("not-a-phone")).toBe("");
    expect(normalizePhoneForMatch("2010553514949")).toBe("2010553514949");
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

describe("detectOutgoingLanguage", () => {
  it("infers English from Confirm/Cancel and Arabic from تأكيد/إلغاء", () => {
    expect(detectOutgoingLanguage({ buttonId: "Confirm" })).toBe("en");
    expect(detectOutgoingLanguage({ buttonId: "Cancel" })).toBe("en");
    expect(detectOutgoingLanguage({ buttonId: "تأكيد" })).toBe("ar");
    expect(detectOutgoingLanguage({ buttonId: "إلغاء" })).toBe("ar");
    // buttonText احتياطي عند غياب buttonId.
    expect(detectOutgoingLanguage({ replyText: "Confirm" })).toBe("en");
    expect(detectOutgoingLanguage({ replyText: "تأكيد" })).toBe("ar");
  });

  it("prefers buttonId over the reply text", () => {
    expect(
      detectOutgoingLanguage({ buttonId: "Confirm", replyText: "تمام" }),
    ).toBe("en");
  });

  it("defaults to Arabic for digit, free-text and waiting conversations", () => {
    expect(detectOutgoingLanguage({ replyText: "1" })).toBe("ar");
    expect(detectOutgoingLanguage({ replyText: "تمام" })).toBe("ar");
    expect(detectOutgoingLanguage({})).toBe("ar");
    expect(detectOutgoingLanguage(null)).toBe("ar");
  });
});

describe("reconstructOutgoing", () => {
  const orderSummary = { number: 1003, label: "#1003", total: 742 };

  it("rebuilds the exact English template for a Confirm reply", () => {
    const out = reconstructOutgoing({
      order: orderSummary,
      buttonId: "Confirm",
      intent: "confirm",
      status: "read",
      statusReceivedAt: "2026-12-09T11:00:00.000Z",
    });
    expect(out.language).toBe("en");
    expect(out.header).toBe("Confirming your order from WIND");
    expect(out.body).toBe(
      "Hello! 👋\nThank you for shopping with WIND\n\nWe just want to confirm that you'll be available to receive your order #1003 totaling 742 EGP at the address you provided.\n\nPlease tap Confirm if you'd like us to ship your order now, or Cancel if you placed it by mistake.\nWe'll hold your order until you confirm.",
    );
    expect(out.buttons).toEqual(["Confirm", "Cancel"]);
    expect(out.tapped).toBe(0);
    expect(out.status).toBe("read");
    expect(out.statusReceivedAt).toBe("2026-12-09T11:00:00.000Z");
  });

  it("rebuilds the exact Arabic template for a تأكيد reply", () => {
    const out = reconstructOutgoing({
      order: orderSummary,
      buttonId: "تأكيد",
      intent: "confirm",
      status: "delivered",
      statusReceivedAt: "2026-12-09T11:00:00.000Z",
    });
    expect(out.language).toBe("ar");
    expect(out.header).toBe("تأكيد طلبك من WIND Shopping");
    expect(out.body).toBe(
      "مرحباً! 👋\nشكراً لتسوقك مع WIND\n\nنود فقط التأكد من أنك ستكون متاحاً لاستلام طلبك رقم #1003 بإجمالي 742 جنيه مصري على العنوان الذي قدمته.\n\nيرجى الضغط على \"تأكيد\" إذا كنت ترغب في أن نقوم بشحن طلبك الآن، أو \"إلغاء\" إذا قمت بطلبه عن طريق الخطأ.\nسنحتفظ بطلبك حتى تؤكده.",
    );
    expect(out.buttons).toEqual(["تأكيد", "إلغاء"]);
    expect(out.tapped).toBe(0);
  });

  it("marks the Cancel button tapped and none for reschedule", () => {
    expect(
      reconstructOutgoing({
        order: orderSummary,
        buttonId: "Cancel",
        intent: "cancel",
      }).tapped,
    ).toBe(1);
    expect(
      reconstructOutgoing({
        order: orderSummary,
        replyText: "3",
        intent: "reschedule",
      }).tapped,
    ).toBe(null);
  });

  it("uses the Arabic default for waiting cards and digit replies", () => {
    expect(reconstructOutgoing({ order: orderSummary }).language).toBe(
      "ar",
    );
    expect(
      reconstructOutgoing({
        order: orderSummary,
        replyText: "1",
        intent: "confirm",
      }).language,
    ).toBe("ar");
  });

  it("returns null without an order, a number or a total", () => {
    expect(reconstructOutgoing({ order: null })).toBe(null);
    expect(reconstructOutgoing({})).toBe(null);
    expect(
      reconstructOutgoing({
        order: { number: null, label: "", total: 742 },
      }),
    ).toBe(null);
    expect(
      reconstructOutgoing({
        order: { number: 1003, label: "#1003", total: null },
      }),
    ).toBe(null);
  });

  it("derives the number from the label when number is missing", () => {
    const out = reconstructOutgoing({
      order: { number: null, label: "WIND-46222-6F", total: 742 },
      buttonId: "Confirm",
      intent: "confirm",
    });
    expect(out.body).toContain("#WIND-46222-6F totaling 742 EGP");
    const fromHashLabel = reconstructOutgoing({
      order: { number: null, label: "#1003", total: 742 },
      buttonId: "Confirm",
      intent: "confirm",
    });
    expect(fromHashLabel.body).toContain("#1003 totaling 742 EGP");
  });
});

describe("incomingReplyWord", () => {
  it("keeps the button word and free text verbatim", () => {
    expect(incomingReplyWord({ replyText: "Confirm" })).toBe("Confirm");
    expect(incomingReplyWord({ replyText: "تأكيد" })).toBe("تأكيد");
    expect(incomingReplyWord({ replyText: "تمام" })).toBe("تمام");
  });

  it("maps bare digit replies to the intent word in the outgoing language", () => {
    expect(
      incomingReplyWord({ replyText: "1", intent: "confirm" }),
    ).toBe("تأكيد");
    expect(
      incomingReplyWord({ replyText: "2", intent: "cancel" }),
    ).toBe("إلغاء");
    expect(
      incomingReplyWord({ replyText: "3", intent: "reschedule" }),
    ).toBe("تغيير الموعد");
    expect(
      incomingReplyWord({
        replyText: "1",
        buttonId: "Confirm",
        intent: "confirm",
      }),
    ).toBe("Confirm");
  });

  it("falls back to the intent word when the reply text is missing", () => {
    expect(incomingReplyWord({ replyText: null, intent: "cancel" })).toBe(
      "إلغاء",
    );
    expect(incomingReplyWord({})).toBe("—");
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

  it("attaches the reconstructed outgoing bubble to a linked reply", () => {
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order()],
    });
    expect(conv.outgoing).toMatchObject({
      language: "en",
      header: "Confirming your order from WIND",
      tapped: 0,
      status: "read",
    });
    expect(conv.outgoing.body).toContain(
      "order #1003 totaling 742 EGP",
    );
    expect(conv.buttonId).toBe("Confirm");
  });

  it("attaches an Arabic outgoing bubble to a waiting card with an order", () => {
    const [conv] = buildConversations({
      replies: [],
      statuses: [status()],
      orders: [order()],
    });
    expect(conv.kind).toBe("waiting");
    expect(conv.outgoing).toMatchObject({
      language: "ar",
      header: "تأكيد طلبك من WIND Shopping",
      tapped: null,
    });
    expect(conv.outgoing.body).toContain("طلبك رقم #1003 بإجمالي 742");
  });

  it("leaves outgoing null for an unlinked conversation (summary fallback)", () => {
    const [conv] = buildConversations({
      replies: [reply({ from: "201055351494" })],
      statuses: [status({ to: "201055351494" })],
      orders: [],
    });
    expect(conv.order).toBe(null);
    expect(conv.outgoing).toBe(null);
  });
});

describe("buildConversations sentReplies", () => {
  function sent(overrides = {}) {
    return {
      _id: "wamid.sent-reply-1",
      conversationId: "wamid.r1",
      to: "201158473555",
      text: "تمام، هنشحن طلبك النهاردة.",
      sentAt: "2026-12-09T12:00:00.000Z",
      sentBy: "staff-1",
      ...overrides,
    };
  }

  it("attaches sent replies to the right conversation, oldest first", () => {
    const convs = buildConversations({
      replies: [
        reply(),
        reply({ _id: "wamid.r2", from: "201222222222", contextId: null }),
      ],
      statuses: [status()],
      orders: [order()],
      sent: [
        sent({ _id: "wamid.sent-reply-2", sentAt: "2026-12-09T12:30:00.000Z" }),
        sent({ _id: "wamid.sent-reply-1", sentAt: "2026-12-09T12:00:00.000Z" }),
        sent({
          _id: "wamid.sent-reply-9",
          conversationId: "wamid.r2",
          sentAt: "2026-12-09T13:00:00.000Z",
        }),
      ],
    });
    const byId = new Map(convs.map((c) => [c.id, c]));
    expect(byId.get("wamid.r1").sentReplies.map((s) => s.id)).toEqual([
      "wamid.sent-reply-1",
      "wamid.sent-reply-2",
    ]);
    expect(byId.get("wamid.r2").sentReplies).toHaveLength(1);
    expect(byId.get("wamid.r2").sentReplies[0].id).toBe("wamid.sent-reply-9");
  });

  it("attaches an empty sentReplies array when none were sent", () => {
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order()],
    });
    expect(conv.sentReplies).toEqual([]);
  });

  it("supplies delivery status for sent replies from the statuses map", () => {
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [
        status(),
        status({
          _id: "wamid.sent-reply-1",
          status: "delivered",
          to: "201158473555",
          receivedAt: "2026-12-09T12:05:00.000Z",
        }),
      ],
      orders: [order()],
      sent: [sent()],
    });
    expect(conv.sentReplies).toHaveLength(1);
    expect(conv.sentReplies[0]).toMatchObject({
      id: "wamid.sent-reply-1",
      text: "تمام، هنشحن طلبك النهاردة.",
      status: "delivered",
      statusReceivedAt: "2026-12-09T12:05:00.000Z",
    });
  });

  it("does not create a waiting card for a sent reply's delivery status", () => {
    const convs = buildConversations({
      replies: [reply()],
      statuses: [
        status(),
        status({
          _id: "wamid.sent-reply-1",
          status: "delivered",
          to: "201158473555",
          receivedAt: "2026-12-09T12:05:00.000Z",
        }),
      ],
      orders: [order()],
      sent: [sent()],
    });
    expect(convs).toHaveLength(1);
    expect(convs[0].kind).toBe("reply");
  });

  it("attaches sent replies to a waiting card too", () => {
    const [conv] = buildConversations({
      replies: [],
      statuses: [status()],
      orders: [order()],
      sent: [sent({ conversationId: "wamid.s1" })],
    });
    expect(conv.kind).toBe("waiting");
    expect(conv.sentReplies).toHaveLength(1);
    expect(conv.sentReplies[0].id).toBe("wamid.sent-reply-1");
  });

  it("keeps sent replies after the customer answers a waiting card", () => {
    // Codex review on PR #135: a reply sent from a waiting card is
    // stored under the delivery-status id (wamid.s1). Once the
    // customer answers, the conversation is re-keyed by the inbound
    // reply id (wamid.r1) — the sent bubble must not disappear.
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order()],
      sent: [sent({ conversationId: "wamid.s1" })],
    });
    expect(conv.id).toBe("wamid.r1");
    expect(conv.statusId).toBe("wamid.s1");
    expect(conv.sentReplies).toHaveLength(1);
    expect(conv.sentReplies[0].id).toBe("wamid.sent-reply-1");
  });

  it("ignores sent replies linked to an unknown conversation", () => {
    const [conv] = buildConversations({
      replies: [reply()],
      statuses: [status()],
      orders: [order()],
      sent: [sent({ conversationId: "wamid.nope" })],
    });
    expect(conv.sentReplies).toEqual([]);
  });
});

// ============================================
// 💬 محادثة واحدة لكل عميل (buildThreads)
// ============================================

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-10T09:00:00.000Z");
const at = (hoursAgo) => new Date(NOW - hoursAgo * HOUR).toISOString();

describe("buildThreads", () => {
  it("puts every reply and status change of one phone into one conversation", () => {
    const threads = buildThreads({
      replies: [
        reply({ _id: "wamid.r1", receivedAt: at(6) }),
        reply({
          _id: "wamid.r2",
          receivedAt: at(2),
          intent: "cancel",
          buttonText: "Cancel",
          buttonId: "Cancel",
          contextId: null,
        }),
      ],
      statuses: [status({ _id: "wamid.s1", receivedAt: at(7) })],
      orders: [order()],
      now: NOW,
    });

    expect(threads).toHaveLength(1);
    const thread = threads[0];
    expect(thread.id).toBe("01158473555");
    expect(thread.phone).toBe("201158473555");
    expect(thread.customerName).toBe("شيريهان محمد");
    // الحالة = آخر نية فقط، والتأكيد القديم يفضل في التاريخ.
    expect(thread.state).toBe("cancel");
    expect(
      thread.messages.filter((m) => m.kind === "in").map((m) => m.intent),
    ).toEqual(["confirm", "cancel"]);
    // مرتبة بالوقت تصاعديًا.
    const times = thread.messages.map((m) => Date.parse(m.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(thread.lastMessage.kind).toBe("in");
    // كل مستندات المصدر محفوظة للحذف الجماعي.
    expect([...thread.deleteIds.ids].sort()).toEqual(["wamid.r1", "wamid.r2"]);
    expect(thread.deleteIds.contextIds).toEqual(["wamid.s1"]);
  });

  it("exposes a real document id for the reply route", () => {
    const threads = buildThreads({
      replies: [reply({ _id: "wamid.r1", receivedAt: at(3) })],
      statuses: [],
      orders: [],
      now: NOW,
    });
    // المحادثة مفتاحية بالرقم، فالرد يحتاج مستندًا حقيقيًا.
    expect(threads[0].id).toBe("01158473555");
    expect(threads[0].replyTargetId).toBe("wamid.r1");
  });

  it("counts unread as customer messages after the last read", () => {
    const threads = buildThreads({
      replies: [
        reply({ _id: "wamid.r1", receivedAt: at(10) }),
        reply({ _id: "wamid.r2", receivedAt: at(1) }),
      ],
      statuses: [],
      orders: [],
      reads: [{ phone: "201158473555", lastReadAt: at(5) }],
      now: NOW,
    });
    expect(threads[0].unread).toBe(1);
    expect(threads[0].lastReadAt).toBe(at(5));
  });

  it("treats a conversation with no marker as fully unread", () => {
    const threads = buildThreads({
      replies: [reply({ _id: "wamid.r1", receivedAt: at(4) })],
      statuses: [],
      orders: [],
      now: NOW,
    });
    expect(threads[0].unread).toBe(1);
    expect(threads[0].lastReadAt).toBe(null);
  });

  it("matches an order and one thread whatever shape the phone arrives in", () => {
    const threads = buildThreads({
      replies: [
        reply({ _id: "wamid.intl", from: "201158473555", receivedAt: at(5) }),
        reply({
          _id: "wamid.exit",
          from: "00201158473555",
          receivedAt: at(3),
        }),
        reply({
          _id: "wamid.thirteen",
          from: "2001158473555",
          receivedAt: at(1),
        }),
      ],
      statuses: [],
      orders: [order()],
      now: NOW,
    });
    expect(threads).toHaveLength(1);
    expect(threads[0].id).toBe("01158473555");
    expect(threads[0].customerName).toBe("شيريهان محمد");
    expect(threads[0].order.label).toBe("#1003");
    expect(threads[0].messages.filter((m) => m.kind === "in")).toHaveLength(3);
  });

  it("sorts by last activity, newest first", () => {
    const threads = buildThreads({
      replies: [
        reply({ _id: "wamid.old", from: "201000000001", receivedAt: at(9) }),
        reply({ _id: "wamid.new", from: "201000000002", receivedAt: at(1) }),
      ],
      statuses: [],
      orders: [],
      now: NOW,
    });
    expect(threads.map((t) => t.phone)).toEqual([
      "201000000002",
      "201000000001",
    ]);
  });
});

describe("threadStatus", () => {
  it("labels the latest intent", () => {
    expect(threadStatus({ state: "confirm" })).toEqual({
      key: "confirm",
      label: "تم التأكيد",
    });
    expect(threadStatus({ state: "cancel" })).toEqual({
      key: "cancel",
      label: "تم الإلغاء",
    });
  });

  it("labels a thread with no customer reply as waiting", () => {
    expect(threadStatus({ state: null, messages: [{ kind: "out" }] })).toEqual({
      key: "waiting",
      label: "في انتظار الرد",
    });
    expect(threadStatus({ state: null, messages: [] })).toEqual({
      key: "waiting",
      label: "في انتظار الرد",
    });
  });

  it("labels a free-text reply", () => {
    expect(
      threadStatus({ state: null, messages: [{ kind: "in", text: "تمام" }] }),
    ).toEqual({ key: "text", label: "رد نصي" });
  });
});

describe("threadMatchesSearch", () => {
  const thread = {
    phone: "201158473555",
    customerName: "شيريهان محمد",
    order: { number: 1003, label: "#1003" },
    messages: [{ kind: "in", text: "عايزة أغيّر المقاس" }],
  };

  it("matches everything on an empty query", () => {
    expect(threadMatchesSearch(thread, "")).toBe(true);
    expect(threadMatchesSearch(thread, "   ")).toBe(true);
  });

  it("matches by phone in either form", () => {
    expect(threadMatchesSearch(thread, "01158473555")).toBe(true);
    expect(threadMatchesSearch(thread, "201158473555")).toBe(true);
    expect(threadMatchesSearch(thread, "0115")).toBe(true);
  });

  it("matches by order number, label, name and message text", () => {
    expect(threadMatchesSearch(thread, "1003")).toBe(true);
    expect(threadMatchesSearch(thread, "#1003")).toBe(true);
    expect(threadMatchesSearch(thread, "شيريهان")).toBe(true);
    expect(threadMatchesSearch(thread, "المقاس")).toBe(true);
  });

  it("does not match an unrelated query", () => {
    expect(threadMatchesSearch(thread, "9999")).toBe(false);
    expect(threadMatchesSearch(thread, "محمد علي")).toBe(false);
  });
});

describe("threadArchiveState", () => {
  const base = { activityMs: NOW - 1 * HOUR, fulfillment: null };

  it("keeps a quiet conversation open until 14 days pass", () => {
    expect(
      threadArchiveState(
        { ...base, activityMs: NOW - ARCHIVE_IDLE_MS + HOUR },
        NOW,
      ),
    ).toEqual({ archived: false, reason: null });
    expect(
      threadArchiveState(
        { ...base, activityMs: NOW - ARCHIVE_IDLE_MS - HOUR },
        NOW,
      ),
    ).toEqual({ archived: true, reason: "idle" });
  });

  it("archives a finished order after 3 quiet days", () => {
    for (const fulfillment of ["delivered", "cancelled"]) {
      expect(
        threadArchiveState(
          { activityMs: NOW - ARCHIVE_TERMINAL_MS - HOUR, fulfillment },
          NOW,
        ),
      ).toEqual({ archived: true, reason: "terminal" });
      expect(
        threadArchiveState(
          { activityMs: NOW - ARCHIVE_TERMINAL_MS + HOUR, fulfillment },
          NOW,
        ),
      ).toEqual({ archived: false, reason: null });
    }
  });

  it("does not archive early while the order is still in progress", () => {
    for (const fulfillment of ["unfulfilled", "prepared", "shipped", null]) {
      expect(
        threadArchiveState(
          { activityMs: NOW - 5 * 24 * HOUR, fulfillment },
          NOW,
        ),
      ).toEqual({ archived: false, reason: null });
    }
  });
});

describe("splitThreads", () => {
  it("splits archived threads out of the open list and caps each side", () => {
    const list = [
      { id: "a", archived: false },
      { id: "b", archived: true },
      { id: "c", archived: false },
      { id: "d", archived: true },
    ];
    const { threads, archived } = splitThreads(list, { limit: 1 });
    expect(threads.map((t) => t.id)).toEqual(["a"]);
    expect(archived.map((t) => t.id)).toEqual(["b"]);
  });

  it("survives a missing list", () => {
    expect(splitThreads(undefined)).toEqual({ threads: [], archived: [] });
  });
});

describe("deletePayloadFor", () => {
  it("sends the status ids of a conversation that has no reply yet", () => {
    // محادثة "في انتظار الرد" ملهاش رد، فمعرّف مستندها في contextIds
    // و statusIds بس — والطلب لازم يتبعت برضه.
    const payload = deletePayloadFor([
      {
        id: "01001234567",
        deleteIds: {
          ids: [],
          contextIds: ["wamid.sent"],
          statusIds: ["wamid.sent"],
        },
      },
    ]);
    expect(payload).toEqual({
      ids: [],
      contextIds: ["wamid.sent"],
      statusIds: ["wamid.sent"],
    });
  });

  it("collects every record of every selected conversation without repeats", () => {
    const payload = deletePayloadFor([
      {
        id: "a",
        deleteIds: {
          ids: ["wamid.r1"],
          contextIds: ["wamid.s1"],
          statusIds: ["wamid.s1"],
        },
      },
      {
        id: "b",
        deleteIds: { ids: ["wamid.r2"], contextIds: [], statusIds: [] },
      },
    ]);
    expect(payload.ids).toEqual(["wamid.r1", "wamid.r2"]);
    expect(payload.contextIds).toEqual(["wamid.s1"]);
    expect(payload.statusIds).toEqual(["wamid.s1"]);
  });

  it("caps each list at the API limit and survives missing deleteIds", () => {
    const many = Array.from({ length: 60 }, (_, i) => `wamid.${i}`);
    const payload = deletePayloadFor(
      [
        { id: "a", deleteIds: { ids: many } },
        { id: "b" },
        null,
      ],
      { limit: 50 },
    );
    expect(payload.ids).toHaveLength(50);
    expect(payload.contextIds).toEqual([]);
    expect(payload.statusIds).toEqual([]);
  });
});

describe("threadsRemovedByDelete", () => {
  const targets = [
    {
      id: "01001234567",
      deleteIds: {
        ids: ["wamid.r1"],
        contextIds: ["wamid.s1"],
        statusIds: ["wamid.s1"],
      },
    },
    {
      id: "01099999999",
      deleteIds: { ids: [], contextIds: ["wamid.s2"], statusIds: ["wamid.s2"] },
    },
  ];

  it("removes the threads the server reported by thread id", () => {
    // الصفحة مفهرسة بالرقم، فبنتفلتر بمعرّف المحادثة مش بمعرّف المستند.
    const removed = threadsRemovedByDelete(targets, {
      threads: ["01001234567"],
      deletedDocs: ["wamid.r1", "wamid.s1"],
    });
    expect([...removed]).toEqual(["01001234567"]);
  });

  it("falls back to the deleted doc ids when the server could not name the thread", () => {
    const removed = threadsRemovedByDelete(targets, {
      threads: [],
      deletedDocs: ["wamid.r1", "wamid.s1", "wamid.s2"],
    });
    expect([...removed].sort()).toEqual(["01001234567", "01099999999"]);
  });

  it("keeps a thread whose reply was not deleted", () => {
    const removed = threadsRemovedByDelete(targets, {
      threads: [],
      deletedDocs: ["wamid.s1", "wamid.s2"],
    });
    expect([...removed]).toEqual(["01099999999"]);
  });

  it("survives a response with no fields", () => {
    expect(threadsRemovedByDelete(undefined, {})).toEqual(new Set());
    expect([...threadsRemovedByDelete(targets, {})]).toEqual([]);
  });
});
