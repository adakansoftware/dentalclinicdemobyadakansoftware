import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

// The smoke runner supplies its isolated Prisma client and loopback Next server.
export async function testBookingBrowser(prisma, base) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const assignment = await prisma.specialistService.findFirstOrThrow({
    where: { service: { durationMinutes: 60, isActive: true }, specialist: { isActive: true } },
  });
  const { serviceId, specialistId } = assignment;
  const params = new URLSearchParams({ service: serviceId, specialist: specialistId });
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() + 8 - monday.getUTCDay());
  const day = monday.toISOString().slice(0, 10);
  const name = "Test " + randomUUID();
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ timezoneId: "Europe/Istanbul" });
    page.setDefaultTimeout(12_000);
    await page.route("**/*", route => new URL(route.request().url()).origin === base
      ? route.continue() : route.abort());
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const step = page.locator(".step-shell");
    async function openSchedule(path) {
      await page.goto(base + path + "?" + params, { waitUntil: "networkidle" });
      await step.locator("input[type=date]").fill(day);
      await step.locator(".slot-card").first().waitFor();
    }
    await openSchedule("/appointment");
    await step.getByRole("button", { name: "09:00", exact: true }).click();
    await step.locator(".btn-primary").click();
    await step.locator("textarea").fill("Synthetic booking");
    await step.locator(".btn-primary").click();
    await step.locator("[name=patientName]").fill(name);
    await step.locator("[name=patientPhone]").fill("05551112233");
    // Respect the production form-age guard.
    await delay(1300);
    await step.locator("button[type=submit]").click();
    await page.locator(".success-panel").waitFor();
    const rows = await prisma.appointment.findMany({
      where: { patientName: name, specialistId, serviceId },
      select: { startTime: true, endTime: true, status: true, history: { select: { nextStatus: true } } },
    });
    assert.deepEqual(rows, [{ startTime: "09:00", endTime: "10:00", status: "PENDING",
      history: [{ nextStatus: "PENDING" }] }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await openSchedule("/en/appointment");
    for (const time of ["09:00", "09:30", "10:00"]) {
      assert.equal(await step.getByRole("button", { name: time, exact: true }).isDisabled(), time !== "10:00");
    }
    assert.deepEqual(errors, []);
    console.log("Browser booking passed: 60-minute treatment, history, mobile availability.");
  } finally {
    await browser.close();
    await prisma.appointment.deleteMany({ where: { patientName: name, specialistId, serviceId } });
  }
}
