import { describe, expect, it } from "vitest";
import { createSubmitGuard } from "@/lib/submitGuard";

describe("createSubmitGuard", () => {
  it("allows only one in-flight submit and releases on success", async () => {
    const guard = createSubmitGuard();
    let release;
    const first = guard.run(() => new Promise((resolve) => { release = resolve; }));
    await expect(guard.run(async () => {})).resolves.toBe(false);
    expect(guard.busy).toBe(true);
    release();
    await expect(first).resolves.toBe(true);
    expect(guard.busy).toBe(false);
    await expect(guard.run(async () => {})).resolves.toBe(true);
  });

  it("releases after a failure so the customer can retry", async () => {
    const guard = createSubmitGuard();
    await expect(guard.run(async () => { throw new Error("fail"); })).rejects.toThrow("fail");
    expect(guard.busy).toBe(false);
    await expect(guard.run(async () => {})).resolves.toBe(true);
  });
});
