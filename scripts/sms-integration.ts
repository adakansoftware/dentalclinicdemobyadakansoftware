import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dateOnlyToDbDate, getTomorrowDateInTurkey } from "../src/lib/date";

async function main() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.username, "clinic_test");
  assert.equal(url.pathname, "/clinic_sms_test");
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.search, "");
  process.env.DATABASE_URL = process.env.DIRECT_URL = url.href;
  process.env.SESSION_SECRET = randomUUID();
  // Install the stub before loading any module that reads provider configuration.
  let requests = 0;
  let timeout = false;
  globalThis.fetch = async () => {
    requests++;
    if (timeout) throw new Error("simulated timeout");
    return Response.json({ code: "00", jobid: "fake-job" });
  };
  process.env.NETGSM_USERNAME = process.env.NETGSM_PASSWORD = process.env.NETGSM_HEADER = "test";
  process.env.SMS_ENABLED = "true";
  const { prisma } = await import("../src/lib/prisma");
  const { sendSms, processSmsOutbox } = await import("../src/lib/sms");
  const id = randomUUID();
  try {
    assert.equal(await prisma.smsLog.count(), 0, "Use a dedicated empty SMS test database");
    const labels = { id, slug: id, nameTr: "Test", nameEn: "Test" };
    await prisma.service.create({ data: { ...labels, descriptionTr: "", descriptionEn: "",
      shortDescTr: "", shortDescEn: "" } });
    await prisma.specialist.create({ data: { ...labels, titleTr: "", titleEn: "", biographyTr: "", biographyEn: "" } });
    await prisma.appointment.create({ data: {
      id, serviceId: id, specialistId: id, status: "CONFIRMED",
      date: dateOnlyToDbDate(getTomorrowDateInTurkey()), startTime: "10:00", endTime: "10:30",
      patientName: "Test", patientPhone: "00000000000",
    } });
    const message = { appointmentId: id, phone: "00000000000", message: "local test" };
    const enqueued = await Promise.all(Array.from({ length: 20 }, () =>
      sendSms({ ...message, type: "REMINDER" })));
    assert.equal(enqueued.filter(Boolean).length, 1);
    const results = await Promise.all(Array.from({ length: 20 }, () => processSmsOutbox(1)));
    assert.equal(results.reduce((n, result) => n + result.sent, 0), 1);
    assert.equal(requests, 1);
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id } })).smsSent, true);
    timeout = true;
    await sendSms({ ...message, type: "CONFIRMATION" });
    const failed = await processSmsOutbox();
    assert.equal(failed.failed, 1);
    assert.equal((await processSmsOutbox()).processed, 0);
    assert.equal(requests, 2);
    assert.equal(await prisma.smsLog.count({ where: { appointmentId: id, providerRef: "review" } }), 1);
    console.log("20 schedulers, 20 workers, 1 reminder. Timeout quarantined, no duplicate.");
  } finally {
    await prisma.appointment.deleteMany({ where: { id } });
    await prisma.specialist.deleteMany({ where: { id } });
    await prisma.service.deleteMany({ where: { id } });
    await prisma.$disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
