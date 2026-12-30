// Tests for POST /api/admin/whatsapp/reply. Auth, the Firestore
// admin get/set and the Meta call are mocked; the permission gate,
// conversation resolution, validation and error mapping run for real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminGet: vi.fn(),
  firestoreAdminSet: vi.fn(),
  checkRateLimit: vi.fn(),
  kv: new Map(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/firestoreAdmin", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    firestoreAdminGet: mocks.firestoreAdminGet,
    firestoreAdminSet: mocks.firestoreAdminSet,
  };
});

vi.mock("@/lib/rateLimit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  getClientIP: () => "203.0.113.7",
}));

vi.mock("@/lib/kv-cache", () => ({
  kvGet: vi.fn(async (key) => (mocks.kv.has(key) ? mocks.kv.get(key) : null)),
  kvSet: vi.fn(async (key, value) => {
    mocks.kv.set(key, value);
    return true;
  }),
  kvDelete: vi.fn(async (key) => {
    mocks.kv.delete(key);
    return true;
  }),
}));

import { POST } from "@/app/api/admin/whatsapp/reply/route";
import { META_GRAPH_API_VERSION } from "@/lib/metaGraphApi";

const AUTH = { ok: true, uid: "staff-1", role: "admin", status: 200 };
const URL = "https://www.windeg.com/api/admin/whatsapp/reply";
const ORIGINAL_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;

function replyDoc(id, from) {
  return {
    name: `projects/wind-reviews/databases/(default)/documents/whatsappReplies/${id}`,
    fields: {
      id: { stringValue: id },
      from: { stringValue: from },
    },
  };
}

function statusDoc(id, to) {
  return {
    name: `projects/wind-reviews/databases/(default)/documents/whatsappStatuses/${id}`,
    fields: {
      id: { stringValue: id },
      to: { stringValue: to },
    },
  };
}

function postRaw(body) {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

let sendCounter = 0;

// كل طلب بياخد sendId فريد افتراضيًا، إلا الاختبار اللي بيختبر
// المفتاح نفسه فيستخدم postRaw.
function post(body) {
  if (
    body &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    !("sendId" in body)
  ) {
    sendCounter += 1;
    return postRaw({ ...body, sendId: `send-auto-${sendCounter}-0001` });
  }
  return postRaw(body);
}

function metaOk(wamid = "wamid.new-reply") {
  return {
    ok: true,
    status: 200,
    json: async () => ({ messages: [{ id: wamid }] }),
  };
}

function metaFail(code) {
  return {
    ok: false,
    status: 400,
    json: async () => ({
      error: { code, message: "meta says no", type: "OAuthException" },
    }),
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  mocks.verifyAdminPermission.mockResolvedValue(AUTH);
  mocks.verifyAdminPermission.mockClear();
  mocks.firestoreAdminGet.mockClear();
  mocks.firestoreAdminSet.mockClear();
  mocks.firestoreAdminGet.mockResolvedValue(null);
  mocks.firestoreAdminSet.mockResolvedValue({});
  mocks.kv.clear();
  mocks.checkRateLimit.mockClear();
  mocks.checkRateLimit.mockResolvedValue({ allowed: true });
  fetchMock.mockClear();
  fetchMock.mockResolvedValue(metaOk());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_TOKEN === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
  else process.env.WHATSAPP_ACCESS_TOKEN = ORIGINAL_TOKEN;
});

describe("POST /api/admin/whatsapp/reply", () => {
  it("requires the orders.edit permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "unauthorized",
      status: 401,
    });
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(401);
    expect(mocks.verifyAdminPermission).toHaveBeenCalledWith(
      expect.anything(),
      "orders.edit",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller lacks the permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "forbidden_missing_permission",
      status: 403,
    });
    expect(
      (await post({ conversationId: "wamid.r1", text: "تمام" })).status,
    ).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects missing, empty, non-string and over-long text", async () => {
    for (const bad of [
      {},
      { conversationId: "wamid.r1" },
      { conversationId: "wamid.r1", text: "" },
      { conversationId: "wamid.r1", text: "   " },
      { conversationId: "wamid.r1", text: 123 },
      { conversationId: "wamid.r1", text: "x".repeat(4097) },
    ]) {
      const res = await post(bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        ok: false,
        error: "invalid_text",
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an unparseable body", async () => {
    const res = await post("not-json{");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_text" });
  });

  it("returns 404 for a missing or unknown conversation id", async () => {
    const missing = await post({ text: "تمام" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      ok: false,
      error: "conversation_not_found",
    });

    const unknown = await post({ conversationId: "wamid.nope", text: "تمام" });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({
      ok: false,
      error: "conversation_not_found",
    });
    expect(mocks.firestoreAdminGet).toHaveBeenCalledWith(
      "whatsappReplies",
      "wamid.nope",
    );
    expect(mocks.firestoreAdminGet).toHaveBeenCalledWith(
      "whatsappStatuses",
      "wamid.nope",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 400 when the conversation phone cannot be normalized", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "not-a-phone"),
    );
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_phone" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends to a number stored in an unusual shape", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "2001158473555"),
    );
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      message: { to: "201158473555" },
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      to: "201158473555",
    });
  });

  it("answers 503 when the access token is not configured", async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "201158473555"),
    );
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      error: "whatsapp_not_configured",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends via Meta and stores the reply in whatsappSent", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "+201158473555"),
    );
    const res = await post({
      conversationId: "wamid.r1",
      text: "تمام، هنشحن طلبك النهاردة.",
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.stored).toBe(true);
    expect(body.message).toMatchObject({
      id: "wamid.new-reply",
      to: "201158473555",
      text: "تمام، هنشحن طلبك النهاردة.",
      sentBy: "staff-1",
      conversationId: "wamid.r1",
    });
    expect(typeof body.message.sentAt).toBe("string");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/1506822452515307/messages`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer test-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: "201158473555",
          type: "text",
          text: { preview_url: false, body: "تمام، هنشحن طلبك النهاردة." },
        }),
      },
    );
    expect(mocks.firestoreAdminSet).toHaveBeenCalledTimes(1);
    expect(mocks.firestoreAdminSet).toHaveBeenCalledWith(
      "whatsappSent",
      "wamid.new-reply",
      expect.objectContaining({
        id: "wamid.new-reply",
        to: "201158473555",
        text: "تمام، هنشحن طلبك النهاردة.",
        sentBy: "staff-1",
        conversationId: "wamid.r1",
      }),
    );
  });

  it("trims the text before sending and storing", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "201158473555"),
    );
    await post({ conversationId: "wamid.r1", text: "  تمام  \n" });
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.text.body).toBe("تمام");
    expect(mocks.firestoreAdminSet.mock.calls[0][2].text).toBe("تمام");
  });

  it("resolves the phone from the status doc for a waiting card", async () => {
    mocks.firestoreAdminGet.mockImplementation((collection) =>
      collection === "whatsappStatuses"
        ? Promise.resolve(statusDoc("wamid.s1", "201222222222"))
        : Promise.resolve(null),
    );
    const res = await post({ conversationId: "wamid.s1", text: "تمام" });
    expect(res.status).toBe(200);
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.to).toBe("201222222222");
    expect(mocks.firestoreAdminSet).toHaveBeenCalledWith(
      "whatsappSent",
      "wamid.new-reply",
      expect.objectContaining({ conversationId: "wamid.s1" }),
    );
  });

  it("maps Meta 131047 to the 24-hour window error", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "201158473555"),
    );
    fetchMock.mockResolvedValueOnce(metaFail(131047));
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      ok: false,
      error: "outside_24h_window",
    });
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("passes other Meta errors through as meta_error with the code only", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "201158473555"),
    );
    fetchMock.mockResolvedValueOnce(metaFail(190));
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      ok: false,
      error: "meta_error",
      metaCode: 190,
    });
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 503 when Meta is unreachable", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "201158473555"),
    );
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "meta_unreachable" });
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("still answers 200 with stored:false when the store fails after a send", async () => {
    mocks.firestoreAdminGet.mockResolvedValueOnce(
      replyDoc("wamid.r1", "201158473555"),
    );
    mocks.firestoreAdminSet.mockRejectedValueOnce(new Error("boom"));
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.stored).toBe(false);
    expect(body.message.id).toBe("wamid.new-reply");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("answers 503 when the conversation lookup fails", async () => {
    mocks.firestoreAdminGet.mockRejectedValueOnce(new Error("boom"));
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      error: "conversation_unavailable",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a missing or malformed sendId", async () => {
    for (const bad of [
      { conversationId: "wamid.r1", text: "تمام" },
      { conversationId: "wamid.r1", text: "تمام", sendId: "short" },
      {
        conversationId: "wamid.r1",
        text: "تمام",
        sendId: "bad id with space",
      },
    ]) {
      const res = await postRaw(bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        ok: false,
        error: "invalid_request_id",
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a conversation id that could escape its Firestore path", async () => {
    const res = await post({
      conversationId: "whatsappStatuses/wamid.s1",
      text: "تمام",
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      ok: false,
      error: "conversation_not_found",
    });
    expect(mocks.firestoreAdminGet).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 429 when the caller is over the send rate limit", async () => {
    mocks.checkRateLimit.mockResolvedValueOnce({ allowed: false });
    const res = await post({ conversationId: "wamid.r1", text: "تمام" });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      ok: false,
      error: "reply_rate_limited",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("replays a successful send for the same sendId instead of sending twice", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(
      replyDoc("wamid.r1", "201158473555"),
    );
    const body = {
      conversationId: "wamid.r1",
      text: "تمام",
      sendId: "send-replay-0001",
    };
    const first = await post(body);
    const second = await post(body);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("answers 409 while the same sendId is still in flight", async () => {
    mocks.kv.set("write_guard_wa_reply_staff-1_send-inflight-01", { at: 1 });
    const res = await post({
      conversationId: "wamid.r1",
      text: "تمام",
      sendId: "send-inflight-01",
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "reply_in_flight" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
