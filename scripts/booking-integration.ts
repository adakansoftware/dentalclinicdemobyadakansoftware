import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dateOnlyToDbDate, getDayOfWeekFromDate, getTomorrowDateInTurkey } from "../src/lib/date";

async function main() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.username, "clinic_test");
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.search, "");
  process.env.DATABASE_URL = process.env.DIRECT_URL = url.href;
  process.env.SMS_ENABLED = "false";
  process.env.SESSION_SECRET = randomUUID();
  const { prisma } = await import("../src/lib/prisma");
  const { createAppointmentRecord, updateAppointmentStatusRecord, cancelAppointmentByPhoneRecord, findPatientVisits } = await import("../src/lib/appointment-service");
  const id = randomUUID();
  const date = getTomorrowDateInTurkey();
  const patient = { patientName: id, patientPhone: "05551112233", patientEmail: "",
    patientLanguage: "TR" as const, patientNote: "", serviceId: id, specialistId: id };
  try {
    const labels = { id, slug: id, nameTr: "Test", nameEn: "Test" };
    await prisma.service.create({ data: { ...labels, durationMinutes: 60, descriptionTr: "",
      descriptionEn: "", shortDescTr: "", shortDescEn: "" } });
    await prisma.specialist.create({ data: { ...labels, titleTr: "", titleEn: "", biographyEn: "",
      biographyTr: "", specialistServices: { create: { serviceId: id } },
      workingHours: { create: { dayOfWeek: getDayOfWeekFromDate(date), startTime: "08:00", endTime: "17:00" } } } });
    const book = (startTime: string, endTime: string) =>
      createAppointmentRecord({ ...patient, date, startTime, endTime });
    // Use a distinct patient to race both cancellation paths for the same visit.
    const racePatient = { ...patient, patientName: randomUUID() };
    const race = await createAppointmentRecord({
      ...racePatient, date, startTime: "11:00", endTime: "12:00",
    });
    const attemptsToCancel = await Promise.allSettled([
      cancelAppointmentByPhoneRecord({ ...racePatient, date, targetId: race.id, targetVersion: race.updatedAt }),
      updateAppointmentStatusRecord({ id: race.id, status: "CANCELLED", adminId: "test-admin" }),
    ]);
    for (const result of attemptsToCancel) {
      if (result.status === "rejected") {
        assert.ok(["APPOINTMENT_CANCEL_CONFLICT", "APPOINTMENT_STATUS_CONFLICT"].includes(result.reason.code));
      }
    }
    const transitions = await prisma.appointmentHistory.findMany({
      where: { appointmentId: race.id }, orderBy: { id: "asc" }, select: { nextStatus: true },
    });
    assert.deepEqual(transitions.map(t => t.nextStatus), ["PENDING", "CANCELLED"]);
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: race.id } })).status, "CANCELLED");

    // Exercise the actual history_actor CHECK after a successful status UPDATE.
    const rollback = await book("12:00", "13:00");
    await assert.rejects(updateAppointmentStatusRecord({
      id: rollback.id, status: "CONFIRMED",
      // @ts-expect-error deliberately invalid actor to check transactional rollback
      adminId: null,
    }), /history_actor/);
    const untouched = await prisma.appointment.findUniqueOrThrow({
      where: { id: rollback.id }, include: { history: true, smsLogs: true },
    });
    assert.equal(untouched.status, "PENDING");
    assert.equal(untouched.history.length, 1);
    assert.equal(untouched.smsLogs.length, 0);
    await updateAppointmentStatusRecord({ id: rollback.id, status: "CANCELLED", adminId: "test-admin" });
    console.log("Concurrent cancellation and failed history write rollback passed.");
    const yesterday = dateOnlyToDbDate(date);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    await prisma.appointment.create({
      data: { ...patient, date: yesterday, startTime: "09:00", endTime: "11:00" },
    });
    const attempts = await Promise.allSettled(Array.from({ length: 50 }, (_, i) =>
      i % 2 ? book("09:00", "10:00") : book("09:30", "10:30")));
    const winners = attempts.filter(r => r.status === "fulfilled");
    for (const r of attempts) if (r.status === "rejected") assert.equal(r.reason.code, "SLOT_UNAVAILABLE");
    assert.equal(winners.length, 1);
    const row = winners[0].value;
    const insert = (startTime: string, endTime: string) => prisma.appointment.create({
      data: { ...patient, date: dateOnlyToDbDate(date), startTime, endTime },
    });
    await assert.rejects(insert("09:45", "10:15"), /appointment_active_no_overlap/);
    const adjacent = await insert(row.endTime, "11:00");
    await updateAppointmentStatusRecord({ id: row.id, status: "CONFIRMED", adminId: "test-admin" });
    const queued = await prisma.smsLog.create({
      data: { appointmentId: row.id, type: "CONFIRMATION", phone: patient.patientPhone, message: "test" },
    });
    await updateAppointmentStatusRecord({ id: row.id, status: "CONFIRMED", adminId: "test-admin", adminNote: "test" });
    const message = () => prisma.smsLog.findUniqueOrThrow({ where: { id: queued.id } });
    assert.equal((await message()).status, "PENDING");
    await updateAppointmentStatusRecord({ id: row.id, status: "CANCELLED", adminId: "test-admin" });
    assert.equal((await message()).providerRef, "obsolete");
    const history = await prisma.appointmentHistory.findMany({
      where: { appointmentId: row.id }, orderBy: { id: "asc" },
      select: { previousStatus: true, nextStatus: true, actor: true, adminId: true },
    });
    assert.deepEqual(history, [
      { previousStatus: null, nextStatus: "PENDING", actor: "PATIENT", adminId: null },
      { previousStatus: "PENDING", nextStatus: "CONFIRMED", actor: "ADMIN", adminId: "test-admin" },
      { previousStatus: "CONFIRMED", nextStatus: "CANCELLED", actor: "ADMIN", adminId: "test-admin" },
    ]);
    const other = await book("13:00", "14:00");
    await prisma.appointment.update({ where: { id: other.id }, data: { patientName: "another" } });
    assert.deepEqual((await findPatientVisits({ ...patient, date })).map(v => v.id), [adjacent.id]);
    const cancelInput = { ...patient, patientPhone: "+90 555 111 22 33", date,
      targetId: adjacent.id, targetVersion: adjacent.updatedAt };
    await assert.rejects(cancelAppointmentByPhoneRecord({ ...cancelInput, targetId: row.id }),
      { code: "APPOINTMENT_CANCEL_CONFLICT" });
    const cancelled = await cancelAppointmentByPhoneRecord(cancelInput);
    assert.equal(cancelled?.startTime, row.endTime);
    assert.equal(await prisma.appointmentHistory.count({
      where: { appointmentId: cancelled?.id, actor: "PATIENT", nextStatus: "CANCELLED" },
    }), 1);
    await book(row.startTime, row.endTime);
    const legacy = await book("14:00", "15:00");
    const confirm = () => updateAppointmentStatusRecord({
      id: legacy.id, status: "CONFIRMED", adminId: "test-admin",
    });
    await prisma.service.update({ where: { id }, data: { durationMinutes: 90 } });
    await assert.rejects(confirm(), { code: "APPOINTMENT_STATUS_CONFLICT" });
    await prisma.service.update({ where: { id }, data: { durationMinutes: 30 } });
    await prisma.workingHour.updateMany({ where: { specialistId: id }, data: { slotMinutes: 50 } });
    const block = await prisma.blockedSlot.create({
      data: { specialistId: id, date: legacy.date, startTime: "14:45", endTime: "15:00", reason: "test" },
    });
    await assert.rejects(confirm(), { code: "APPOINTMENT_STATUS_CONFLICT" });
    await prisma.blockedSlot.delete({ where: { id: block.id } });
    const confirmed = await confirm();
    // With SMS disabled, only the manually injected obsolete fixture may exist.
    assert.deepEqual(await prisma.smsLog.findMany({
      where: { appointment: { specialistId: id } },
      select: { id: true, providerRef: true },
    }), [{ id: queued.id, providerRef: "obsolete" }]);
    assert.equal(confirmed.updatedAppointment.endTime, "15:00");
    assert.equal(await prisma.appointmentHistory.count({ where: { appointmentId: legacy.id } }), 2);
    console.log("History, phone variants, blocked intervals and legacy durations passed.");
    console.log("50 concurrent requests: 1 accepted, 49 conflicts. DB overlap, adjacency and cancellation passed.");
  } finally {
    await prisma.appointment.deleteMany({ where: { specialistId: id } });
    await prisma.specialist.deleteMany({ where: { id } });
    await prisma.service.deleteMany({ where: { id } });
    await prisma.$disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
