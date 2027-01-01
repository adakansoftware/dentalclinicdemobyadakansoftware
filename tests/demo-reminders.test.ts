import { expect, test, vi } from "vitest";
import { GET } from "@/app/api/cron/reminders/route";

const lease = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/distributed-security-store", () => ({ claimDistributedLease: lease }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ SMS_ENABLED: "false", CRON_SECRET: "demo" }) }));
vi.mock("@/lib/endpoint-guard", () => ({
  getEndpointBlockDecisionAsync: async () => ({ blocked: false }),
  checkEndpointRateLimitAsync: async () => ({ allowed: true }),
  authorizeBearerSecret: () => true,
}));

test("disabled reminders return before taking a lease or reading patient records", async () => {
  const response = await GET(new Request("http://localhost/api/cron/reminders"));
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({ disabled: true, total: 0, enqueued: 0, sent: 0 });
  expect(lease).not.toHaveBeenCalled();
});
