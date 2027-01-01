"use server";

import { normalizePatientPhone } from "@/lib/patient-phone";
import { z } from "zod";
import {
  cancelAppointmentSchema,
  createAppointmentSchema,
  lookupAppointmentsSchema,
} from "@/lib/action-schemas";
import { requirePatientAccess } from "@/lib/patient-access";
import {
  cancelAppointmentByPhoneRecord,
  createAppointmentRecord,
  findPatientVisits,
  lookupAppointmentsByPhoneRecord,
  updateAppointmentStatusRecord,
} from "@/lib/appointment-service";
import { BackendError, isBackendError } from "@/lib/backend-errors";
import { buildActionReplayKey, claimActionReplayAsync } from "@/lib/action-replay";
import { getTodayDateInTurkey, compareDateStrings } from "@/lib/date";
import { runAdminMutation } from "@/lib/admin-mutation";
import { logEvent } from "@/lib/observability";
import { runPublicActionGuard } from "@/lib/public-action-guard";
import { enforceRateLimit } from "@/lib/security";
import { getAvailableSlots } from "@/lib/slots";
import { kickSmsOutboxProcessing } from "@/lib/sms";
import { revalidatePath } from "next/cache";
import type { ActionResult, PublicAppointmentLookupItem, TimeSlot } from "@/types";

export async function createAppointmentAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const guardResult = await runPublicActionGuard({
    formData,
    rateLimit: {
      scope: "appointment-create",
      limit: 6,
      windowMs: 15 * 60 * 1000,
      keySuffix: [
        normalizePatientPhone(String(formData.get("patientPhone") ?? "")),
        String(formData.get("date") ?? ""),
        String(formData.get("startTime") ?? ""),
      ].join(":"),
    },
    replayProtection: {
      scope: "appointment-create",
      ttlMs: 20_000,
      values: [
        normalizePatientPhone(String(formData.get("patientPhone") ?? "")),
        String(formData.get("date") ?? ""),
        String(formData.get("startTime") ?? ""),
        String(formData.get("specialistId") ?? ""),
      ],
      duplicateErrorMessage: "Ayni randevu istegi kisa sure once alindi. Lutfen bekleyin.",
    },
    validationErrorMessage: "Istek dogrulanamadi. Lutfen formu tekrar gonderin.",
  });

  if (guardResult) {
    return guardResult;
  }

  const parsed = createAppointmentSchema.safeParse({
    serviceId: formData.get("serviceId"),
    specialistId: formData.get("specialistId"),
    date: formData.get("date"),
    startTime: formData.get("startTime"),
    endTime: formData.get("endTime"),
    patientName: formData.get("patientName"),
    patientPhone: formData.get("patientPhone"),
    patientEmail: formData.get("patientEmail") ?? "",
    patientNote: formData.get("patientNote") ?? "",
    patientLanguage: formData.get("patientLanguage") ?? "TR",
  });

  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? "Hata" };
  }

  const { serviceId, specialistId, date, startTime, endTime, patientLanguage } = parsed.data;

  if (compareDateStrings(date, getTodayDateInTurkey()) < 0) {
    return {
      success: false,
      error: patientLanguage === "EN" ? "Please choose a future date." : "Lutfen ileri bir tarih secin.",
    };
  }

  try {
    const appointment = await createAppointmentRecord({
      serviceId,
      specialistId,
      date,
      startTime,
      endTime,
      patientName: parsed.data.patientName,
      patientPhone: parsed.data.patientPhone,
      patientEmail: parsed.data.patientEmail ?? "",
      patientNote: parsed.data.patientNote ?? "",
      patientLanguage: parsed.data.patientLanguage,
    });

    logEvent({
      event: "appointment_created",
      route: "action:createAppointment",
      meta: {
        appointmentId: appointment.id,
        serviceId,
        specialistId,
        date,
        startTime,
        language: patientLanguage,
      },
    });

    return { success: true, data: { id: appointment.id } };
  } catch (error) {
    if (isBackendError(error, "SLOT_UNAVAILABLE")) {
      return {
        success: false,
        error:
          patientLanguage === "EN"
            ? "This time slot is no longer available. Please choose another time."
            : "Bu zaman dilimi artik uygun degil. Lutfen baska bir saat secin.",
      };
    }

    logEvent({
      level: "error",
      event: "appointment_create_failed",
      route: "action:createAppointment",
      message: error instanceof Error ? error.message : "Unknown appointment creation error",
      meta: {
        serviceId,
        specialistId,
        date,
        startTime,
        endTime,
        language: patientLanguage,
      },
    });

    return {
      success: false,
      error: patientLanguage === "EN" ? "An unexpected error occurred." : "Beklenmeyen bir hata olustu.",
    };
  }
}

const updateStatusSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["PENDING", "CONFIRMED", "CANCELLED", "COMPLETED"]),
  adminNote: z.string().max(1000).optional(),
});

export async function updateAppointmentStatusAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const parsed = updateStatusSchema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
    adminNote: formData.get("adminNote") ?? "",
  });

  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? "Hata" };
  }

  const { id, status, adminNote } = parsed.data;
  const result = await runAdminMutation({
    route: "action:updateAppointmentStatus",
    event: "appointment_status_updated_admin",
    requireStepUp: status === "CANCELLED" || status === "COMPLETED",
    stepUpPassword: String(formData.get("stepUpPassword") ?? ""),
    execute: async (adminId) => {
      const key = buildActionReplayKey("admin-appointment-status", [adminId, id, status, adminNote]);
      if ((await claimActionReplayAsync(key, 15_000)).duplicate) {
        throw new Error("DUPLICATE_APPOINTMENT_UPDATE");
      }
      const { previousAppointment, updatedAppointment } = await updateAppointmentStatusRecord({
        id, status, adminNote, adminId,
      });
      if (previousAppointment.status !== updatedAppointment.status) {
        void kickSmsOutboxProcessing().catch(() => undefined);
      }
      return {
        meta: { appointmentId: id, previousStatus: previousAppointment.status, nextStatus: status },
        revalidate: ["/admin/appointments", "/admin"],
      };
    },
    getErrorMessage: (error) => {
      if (isBackendError(error, "APPOINTMENT_NOT_FOUND")) return "Randevu bulunamadı.";
      if (isBackendError(error, "APPOINTMENT_STATUS_CONFLICT")) {
        return "Randevu veya takvim değişti. Güncel durumu kontrol edin.";
      }
      if (error instanceof Error && error.message === "DUPLICATE_APPOINTMENT_UPDATE") {
        return "Bu işlem zaten alındı. Lütfen kısa bir süre bekleyin.";
      }
      return "Randevu güncellenemedi.";
    },
  });
  return result;
}

export async function getAvailableSlotsAction(specialistId: string, date: string, serviceId: string): Promise<TimeSlot[]> {
  const allowed = await enforceRateLimit({
    scope: "slots-action",
    limit: 24,
    windowMs: 60 * 1000,
    keySuffix: `${specialistId}:${date}`,
  });

  if (!allowed) {
    return [];
  }

  if (!serviceId || serviceId.length > 64) return [];
  return getAvailableSlots(specialistId, date, serviceId);
}

export async function cancelAppointmentByPhoneAction(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult<{ cancelledId: string }>> {
  const guardResult = await runPublicActionGuard<{ cancelledId: string }>({
    formData,
    rateLimit: {
      scope: "appointment-cancel",
      limit: 4,
      windowMs: 15 * 60 * 1000,
      keySuffix: [normalizePatientPhone(String(formData.get("patientPhone") ?? "")), String(formData.get("date") ?? "")].join(":"),
    },
    replayProtection: {
      scope: "appointment-cancel",
      ttlMs: 20_000,
      values: [
        Boolean(formData.get("verification")),
        normalizePatientPhone(String(formData.get("patientPhone") ?? "")),
        String(formData.get("date") ?? ""),
        String(formData.get("patientName") ?? ""),
      ],
      duplicateErrorMessage: "Bu iptal istegi zaten alindi. Lutfen kisa bir sure bekleyin.",
    },
    validationErrorMessage: "Istek dogrulanamadi. Lutfen formu tekrar gonderin.",
    rateLimitErrorMessage: "Cok fazla iptal denemesi yapildi. Lutfen biraz sonra tekrar deneyin.",
  });

  if (guardResult) {
    return guardResult;
  }

  const parsed = cancelAppointmentSchema.safeParse({
    patientName: formData.get("patientName"),
    patientPhone: formData.get("patientPhone"),
    date: formData.get("date"),
    patientLanguage: formData.get("patientLanguage") ?? "TR",
  });

  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? "Hata" };
  }

  const { patientName, patientPhone, date, patientLanguage } = parsed.data;

  if (compareDateStrings(date, getTodayDateInTurkey()) < 0) {
    return {
      success: false,
      error: patientLanguage === "EN" ? "Please enter today or a future date." : "Lutfen bugun veya ileri bir tarih girin.",
    };
  }

  try {
    const visits = await findPatientVisits(parsed.data);
    const error = await requirePatientAccess({ ...parsed.data, visits }, formData.get("verification"));
    if (error) return { success: false, error };
    if (visits.length !== 1) throw new BackendError("APPOINTMENT_CANCEL_CONFLICT");
    const appointment = await cancelAppointmentByPhoneRecord({
      targetId: visits[0].id,
      targetVersion: visits[0].updatedAt,
      patientName,
      patientPhone,
      date,
    });

    if (!appointment) {
      return {
        success: false,
        error:
          patientLanguage === "EN"
            ? "No active appointment was found for this phone number on the selected date."
            : "Secilen tarihte bu telefon numarasina ait aktif bir randevu bulunamadi.",
      };
    }

    void kickSmsOutboxProcessing().catch(() => undefined);

    revalidatePath("/admin/appointments");

    logEvent({
      event: "appointment_cancelled_by_phone",
      route: "action:cancelAppointmentByPhone",
      meta: {
        appointmentId: appointment.id,
        date,
        startTime: appointment.startTime,
        language: patientLanguage,
      },
    });

    return {
      success: true,
      data: { cancelledId: appointment.id },
      message:
        patientLanguage === "EN"
          ? `Your ${appointment.startTime} appointment on ${date} has been cancelled.`
          : `${date} tarihindeki ${appointment.startTime} randevunuz iptal edildi.`,
    };
  } catch (error) {
    if (isBackendError(error, "APPOINTMENT_CANCEL_CONFLICT")) {
      return {
        success: false,
        error:
          patientLanguage === "EN"
            ? "The appointment has changed. Please contact the clinic."
            : "Randevu değişti. Lütfen klinikle iletişime geçin.",
      };
    }

    logEvent({
      level: "error",
      event: "appointment_cancel_failed",
      route: "action:cancelAppointmentByPhone",
      message: error instanceof Error ? error.message : "Unknown cancellation error",
      meta: {
        date,
        language: patientLanguage,
      },
    });

    return {
      success: false,
      error: patientLanguage === "EN" ? "An unexpected error occurred." : "Beklenmeyen bir hata olustu.",
    };
  }
}

export async function lookupAppointmentsByPhoneAction(
  _prev: ActionResult<PublicAppointmentLookupItem[]>,
  formData: FormData
): Promise<ActionResult<PublicAppointmentLookupItem[]>> {
  const guardResult = await runPublicActionGuard<PublicAppointmentLookupItem[]>({
    formData,
    rateLimit: {
      scope: "appointment-lookup",
      limit: 5,
      windowMs: 15 * 60 * 1000,
      keySuffix: normalizePatientPhone(String(formData.get("patientPhone") ?? "")),
    },
    replayProtection: {
      scope: "appointment-lookup",
      ttlMs: 10_000,
      values: [Boolean(formData.get("verification")), normalizePatientPhone(String(formData.get("patientPhone") ?? "")), String(formData.get("patientName") ?? "")],
      duplicateErrorMessage: "Ayni sorgu kisa sure once yapildi. Lutfen tekrar deneyin.",
    },
    validationErrorMessage: "Istek dogrulanamadi. Lutfen formu tekrar gonderin.",
    rateLimitErrorMessage: "Cok fazla sorgu yapildi. Lutfen biraz sonra tekrar deneyin.",
  });

  if (guardResult) {
    return guardResult;
  }

  const parsed = lookupAppointmentsSchema.safeParse({
    patientName: formData.get("patientName"),
    patientPhone: formData.get("patientPhone"),
    patientLanguage: formData.get("patientLanguage") ?? "TR",
  });

  if (!parsed.success) {
    return { success: false, error: parsed.error.errors[0]?.message ?? "Hata" };
  }

  const { patientName, patientPhone, patientLanguage } = parsed.data;

  try {
    const visits = await findPatientVisits(parsed.data);
    const error = await requirePatientAccess({ ...parsed.data, visits }, formData.get("verification"));
    if (error) return { success: false, error };
    const matches = await lookupAppointmentsByPhoneRecord({
      patientName,
      patientPhone,
      patientLanguage,
      visitIds: visits.map(visit => visit.id),
    });

    if (matches.length === 0) {
      return {
        success: false,
        error:
          patientLanguage === "EN"
            ? "No upcoming appointments were found for this phone number."
            : "Bu telefon numarasina ait yaklasan bir randevu bulunamadi.",
      };
    }

    logEvent({
      event: "appointments_lookup_success",
      route: "action:lookupAppointmentsByPhone",
      meta: {
        matchCount: matches.length,
        language: patientLanguage,
      },
    });

    return {
      success: true,
      data: matches,
      message:
        patientLanguage === "EN"
          ? `${matches.length} appointment(s) found.`
          : `${matches.length} adet randevu bulundu.`,
    };
  } catch (error) {
    logEvent({
      level: "error",
      event: "appointments_lookup_failed",
      route: "action:lookupAppointmentsByPhone",
      message: error instanceof Error ? error.message : "Unknown lookup error",
      meta: {
        language: patientLanguage,
      },
    });

    return {
      success: false,
      error: patientLanguage === "EN" ? "An unexpected error occurred." : "Beklenmeyen bir hata olustu.",
    };
  }
}
