// Tests for GET + POST /api/whatsapp/webhook. The Firestore admin
// store is mocked; the verification handshake, the HMAC signature
// check and the event handling run for real. Signatures are produced
// with the repo's own generateHmacSha256 (the same code the route
// verifies with), so the tests prove the round-trip, not a hardcoded
// digest.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  firestoreAdminSet: vi.fn(),
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminSet: mocks.firestoreAdminSet,
}));

import { GET, POST } from "@/app/api/whatsapp/webhook/route";
import { generateHmacSha256 } from "@/lib/cryptoFallback";

const VERIFY_TOKEN = "verify-token-value";
const APP_SECRET = "app-secret-value";
const WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSNzU0MDJGODcyNkIxOTlGNEQ1AA==";
const CONTEXT_WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSQ0Q5RDg1OEJCREM0QTYzNDdFAA==";

function verifyUrl(overrides = {}) {
  const params = new URLSearchParams({
    "hub.mode": "subscribe",
    "hub.verify_token": VERIFY_TOKEN,
    "hub.challenge": "challenge-123",
    ...overrides,
  });
  return `https://windeg.com/api/whatsapp/webhook?${params}`;
}

async function sign(rawBody, secret = APP_SECRET) {
  return `sha256=${await generateHmacSha256(rawBody, secret)}`;
}

// POSTs are signed by default, like Meta sends them. Pass
// { signature: false } to omit the header, or { signature: "..." }
// to send a specific (e.g. wrong) value.
async function post(body, { raw, signature = "auto" } = {}) {
  const rawBody = raw !== undefined ? raw : JSON.stringify(body);
  const headers = { "Content-Type": "application/json" };
  if (signature === "auto") {
    headers["x-hub-signature-256"] = await sign(rawBody);
  } else if (typeof signature === "string") {
    headers["x-hub-signature-256"] = signature;
  }
  return POST(
    new Request("https://windeg.com/api/whatsapp/webhook", {
      method: "POST",
      headers,
      body: rawBody,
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
  vi.stubEnv("WHATSAPP_APP_SECRET", APP_SECRET);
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
      (await GET(new Request(`https://windeg.com/api/whatsapp/webhook?${noChallenge}`))).status,
    ).toBe(403);
  });

  it("fails closed when the secret is not configured", async () => {
    vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "");
    const res = await GET(new Request(verifyUrl()));
    expect(res.status).toBe(403);
  });
});

describe("POST signature verification", () => {
  it("answers 401 and stores nothing without a signature", async () => {
    const res = await post(webhookBody(), { signature: false });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_signature" });
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 401 on a wrong signature", async () => {
    const wrong = await sign(JSON.stringify(webhookBody()), "other-secret");
    const res = await post(webhookBody(), { signature: wrong });
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 401 on a tampered body (signature made for other bytes)", async () => {
    const body = webhookBody();
    const signature = await sign(JSON.stringify(body));
    body.entry[0].changes[0].value.messages[0].button.text = "Cancel";
    const res = await post(body, { signature });
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("fails closed with 401 when the app secret is not configured", async () => {
    vi.stubEnv("WHATSAPP_APP_SECRET", "");
    const res = await post(webhookBody());
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });
});

describe("POST inbound events", () => {
  it("stores a Confirm tap and always answers 200", async () => {
    const res = await post(webhookBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    expect(replyWrites).toHaveLength(1);
    const [collection, docId, record] = replyWrites[0];
    expect(collection).toBe("whatsappReplies");
    expect(docId).toBe(WAMID);
    expect(record).toMatchObject({
      id: WAMID,
      from: "201055351494",
      type: "button",
      buttonText: "Confirm",
      buttonId: "Confirm",
      intent: "confirm",
      contextId: CONTEXT_WAMID,
    });
  });

  it("stores a free-form text message and persists its status", async () => {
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
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    expect(replyWrites).toHaveLength(1);
    const [, , record] = replyWrites[0];
    expect(record).toMatchObject({ type: "text", text: "أكدت الطلب", buttonText: null, intent: null });
    const statusWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappStatuses",
    );
    expect(statusWrites).toHaveLength(1);
    expect(statusWrites[0][1]).toBe(CONTEXT_WAMID);
    expect(statusWrites[0][2]).toMatchObject({ status: "delivered", to: "201055351494" });
  });

  it("stores a status-only event in whatsappStatuses without a reply", async () => {
    const body = webhookBody();
    body.entry[0].changes[0].value.messages = undefined;
    const res = await post(body);
    expect(res.status).toBe(200);
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    expect(replyWrites).toHaveLength(0);
    const statusWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappStatuses",
    );
    expect(statusWrites).toHaveLength(1);
    expect(statusWrites[0][2]).toMatchObject({ status: "delivered" });
  });

  it("answers 200 on signed invalid JSON", async () => {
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
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    const [, docId] = replyWrites[0];
    expect(docId).toMatch(/^no-id-\d+-[a-z0-9]+$/);
  });
});
