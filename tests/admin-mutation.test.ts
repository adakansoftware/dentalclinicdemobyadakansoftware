import { expect, test, vi } from "vitest";
import { runAdminMutation } from "@/lib/admin-mutation";
import { BackendError } from "@/lib/backend-errors";
import { getResilienceSnapshot } from "@/lib/resilience";

const mocks = vi.hoisted(() => ({ suspicion: vi.fn(), refresh: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/lib/auth", () => ({ requireAdmin: async () => ({ id: "admin" }) }));
vi.mock("@/lib/admin-audit", () => ({ logAdminEvent: vi.fn() }));
vi.mock("@/lib/observability", () => ({ logEvent: vi.fn() }));
vi.mock("@/lib/request-origin", () => ({ isTrustedMutationOrigin: () => true }));
vi.mock("@/lib/attack-monitor", () => ({
  getSuspicionDecisionAsync: async () => ({ blocked: false }),
  recordSuspiciousActivityAsync: mocks.suspicion,
}));
vi.mock("@/lib/security", () => ({
  buildIpRateLimitKeyFromHeaders: () => "local",
  getRateLimitDecisionByKeyAsync: async () => ({ allowed: true }),
}));

test("ordinary conflicts do not block later writes", async () => {
  const options = { route: "booking", event: "update" };
  for (let i = 0; i < 6; i++) {
    const result = await runAdminMutation({ ...options, execute: async () => {
      throw new BackendError("SCHEDULE_CONFLICT");
    } });
    expect(result.success).toBe(false);
  }
  expect((await runAdminMutation({ ...options, execute: async () => ({}) })).success).toBe(true);
});

test("an outage is isolated to one operation and never penalizes the admin", async () => {
  const execute = vi.fn(async () => { throw new Error("offline"); });
  for (let i = 0; i < 6; i++) {
    await runAdminMutation({ route: "failed", event: "save", execute });
  }
  expect(execute).toHaveBeenCalledTimes(5);
  expect(mocks.suspicion).not.toHaveBeenCalled();
  expect((await runAdminMutation({ route: "healthy", event: "save", execute: async () => ({}) })).success).toBe(true);
});

test("a slow write retains its permit and a cache failure does not undo success", async () => {
  vi.useFakeTimers();
  try {
    mocks.refresh.mockImplementationOnce(() => { throw new Error("cache"); });
    const pending = runAdminMutation({ route: "slow", event: "save", execute: async () => {
      await new Promise(resolve => setTimeout(resolve, 14_000));
      return { data: "saved", revalidate: ["/admin"] };
    } });
    await vi.advanceTimersByTimeAsync(13_000);
    expect(getResilienceSnapshot().concurrency["admin-mutation-route:slow"]).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toMatchObject({ success: true, data: "saved" });
    expect(getResilienceSnapshot().concurrency["admin-mutation-route:slow"]).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
