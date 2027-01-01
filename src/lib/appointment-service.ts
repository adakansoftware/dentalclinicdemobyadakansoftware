import { normalizePatientPhone, phoneLookupVariants } from "@/lib/patient-phone";
import { prisma } from "@/lib/prisma";
import { lockSchedule } from "@/lib/appointment-conflicts";
import { canTransitionAppointmentStatus } from "@/lib/appointment-state";
import { getAvailableSlotsFromDb } from "@/lib/slots";
import { compareDateStrings, dateOnlyToDbDate, dateToIsoDate, getUtcRangeForTurkeyDate } from "@/lib/date";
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

async function getAppointmentIdsByNormalizedPhone(params: {
  normalizedPhone: string;
  startUtc: Date;
  endUtc?: Date;
  activeOnly?: boolean;
  limit: number;
}) {
  const variants = phoneLookupVariants(params.normalizedPhone);
  const rows =
    params.activeOnly && params.endUtc
      ? await prisma.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM "Appointment"
          WHERE "date" >= ${params.startUtc}
            AND "date" <= ${params.endUtc}
            AND "status" IN ('PENDING', 'CONFIRMED')
            AND regexp_replace("patientPhone", '\\D', '', 'g') = ANY(${variants}::text[])
          ORDER BY "date" ASC, "startTime" ASC
          LIMIT ${params.limit}
        `
      : await prisma.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM "Appointment"
          WHERE "date" >= ${params.startUtc}
            AND regexp_replace("patientPhone", '\\D', '', 'g') = ANY(${variants}::text[])
          ORDER BY "date" ASC, "startTime" ASC
          LIMIT ${params.limit}
        `;

  return rows.map((row) => row.id);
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
        tx, appointment.specialistId, dateToIsoDate(appointment.date), appointment.serviceId, appointment.id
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
}

export async function cancelAppointmentByPhoneRecord(input: CancelAppointmentByPhoneRecordInput) {
  const normalizedPhone = normalizePatientPhone(input.patientPhone);
  const normalizedName = normalizeNameForComparison(input.patientName);
  const { startUtc, endUtc } = getUtcRangeForTurkeyDate(input.date);

  const matchingIds = await getAppointmentIdsByNormalizedPhone({
    normalizedPhone,
    startUtc,
    endUtc,
    activeOnly: true,
    limit: 20,
  });

  const activeAppointments = matchingIds.length
    ? await prisma.appointment.findMany({
        where: {
          id: {
            in: matchingIds,
          },
        },
        orderBy: {
          startTime: "asc",
        },
      })
    : [];

  const matchingAppointments = activeAppointments.filter(
    (appointment) =>
      normalizePatientPhone(appointment.patientPhone) === normalizedPhone &&
      normalizeNameForComparison(appointment.patientName) === normalizedName
  );

  if (matchingAppointments.length > 1) {
    throw new BackendError("APPOINTMENT_CANCEL_CONFLICT", "Multiple matching appointments found", {
      date: input.date,
    });
  }

  const appointment = matchingAppointments[0] ?? null;
  if (!appointment) {
    return null;
  }

  const settings = await getSiteSettings();
  return prisma.$transaction(async (tx) => {
    await lockSchedule(tx, appointment.specialistId);
    const result = await tx.appointment.updateMany({
      where: {
        id: appointment.id, updatedAt: appointment.updatedAt,
        status: { in: ["PENDING", "CONFIRMED"] },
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
  fromDate: string;
}

export async function lookupAppointmentsByPhoneRecord(
  input: LookupAppointmentsByPhoneRecordInput
): Promise<PublicAppointmentLookupItem[]> {
  const normalizedPhone = normalizePatientPhone(input.patientPhone);
  const normalizedName = normalizeNameForComparison(input.patientName);
  const { startUtc } = getUtcRangeForTurkeyDate(input.fromDate);

  const matchingIds = await getAppointmentIdsByNormalizedPhone({
    normalizedPhone,
    startUtc,
    limit: 50,
  });

  const appointments = matchingIds.length
    ? await prisma.appointment.findMany({
        where: {
          id: {
            in: matchingIds,
          },
        },
        include: {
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
        compareDateStrings(dateToIsoDate(appointment.date), input.fromDate) >= 0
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
