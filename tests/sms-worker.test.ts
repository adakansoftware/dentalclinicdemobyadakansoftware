import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { processSmsOutbox, sendNetgsm } from "@/lib/sms";

const db = vi.hoisted(() => ({
  smsLog: { findMany: vi.fn(), updateMany: vi.fn() },
  appointment: { findUnique: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ SMS_ENABLED: "true", NETGSM_USERNAME: "demo", NETGSM_PASSWORD: "test-secret", NETGSM_HEADER: "TEST" }) }));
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
  db.appointment.findUnique.mockResolvedValue({ status: "CONFIRMED", date: new Date("2099-01-01"), startTime: "10:00" });
  db.smsLog.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test("a failed third attempt is terminal and does not store provider errors", async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ code: "30", description: "private" }) });
  expect((await processSmsOutbox()).failed).toBe(1);
  const [, claim, result] = db.smsLog.updateMany.mock.calls;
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
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ code: "00", jobid: "accepted" }) });
  db.$transaction.mockRejectedValue(new Error("commit failed"));
  await expect(processSmsOutbox()).rejects.toThrow("commit failed");
  expect(db.smsLog.updateMany).toHaveBeenCalledTimes(2);
  expect(db.smsLog.updateMany.mock.calls[1][0].data.providerRef).toMatch(/^dispatching:/);
});

test("the provider receives credentials and SMS content outside the URL", async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ code: "00", jobid: 123 }) });
  expect(await sendNetgsm("05551112233", "private")).toBe("123");
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe("https://api.netgsm.com.tr/sms/rest/v2/send");
  expect(options.method).toBe("POST");
  expect(options.redirect).toBe("error");
  expect(options.headers.Authorization).toMatch(/^Basic /);
  expect(JSON.parse(options.body).messages).toEqual([{ no: "905551112233", msg: "private" }]);
});

test("an invalid provider acknowledgment cannot mark a message sent", async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ code: "00" }) });
  await expect(sendNetgsm("05551112233", "private")).rejects.toThrow("acknowledge");
});

test("a page of deferred retries does not hide a ready message with the same timestamp", async () => {
  const createdAt = new Date();
  const waiting = Array.from({ length: 24 }, (_, i) => ({
    id: String(i).padStart(2, "0"), status: "FAILED", createdAt,
    providerRef: "retry:1:" + createdAt.getTime(),
  }));
  db.smsLog.findMany.mockResolvedValueOnce(waiting);
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ code: "00", jobid: 42 }) });
  expect((await processSmsOutbox(1)).sent).toBe(1);
  expect(db.smsLog.findMany.mock.calls[1][0].where.OR[1]).toEqual({ createdAt, id: { gt: "23" } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a timeout needs receipt reconciliation instead of automatic retries", async () => {
  fetchMock.mockRejectedValue(new Error("timeout"));
  expect((await processSmsOutbox()).failed).toBe(1);
  expect(db.smsLog.updateMany.mock.calls[2][0].data.providerRef).toBe("review");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("an abandoned provider handoff is quarantined without another send", async () => {
  db.smsLog.findMany.mockResolvedValue([{ id: "a", status: "PENDING", providerRef: "dispatching:1" }]);
  expect((await processSmsOutbox()).failed).toBe(1);
  expect(db.smsLog.updateMany.mock.calls[0][0].data.providerRef).toBe("review");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("invalidating a message between claim and handoff stops delivery", async () => {
  db.smsLog.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  expect((await processSmsOutbox()).skipped).toBe(1);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each(["2026-01-14", "2026-01-15"])("expired confirmation on %s is retired without sending", async date => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-15T07:00:00Z"));
  db.appointment.findUnique.mockResolvedValue({ status: "CONFIRMED", date: new Date(date), startTime: "10:00" });
  expect((await processSmsOutbox()).skipped).toBe(1);
  expect(db.smsLog.updateMany.mock.calls[1][0].data.providerRef).toBe("obsolete");
  expect(fetchMock).not.toHaveBeenCalled();
});
