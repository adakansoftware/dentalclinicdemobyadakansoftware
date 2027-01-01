import { beforeEach, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import { getAdminFromSession, requireAdmin } from "@/lib/auth";
import { hashAdminSessionGuard } from "@/lib/session-guard";

const db = vi.hoisted(() => ({ findFirst: vi.fn(), updateMany: vi.fn() }));
const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar, headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("login required"); } }));
vi.mock("@/lib/prisma", () => ({ prisma: { adminSession: db } }));
vi.mock("@/lib/env", () => ({ getOptionalEnv: () => ({}) }));
vi.mock("@/lib/observability", () => ({ logEvent: vi.fn() }));
vi.mock("@/lib/safe-query", () => ({ safeQuery: (_: string, fn: () => unknown) => fn() }));

const token = "a".repeat(64);
const digest = createHash("sha256").update(token).digest("hex");
beforeEach(() => {
  vi.resetAllMocks();
  jar.get.mockImplementation(key => ({ value: key === "admin_session" ? token :
    hashAdminSessionGuard(token, "unknown|unknown") }));
  db.findFirst.mockResolvedValue({ id: "s", token: digest, createdAt: new Date(0),
    expiresAt: new Date(Date.now() + 60000), admin: { id: "admin" } });
});

test("rendering a page never rotates an old session", async () => {
  expect(await getAdminFromSession()).toEqual({ id: "admin" });
  expect(db.findFirst.mock.calls[0][0].where).toEqual({ token: digest });
  expect(db.updateMany).not.toHaveBeenCalled();
  expect(jar.set).not.toHaveBeenCalled();
});

test("invalid binding on a page denies access without mutating cookies", async () => {
  jar.get.mockReturnValue({ value: token });
  expect(await getAdminFromSession()).toBeNull();
  expect(jar.delete).not.toHaveBeenCalled();
});

test("only the action winning rotation issues new cookies", async () => {
  db.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  expect(await requireAdmin(true)).toEqual({ id: "admin" });
  expect(db.updateMany.mock.calls[0][0].where).toMatchObject({ id: "s", token: digest });
  await expect(requireAdmin(true)).rejects.toThrow("login required");
  expect(jar.set).toHaveBeenCalledTimes(2);
});
