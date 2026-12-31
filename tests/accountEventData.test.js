// بيانات المسجّل لأحداث التتبع: الزائر لا يقرأ له شيء، والمسجّل يكمل حقوله من
// ملفه، ومعرّفه الثابت هو الـsub حين يكون الحساب مربوطًا.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readAccountSession: vi.fn(),
  readProfile: vi.fn(),
}));

vi.mock("@/lib/googleProfile", async (importOriginal) => ({
  ...(await importOriginal()),
  readAccountSession: mocks.readAccountSession,
  readProfile: mocks.readProfile,
}));

import { readAccountEventData, PROFILE_EVENT_FIELDS } from "@/lib/accountEventData";

const SUB = "109876543210987654321";
const PHONE = "01026628476";
const request = new Request("https://windeg.com/api/fb-track", { method: "POST" });
const profile = {
  firstName: "إسلام", lastName: "عبدالحكيم", governorate: "القاهرة", city: "مدينة نصر",
  email: "user@example.com", phone: "01026628476",
};

function fakeStore(docs = {}) {
  return { get: vi.fn(async (collection, id) => docs[`${collection}/${id}`] || null) };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.readProfile.mockResolvedValue(profile);
});

describe("readAccountEventData", () => {
  it("reads nothing at all for a guest", async () => {
    mocks.readAccountSession.mockResolvedValue(null);
    const store = fakeStore();
    expect(await readAccountEventData(request, { store })).toBeNull();
    expect(store.get).not.toHaveBeenCalled();
    expect(mocks.readProfile).not.toHaveBeenCalled();
  });

  it("fills the fields of a Google account from its profile", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "google", sub: SUB, email: "g@example.com" });
    const data = await readAccountEventData(request, { store: fakeStore() });
    expect(data.accountId).toBe(SUB);
    expect(data.fields).toMatchObject({
      email: "user@example.com", phone: PHONE, first_name: "إسلام", last_name: "عبدالحكيم",
      city: "مدينة نصر", state: "القاهرة", country: "eg",
    });
    // حقول الحدث + الحقلان اللي بيغذّوا db/ge في Meta (مش حقول حدث بنفسهم).
    expect(Object.keys(data.fields).sort()).toEqual([...PROFILE_EVENT_FIELDS, "birthdate", "gender"].sort());
  });

  it("prefers the verified phone of a Google account over the typed one", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "google", sub: SUB });
    const store = fakeStore({ [`WindAccountGoogle/${SUB}`]: { data: { verifiedPhone: "01111111111" } } });
    const data = await readAccountEventData(request, { store });
    expect(data.fields.phone).toBe("01111111111");
  });

  it("uses the linked Google id for a phone session, so the id does not change with the sign-in method", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "phone", phone: PHONE });
    const store = fakeStore({ [`WindAccountPhone/${PHONE}`]: { data: { googleSub: SUB } } });
    const data = await readAccountEventData(request, { store });
    expect(data.accountId).toBe(SUB);
    expect(data.fields.phone).toBe(PHONE);
    expect(data.fields.email).toBe("user@example.com");
  });

  it("falls back to the phone itself for an unlinked phone session", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "phone", phone: PHONE });
    const data = await readAccountEventData(request, { store: fakeStore() });
    expect(data.accountId).toBe(PHONE);
  });

  it("returns null when the profile read fails", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "phone", phone: PHONE });
    mocks.readProfile.mockRejectedValue(new Error("firestore down"));
    expect(await readAccountEventData(request, { store: fakeStore() })).toBeNull();
  });

  it("takes the postal code from the default address row, without touching it", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "google", sub: SUB, email: "g@example.com" });
    const addresses = [
      { id: "a", address: "شارع 1", isDefault: false, postalCode: "99999" },
      { id: "b", address: "شارع 2", isDefault: true, postalCode: "11511" },
    ];
    const store = fakeStore({ [`WindAccountProfileExtras/g@example.com`]: { data: { addresses } } });
    const data = await readAccountEventData(request, { store });
    expect(data.fields.zip).toBe("11511");
    // الصف المخزّن ما اتلمسش.
    expect(addresses[1]).toEqual({ id: "b", address: "شارع 2", isDefault: true, postalCode: "11511" });
  });

  it("sends no postal code when the account has no address row", async () => {
    mocks.readAccountSession.mockResolvedValue({ method: "google", sub: SUB, email: "g@example.com" });
    const data = await readAccountEventData(request, { store: fakeStore() });
    expect(data.fields.zip).toBe("");
  });
});
