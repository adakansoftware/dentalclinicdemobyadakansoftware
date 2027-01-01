import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { requirePatientAccess } from "@/lib/patient-access";

const mocks = vi.hoisted(() => ({
  send: vi.fn(), allow: vi.fn(), create: vi.fn(), deleteMany: vi.fn(),
  env: { SMS_ENABLED: "true", NEXT_PUBLIC_SITE_URL: "https://example.test", SESSION_SECRET: "test-only" },
}));
vi.mock("@/lib/security", () => ({ enforceRateLimitByKeyAsync: mocks.allow }));
vi.mock("@/lib/env", () => ({ getEnv: () => mocks.env }));
vi.mock("@/lib/sms", () => ({ sendNetgsm: mocks.send }));
vi.mock("@/lib/prisma", () => ({ prisma: { securityState: mocks } }));

const user = { visits: [{ id: "one", updatedAt: new Date(0) }], patientName: "Test", patientPhone: "05551112233", patientLanguage: "TR" as const };
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  mocks.env.SMS_ENABLED = "true";
  mocks.allow.mockResolvedValue(true);
  const rows = new Map();
  mocks.create.mockImplementation(({ data }) => rows.set(data.key, data));
  mocks.deleteMany.mockImplementation(({ where }) => {
    const row = rows.get(where.key);
    if (!row || (where.value && (row.value !== where.value || row.expiresAt <= where.expiresAt.gt))) {
      return { count: 0 };
    }
    rows.delete(where.key);
    return { count: 1 };
  });
});
afterEach(() => { vi.useRealTimers(); });

async function requestLink() {
  expect(await requirePatientAccess(user, null)).toContain("SMS");
  const token = mocks.send.mock.calls[0][1].split("#verify=")[1];
  expect(token).toHaveLength(32);
  const stored = JSON.stringify(mocks.create.mock.calls);
  expect(stored).not.toContain(token);
  expect(stored).not.toContain(user.patientPhone);
  return token;
}

test("a lookup link cannot authorize cancellation, another patient or a second submission", async () => {
  const token = await requestLink();
  expect(await requirePatientAccess({ ...user, date: "2030-01-01" }, token)).toBeTruthy();
  expect(await requirePatientAccess({ ...user, patientName: "Other" }, token)).toBeTruthy();
  expect(await requirePatientAccess({ ...user, patientPhone: "+90 555 111 22 33" }, token)).toBeNull();
  expect(await requirePatientAccess(user, token)).toBeTruthy();
});

test("links expire after five minutes", async () => {
  const token = await requestLink();
  vi.advanceTimersByTime(300_000);
  expect(await requirePatientAccess(user, token)).toBeTruthy();
});

test("disabled notifications and rate limits do not grant access", async () => {
  mocks.allow.mockResolvedValue(false);
  expect(await requirePatientAccess(user, null)).toBeTruthy();
  mocks.env.SMS_ENABLED = "false";
  expect(await requirePatientAccess(user, null)).toBeTruthy();
  expect(mocks.send).not.toHaveBeenCalled();
});

test("a cancellation link is bound to the original visit and version", async () => {
  const cancel = { ...user, date: "2030-01-01" };
  await requirePatientAccess(cancel, null);
  const token = mocks.send.mock.calls[0][1].split("#verify=")[1];
  for (const visit of [{ id: "replacement", updatedAt: new Date(0) }, { id: "one", updatedAt: new Date(1) }]) {
    expect(await requirePatientAccess({ ...cancel, visits: [visit] }, token)).toBeTruthy();
  }
  expect(await requirePatientAccess(cancel, token)).toBeNull();
});

test("no matches and ambiguous cancellations do not generate SMS charges", async () => {
  const notice = await requirePatientAccess({ ...user, visits: [] }, null);
  expect(await requirePatientAccess({ ...user, date: "2030-01-01", visits: [...user.visits, ...user.visits] }, null)).toBe(notice);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(await requirePatientAccess(user, null)).toBe(notice);
});
