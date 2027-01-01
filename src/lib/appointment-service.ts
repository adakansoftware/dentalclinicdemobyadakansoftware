import { normalizePatientPhone, phoneLookupVariants } from "@/lib/patient-phone";
import { prisma } from "@/lib/prisma";
import { lockSchedule } from "@/lib/appointment-conflicts";
import { canTransitionAppointmentStatus } from "@/lib/appointment-state";
import { getAvailableSlotsFromDb } from "@/lib/slots";
import { dateOnlyToDbDate, dateToIsoDate, getTodayDateInTurkey, getCurrentMinutesInTurkey } from "@/lib/date";
import { enqueueStatusSms } from "@/lib/sms";
import { getSiteSettings } from "@/lib/settings";
import { BackendError } from "@/lib/backend-errors";
import type { PublicAppointmentLookupItem } from "@/types";

function normalizeNameForComparison(name: string) {
  return name
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

type Candidate = {
  status: "PENDING" | "CONFIRMED";
  id: string;
  patientName: string;
  specialistId: string;
  startTime: string;
  date: Date;
  updatedAt: Date;
};

function isUpcoming(date: string, time: string, now = new Date()) {
  const today = getTodayDateInTurkey(now);
  const [hours, minutes] = time.split(":").map(Number);
  return date > today || (date === today && hours * 60 + minutes > getCurrentMinutesInTurkey(now));
}

// Filter the name before limiting results: families can share a phone number.
export async function findPatientVisits(input: {
  patientPhone: string; patientName: string; date?: string;
}) {
  const variants = phoneLookupVariants(input.patientPhone);
  const from = input.date ?? getTodayDateInTurkey();
  const rows = await prisma.$queryRaw<Candidate[]>`
    SELECT id, "status", "patientName", "specialistId", "startTime", "date", "updatedAt"
    FROM "Appointment"
    WHERE "date" >= ${from}::date
      AND (${!input.date} OR "date" = ${from}::date)
      AND "status" IN ('PENDING', 'CONFIRMED')
      AND regexp_replace("patientPhone", '[^0-9]', '', 'g') = ANY(${variants}::text[])
    ORDER BY "date", "startTime", id
  `;
  const name = normalizeNameForComparison(input.patientName);
  return rows.filter(row => normalizeNameForComparison(row.patientName) === name &&
    isUpcoming(dateToIsoDate(row.date), row.startTime));
}

export interface CreateAppointmentRecordInput {
  serviceId: string;
  specialistId: string;
  date: string;
  startTime: string;
  endTime: string;
  patientName: string;
  patientPhone: string;
  patientEmail: string;
  patientNote: string;
  patientLanguage: "TR" | "EN";
}

export async function createAppointmentRecord(input: CreateAppointmentRecordInput) {
  return prisma.$transaction(async (tx) => {
    await lockSchedule(tx, input.specialistId);
    const slots = await getAvailableSlotsFromDb(tx, input.specialistId, input.date, input.serviceId);
    const slot = slots.find((item) => item.available && item.startTime === input.startTime);
    if (!input.serviceId || !slot || slot.endTime !== input.endTime) {
      throw new BackendError("SLOT_UNAVAILABLE", "Requested slot is no longer available", {
        specialistId: input.specialistId,
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
      });
    }

    return tx.appointment.create({
      data: {
        serviceId: input.serviceId,
        specialistId: input.specialistId,
        date: dateOnlyToDbDate(input.date),
        startTime: input.startTime,
        endTime: slot.endTime,
        patientName: input.patientName,
        patientPhone: input.patientPhone,
        patientEmail: input.patientEmail,
        patientNote: input.patientNote,
        patientLanguage: input.patientLanguage,
        status: "PENDING",
        history: { create: { actor: "PATIENT", nextStatus: "PENDING" } },
      },
    });
  });
}

export interface UpdateAppointmentStatusRecordInput {
  adminId: string;
  id: string;
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED";
  adminNote?: string;
}

export async function updateAppointmentStatusRecord(input: UpdateAppointmentStatusRecordInput) {
  const settings = await getSiteSettings();
  return prisma.$transaction(async (tx) => {
    const appointment = await tx.appointment.findUnique({ where: { id: input.id } });
    if (!appointment) throw new BackendError("APPOINTMENT_NOT_FOUND");
    if (!canTransitionAppointmentStatus(appointment.status, input.status)) {
      throw new BackendError("APPOINTMENT_STATUS_CONFLICT");
    }

    await lockSchedule(tx, appointment.specialistId);
    const changed = appointment.status !== input.status;
    if (changed && (input.status === "PENDING" || input.status === "CONFIRMED")) {
      const slots = await getAvailableSlotsFromDb(
        tx, appointment.specialistId, dateToIsoDate(appointment.date), appointment.serviceId, appointment
      );
      if (!slots.some(slot => slot.available && slot.startTime === appointment.startTime &&
        slot.endTime === appointment.endTime)) {
        throw new BackendError("APPOINTMENT_STATUS_CONFLICT");
      }
    }

    // Reject stale decisions, including edits made while waiting for the schedule lock.
    const result = await tx.appointment.updateMany({
      where: { id: input.id, status: appointment.status, updatedAt: appointment.updatedAt },
      data: {
        status: input.status,
        adminNote: input.adminNote,
        ...(changed ? { smsSent: false } : {}),
      },
    });
    if (!result.count) throw new BackendError("APPOINTMENT_STATUS_CONFLICT");
    const updatedAppointment = await tx.appointment.findUniqueOrThrow({ where: { id: input.id } });
    if (changed) {
      await tx.appointmentHistory.create({
        data: {
          appointmentId: input.id, previousStatus: appointment.status, nextStatus: input.status,
          actor: "ADMIN", adminId: input.adminId,
        },
      });
      await enqueueStatusSms(tx, updatedAppointment, settings);
    }
    return { previousAppointment: appointment, updatedAppointment };
  });
}

export interface CancelAppointmentByPhoneRecordInput {
  patientName: string;
  patientPhone: string;
  date: string;
  targetId: string;
  targetVersion: Date;
}

export async function cancelAppointmentByPhoneRecord(input: CancelAppointmentByPhoneRecordInput) {
  const matches = await findPatientVisits(input);
  const appointment = matches[0];
  if (!appointment) return null;
  if (matches.length !== 1 || appointment.id !== input.targetId ||
      appointment.updatedAt.getTime() !== input.targetVersion.getTime()) {
    throw new BackendError("APPOINTMENT_CANCEL_CONFLICT");
  }
  const settings = await getSiteSettings();
  return prisma.$transaction(async (tx) => {
    await lockSchedule(tx, appointment.specialistId);
    if (!isUpcoming(input.date, appointment.startTime)) throw new BackendError("APPOINTMENT_CANCEL_CONFLICT");
    const result = await tx.appointment.updateMany({
      where: {
        id: appointment.id, updatedAt: appointment.updatedAt,
        status: appointment.status, date: dateOnlyToDbDate(input.date),
      },
      data: { status: "CANCELLED" },
    });
    if (!result.count) throw new BackendError("APPOINTMENT_CANCEL_CONFLICT");
    const cancelled = await tx.appointment.findUniqueOrThrow({ where: { id: appointment.id } });
    await tx.appointmentHistory.create({
      data: {
        appointmentId: appointment.id, previousStatus: appointment.status,
        nextStatus: "CANCELLED", actor: "PATIENT",
      },
    });
    await enqueueStatusSms(tx, cancelled, settings);
    return cancelled;
  });
}

export interface LookupAppointmentsByPhoneRecordInput {
  patientName: string;
  patientPhone: string;
  patientLanguage: "TR" | "EN";
  visitIds: string[];
}

export async function lookupAppointmentsByPhoneRecord(
  input: LookupAppointmentsByPhoneRecordInput
): Promise<PublicAppointmentLookupItem[]> {
  const normalizedPhone = normalizePatientPhone(input.patientPhone);
  const normalizedName = normalizeNameForComparison(input.patientName);
  const matchingIds = input.visitIds.slice(0, 50);
  const appointments = matchingIds.length
    ? await prisma.appointment.findMany({
        where: {
          id: {
            in: matchingIds,
          },
          status: { in: ["PENDING", "CONFIRMED"] },
        },
        select: {
          id: true, patientPhone: true, patientName: true, date: true, startTime: true, endTime: true, status: true,
          service: {
            select: {
              nameTr: true,
              nameEn: true,
            },
          },
          specialist: {
            select: {
              nameTr: true,
              nameEn: true,
            },
          },
        },
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
      })
    : [];

  return appointments
    .filter(
      (appointment) =>
        normalizePatientPhone(appointment.patientPhone) === normalizedPhone &&
        normalizeNameForComparison(appointment.patientName) === normalizedName &&
        isUpcoming(dateToIsoDate(appointment.date), appointment.startTime)
    )
    .map((appointment) => ({
      id: appointment.id,
      date: dateToIsoDate(appointment.date),
      startTime: appointment.startTime,
      endTime: appointment.endTime,
      status: appointment.status,
      serviceName: input.patientLanguage === "EN" ? appointment.service.nameEn : appointment.service.nameTr,
      specialistName: input.patientLanguage === "EN" ? appointment.specialist.nameEn : appointment.specialist.nameTr,
    }));
}
