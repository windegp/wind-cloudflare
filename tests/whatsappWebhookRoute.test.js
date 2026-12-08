// Tests for GET + POST /api/whatsapp/webhook. The Firestore admin
// store is mocked; the verification handshake and the event handling
// run for real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  firestoreAdminSet: vi.fn(),
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminSet: mocks.firestoreAdminSet,
}));

import { GET, POST } from "@/app/api/whatsapp/webhook/route";

const VERIFY_TOKEN = "verify-token-value";
const WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSNzU0MDJGODcyNkIxOTlGNEQ1AA==";
const CONTEXT_WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSQ0Q5RDg1OEJCREM0QTYzNDdFAA==";

function verifyUrl(overrides = {}) {
  const params = new URLSearchParams({
    "hub.mode": "subscribe",
    "hub.verify_token": VERIFY_TOKEN,
    "hub.challenge": "challenge-123",
    ...overrides,
  });
  return `https://www.windeg.com/api/whatsapp/webhook?${params}`;
}

function post(body, { raw } = {}) {
  return POST(
    new Request("https://www.windeg.com/api/whatsapp/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw !== undefined ? raw : JSON.stringify(body),
    }),
  );
}

function webhookBody(overrides = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1143539221919746",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              messages: [
                {
                  from: "201055351494",
                  id: WAMID,
                  timestamp: "1796728320",
                  type: "button",
                  button: { payload: "Confirm", text: "Confirm" },
                  context: { id: CONTEXT_WAMID },
                },
              ],
              statuses: [{ id: CONTEXT_WAMID, status: "delivered", recipient_id: "201055351494" }],
            },
          },
        ],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("WHATSAPP_VERIFY_TOKEN", VERIFY_TOKEN);
  mocks.firestoreAdminSet.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET verification handshake", () => {
  it("answers the challenge when the token matches", async () => {
    const res = await GET(new Request(verifyUrl()));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("challenge-123");
  });

  it("rejects a wrong token", async () => {
    const res = await GET(new Request(verifyUrl({ "hub.verify_token": "wrong" })));
    expect(res.status).toBe(403);
  });

  it("rejects a wrong mode and a missing challenge", async () => {
    expect((await GET(new Request(verifyUrl({ "hub.mode": "unsubscribe" })))).status).toBe(403);
    const noChallenge = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
    });
    expect(
      (await GET(new Request(`https://www.windeg.com/api/whatsapp/webhook?${noChallenge}`))).status,
    ).toBe(403);
  });

  it("fails closed when the secret is not configured", async () => {
    vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "");
    const res = await GET(new Request(verifyUrl()));
    expect(res.status).toBe(403);
  });
});

describe("POST inbound events", () => {
  it("stores a Confirm tap and always answers 200", async () => {
    const res = await post(webhookBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mocks.firestoreAdminSet).toHaveBeenCalledTimes(1);
    const [collection, docId, record] = mocks.firestoreAdminSet.mock.calls[0];
    expect(collection).toBe("whatsappReplies");
    expect(docId).toBe(WAMID);
    expect(record).toMatchObject({
      id: WAMID,
      from: "201055351494",
      type: "button",
      buttonText: "Confirm",
      buttonId: "Confirm",
      contextId: CONTEXT_WAMID,
    });
  });

  it("stores a free-form text message and logs statuses without storing them", async () => {
    const body = webhookBody();
    body.entry[0].changes[0].value.messages = [
      {
        from: "201001234567",
        id: "wamid.text1",
        timestamp: "1796728400",
        type: "text",
        text: { body: "أكدت الطلب" },
      },
    ];
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminSet).toHaveBeenCalledTimes(1);
    const [, , record] = mocks.firestoreAdminSet.mock.calls[0];
    expect(record).toMatchObject({ type: "text", text: "أكدت الطلب", buttonText: null });
  });

  it("answers 200 on a status-only event without writing", async () => {
    const body = webhookBody();
    body.entry[0].changes[0].value.messages = undefined;
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 200 on invalid JSON", async () => {
    const res = await post(null, { raw: "{not json" });
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("still answers 200 when the Firestore write fails", async () => {
    mocks.firestoreAdminSet.mockRejectedValueOnce(new Error("FIREBASE_PROJECT_ID env var missing"));
    const res = await post(webhookBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("falls back to a synthetic doc id when the message has no id", async () => {
    const body = webhookBody();
    delete body.entry[0].changes[0].value.messages[0].id;
    const res = await post(body);
    expect(res.status).toBe(200);
    const [, docId] = mocks.firestoreAdminSet.mock.calls[0];
    expect(docId).toMatch(/^no-id-\d+-[a-z0-9]+$/);
  });
});
