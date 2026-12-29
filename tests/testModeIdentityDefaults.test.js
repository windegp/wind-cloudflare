// وضع التجربة: الهوية الافتراضية بتكمّل الناقص، والبصمات تفضل مطابقة بالحرف.
// السبب: طلب اتسجل بـ01055351495 بدل 01055351494 فمااتحسبش تجربة.
import { describe, expect, it } from "vitest";
import { buildTestModeState, evaluateTestOrder, DEFAULT_TEST_IDENTITIES } from "@/lib/testMode";

const NOW = Date.parse("2026-12-29T12:00:00Z");

describe("بصمة وضع التجربة", () => {
  it("فتح النافذة بالرقم وحده بيكمّل الإيميل الافتراضي", async () => {
    const state = await buildTestModeState({ phone: DEFAULT_TEST_IDENTITIES.phone, armedBy: "admin", now: NOW });
    expect(state.phoneHash).toBeTruthy();
    expect(state.emailHash).toBeTruthy();
    // الإيميل الافتراضي بيطابق الطلب حتى لو الرقم اتكتب غلط برقم واحد
    expect(await evaluateTestOrder(state, { phone: "01055351495", email: DEFAULT_TEST_IDENTITIES.email }, NOW + 1000)).toBe(true);
  });

  it("طلب برقم مختلف وإيميل مختلف يفضل طلب حقيقي", async () => {
    const state = await buildTestModeState({ phone: DEFAULT_TEST_IDENTITIES.phone, now: NOW });
    expect(await evaluateTestOrder(state, { phone: "01099999999", email: "someone@else.com" }, NOW + 1000)).toBe(false);
  });

  it("نافذة مقفولة = طلب حقيقي مهما كانت الهوية", async () => {
    const state = await buildTestModeState({ phone: DEFAULT_TEST_IDENTITIES.phone, now: NOW });
    expect(await evaluateTestOrder(state, { phone: DEFAULT_TEST_IDENTITIES.phone }, NOW + 31 * 60 * 1000)).toBe(false);
  });

  it("المطابقة نفسها ما فيهاش تسامح: رقم فرق خانة وحده ما بيتطابقش", async () => {
    const state = await buildTestModeState({ phone: "01055351494", email: "", now: NOW });
    // بلا الإيميل الافتراضي (اتمرّر فاضي) بنكمّله، فالتست ده بيقيس بصمة الرقم:
    const { testIdentityHashes } = await import("@/lib/testMode");
    const near = await testIdentityHashes({ phone: "01055351495" });
    expect(near.phoneHash).not.toBe(state.phoneHash);
  });
});
