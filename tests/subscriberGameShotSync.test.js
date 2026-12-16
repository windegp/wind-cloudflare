// Tests for the shot-sync gate: the redemption screen must wait for the
// recorded score, and a failed shot write must surface a retry instead of
// silently granting a lower percent than the screen showed.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createShotRecorder } from "@/lib/subscriberGameShotSync";

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("a slow final shot holds the redemption screen", () => {
  it("whenIdle does not resolve until the last shot write has settled", async () => {
    const gates = [deferred(), deferred(), deferred()];
    const post = vi.fn(({ index }) => gates[index].promise);
    const states = [];
    const recorder = createShotRecorder(post, { onStateChange: (s) => states.push(s) });

    recorder.record(136, 220);
    recorder.record(136, 220);
    recorder.record(136, 300);

    gates[0].resolve(true);
    gates[1].resolve(true);
    await tick();

    let settled;
    const idle = recorder.whenIdle().then((state) => { settled = state; });
    await tick();
    expect(settled).toBeUndefined();
    expect(recorder.state()).toBe("saving");

    gates[2].resolve(true);
    await idle;

    expect(settled).toBe("idle");
    expect(recorder.state()).toBe("idle");
    expect(post).toHaveBeenCalledTimes(3);
    expect(states.at(-1)).toBe("idle");
    expect(states).toContain("saving");
  });

  it("a shot still queued behind the previous one also holds it", async () => {
    const gate = deferred();
    const post = vi.fn(() => gate.promise);
    const recorder = createShotRecorder(post);

    recorder.record(136, 220);
    recorder.record(136, 220);
    await tick();
    // التانية لسه ما اتبعتتش أصلاً لأن الأولى مخلصة.
    expect(post).toHaveBeenCalledTimes(1);

    let settled;
    const idle = recorder.whenIdle().then((state) => { settled = state; });
    await tick();
    expect(settled).toBeUndefined();

    gate.resolve(true);
    await idle;
    expect(settled).toBe("idle");
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe("a failed final shot blocks redemption and offers a retry", () => {
  it("reports failed, keeps the shot, and clears on a successful retry", async () => {
    const post = vi.fn(async ({ index }) => index !== 2);
    const recorder = createShotRecorder(post);

    await recorder.record(136, 220);
    await recorder.record(136, 220);
    await recorder.record(136, 300);

    expect(recorder.state()).toBe("failed");
    expect(await recorder.whenIdle()).toBe("failed");
    expect(recorder.failure()).toEqual({ index: 2, x: 136, y: 300 });

    post.mockImplementation(async () => true);
    await recorder.retry();

    expect(post).toHaveBeenCalledTimes(4);
    expect(post.mock.calls.at(-1)[0]).toEqual({ index: 2, x: 136, y: 300 });
    expect(recorder.failure()).toBeNull();
    expect(recorder.state()).toBe("idle");
  });

  it("a retry that fails again stays failed", async () => {
    const post = vi.fn(async () => false);
    const recorder = createShotRecorder(post);

    await recorder.record(136, 220);
    await recorder.retry();

    expect(recorder.state()).toBe("failed");
    expect(recorder.failure()).toEqual({ index: 0, x: 136, y: 220 });
  });

  it("a thrown write is a failure, not an unhandled rejection", async () => {
    const post = vi.fn(async () => { throw new Error("network"); });
    const recorder = createShotRecorder(post);

    await expect(recorder.record(136, 220)).resolves.toBe(false);
    expect(recorder.state()).toBe("failed");
    expect(await recorder.whenIdle()).toBe("failed");
  });
});

describe("shot writes stay ordered", () => {
  it("sends one at a time with the indices the server expects", async () => {
    let active = 0;
    let maxActive = 0;
    const post = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return true;
    });
    const recorder = createShotRecorder(post);

    await Promise.all([recorder.record(136, 220), recorder.record(136, 220), recorder.record(136, 300)]);

    expect(post.mock.calls.map((call) => call[0].index)).toEqual([0, 1, 2]);
    expect(maxActive).toBe(1);
    expect(recorder.state()).toBe("idle");
  });
});

describe("the popup wires the gate into redemption", () => {
  const popup = readFileSync("src/components/SubscriberGamePopup.js", "utf8");

  it("submit waits for the recorded score before posting the subscription", () => {
    const submitBody = popup.slice(popup.indexOf("const submit = async"), popup.indexOf("const canReveal"));
    expect(submitBody).toContain("whenIdle()");
    expect(submitBody.indexOf("whenIdle()")).toBeLessThan(submitBody.indexOf("/api/contact"));
    expect(submitBody).toContain('syncState === "failed"');
  });

  it("the reveal button needs a confirmed score and the failure has a retry", () => {
    expect(popup).toContain('shotSync === "idle"');
    expect(popup).toContain("shotRecorderRef.current.retry()");
    expect(popup).toContain("تعذر تسجيل إحدى محاولاتك");
  });
});
