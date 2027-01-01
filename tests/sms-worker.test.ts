import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { processSmsOutbox } from "@/lib/sms";

const db = vi.hoisted(() => ({
  smsLog: { findMany: vi.fn(), updateMany: vi.fn() },
  appointment: { findUnique: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ SMS_ENABLED: "true" }) }));
vi.mock("@/lib/observability", () => ({ logEvent: vi.fn() }));

const fetchMock = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  db.$transaction.mockImplementation(fn => fn(db));
  db.smsLog.findMany.mockResolvedValue([{
    id: "a", appointmentId: "b", status: "FAILED", providerRef: "retry:2:1",
    phone: "00000000000", type: "CONFIRMATION", message: "test",
  }]);
  db.appointment.findUnique.mockResolvedValue({ status: "CONFIRMED" });
  db.smsLog.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => { vi.unstubAllGlobals(); });

test("a failed third attempt is terminal and does not store provider errors", async () => {
  fetchMock.mockRejectedValue(new Error("private"));
  expect((await processSmsOutbox()).failed).toBe(1);
  const [claim, result] = db.smsLog.updateMany.mock.calls;
  expect(result[0].where.providerRef).toBe(claim[0].data.providerRef);
  expect(result[0].data.providerRef).toBe("exhausted");
  expect(result[0].data.errorMessage).not.toContain("private");
});

test("losing a claim or observing a cancellation prevents dispatch", async () => {
  db.smsLog.updateMany.mockResolvedValueOnce({ count: 0 });
  expect((await processSmsOutbox()).processed).toBe(0);
  db.appointment.findUnique.mockResolvedValue({ status: "CANCELLED" });
  expect((await processSmsOutbox()).skipped).toBe(1);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a database error after provider acceptance is not a provider rejection", async () => {
  fetchMock.mockResolvedValue({ text: async () => "00 accepted" });
  db.$transaction.mockRejectedValue(new Error("commit failed"));
  await expect(processSmsOutbox()).rejects.toThrow("commit failed");
  expect(db.smsLog.updateMany).toHaveBeenCalledTimes(1);
});
