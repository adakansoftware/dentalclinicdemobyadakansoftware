import { normalizePatientPhone } from "@/lib/patient-phone";
import type { Appointment, Prisma, SmsLog } from "@prisma/client";
import { dateToIsoDate, getTomorrowDateInTurkey } from "@/lib/date";
import { prisma } from "@/lib/prisma";
import { getEnv } from "@/lib/env";
import { logEvent } from "@/lib/observability";

const SMS_ENABLED = getEnv().SMS_ENABLED === "true";
const SMS_PROCESSING_PREFIX = "processing:";
const SMS_RETRY_PREFIX = "retry:";
const SMS_PROCESSING_LEASE_MS = 2 * 60 * 1000;
const SMS_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
const SMS_MAX_RETRY_ATTEMPTS = 3;

interface SmsOptions {
  phone: string;
  message: string;
  appointmentId: string;
  type: "CONFIRMATION" | "REMINDER" | "CANCELLATION";
}

interface SmsOutboxResult {
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
}

type SmsRetryState =
  | { kind: "idle"; attempts: number; timestamp: number | null }
  | { kind: "processing"; attempts: number; timestamp: number | null };

export function buildConfirmationMessage(
  lang: "TR" | "EN",
  patientName: string,
  date: string,
  time: string,
  clinicName: string,
  phone: string
): string {
  if (lang === "EN") {
    return `Dear ${patientName}, your appointment at ${clinicName} on ${date} at ${time} has been confirmed. For info: ${phone}`;
  }

  return `Sayin ${patientName}, ${clinicName} kliniginde ${date} tarihinde saat ${time}'deki randevunuz onaylanmistir. Bilgi: ${phone}`;
}

export function buildReminderMessage(
  lang: "TR" | "EN",
  patientName: string,
  date: string,
  time: string,
  clinicName: string,
  phone: string
): string {
  if (lang === "EN") {
    return `Dear ${patientName}, this is a reminder for your appointment at ${clinicName} tomorrow (${date}) at ${time}. For info: ${phone}`;
  }

  return `Sayin ${patientName}, ${clinicName} klinigindeki yarinki randevunuzu (${date} - ${time}) hatirlatmak istedik. Bilgi: ${phone}`;
}

export function buildCancellationMessage(
  lang: "TR" | "EN",
  patientName: string,
  date: string,
  time: string,
  clinicName: string,
  phone: string
): string {
  if (lang === "EN") {
    return `Dear ${patientName}, your appointment at ${clinicName} on ${date} at ${time} has been cancelled. For info: ${phone}`;
  }

  return `Sayin ${patientName}, ${clinicName} kliniginde ${date} tarihinde saat ${time}'deki randevunuz iptal edilmistir. Bilgi: ${phone}`;
}

export async function sendNetgsm(phone: string, message: string): Promise<string> {
  const env = getEnv();
  if (!SMS_ENABLED || !env.NETGSM_USERNAME || !env.NETGSM_PASSWORD || !env.NETGSM_HEADER) {
    throw new Error("SMS provider unavailable");
  }
  const authorization = Buffer.from(env.NETGSM_USERNAME + ":" + env.NETGSM_PASSWORD).toString("base64");
  const response = await fetch("https://api.netgsm.com.tr/sms/rest/v2/send", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: "Basic " + authorization, "Content-Type": "application/json" },
    body: JSON.stringify({
      msgheader: env.NETGSM_HEADER,
      messages: [{ no: normalizePatientPhone(phone), msg: message }],
      encoding: "TR",
    }),
  });
  if (!response.ok) throw new Error("SMS provider HTTP " + response.status);
  const result: { code?: unknown; jobid?: unknown } = await response.json();
  if (result.code !== "00" || !["string", "number"].includes(typeof result.jobid) ||
      !String(result.jobid).trim()) {
    throw new Error("SMS provider did not acknowledge the message");
  }
  return String(result.jobid);
}

const smsOutboxRuntime = globalThis as typeof globalThis & {
  __adakanSmsOutboxPromise?: Promise<SmsOutboxResult> | null;
};

function buildProcessingMarker(attempts: number, now = Date.now()) {
  return `${SMS_PROCESSING_PREFIX}${attempts}:${now}`;
}

function buildRetryMarker(attempts: number, now = Date.now()) {
  return `${SMS_RETRY_PREFIX}${attempts}:${now}`;
}

export function getSmsRetryState(providerRef: string | null | undefined): SmsRetryState {
  const value = (providerRef ?? "").trim();
  if (!value) {
    return { kind: "idle", attempts: 0, timestamp: null };
  }

  if (value.startsWith(SMS_PROCESSING_PREFIX)) {
    const parts = value.slice(SMS_PROCESSING_PREFIX.length).split(":");
    const timestamp = Number(parts.pop());
    return {
      kind: "processing",
      attempts: Number(parts[0]) || 0,
      timestamp: Number.isFinite(timestamp) ? timestamp : null,
    };
  }

  if (value.startsWith(SMS_RETRY_PREFIX)) {
    const [attemptsRaw, timestampRaw] = value.slice(SMS_RETRY_PREFIX.length).split(":");
    const attempts = Number(attemptsRaw);
    const timestamp = Number(timestampRaw);
    return {
      kind: "idle",
      attempts: Number.isFinite(attempts) ? attempts : 0,
      timestamp: Number.isFinite(timestamp) ? timestamp : null,
    };
  }

  return { kind: "idle", attempts: 0, timestamp: null };
}

function shouldRetrySmsLog(providerRef: string | null | undefined, now = Date.now()) {
  const state = getSmsRetryState(providerRef);

  if (state.kind === "processing") {
    return state.timestamp !== null && now - state.timestamp >= SMS_PROCESSING_LEASE_MS;
  }

  if (state.attempts <= 0) {
    return true;
  }

  if (state.attempts >= SMS_MAX_RETRY_ATTEMPTS) {
    return false;
  }

  return state.timestamp !== null && now - state.timestamp >= SMS_RETRY_COOLDOWN_MS;
}

async function claimSmsLog(log: { id: string; status: "PENDING" | "FAILED"; providerRef: string }, now = Date.now()) {
  const nextMarker = buildProcessingMarker(getSmsRetryState(log.providerRef).attempts, now);
  const claimed = await prisma.smsLog.updateMany({
    where: {
      id: log.id,
      status: log.status,
      providerRef: log.providerRef,
    },
    data: {
      providerRef: nextMarker,
    },
  });

  return claimed.count === 1 ? nextMarker : null;
}

async function finalizeSmsLogSuccess(
  log: { id: string; type: string; appointmentId: string }, marker: string, providerRef: string
) {
  await prisma.$transaction(async tx => {
    const saved = await tx.smsLog.updateMany({
      where: { id: log.id, providerRef: marker },
      data: { status: "SENT", providerRef, errorMessage: "" },
    });
    if (saved.count && log.type === "REMINDER") {
      await tx.appointment.updateMany({
        where: { id: log.appointmentId, status: "CONFIRMED" },
        data: { smsSent: true },
      });
    }
  });
}

async function finalizeSmsLogFailure(id: string, marker: string) {
  const attempts = getSmsRetryState(marker).attempts + 1;
  await prisma.smsLog.updateMany({
    where: { id, providerRef: marker },
    data: {
      status: "FAILED",
      errorMessage: "SMS provider request failed",
      providerRef: attempts >= SMS_MAX_RETRY_ATTEMPTS ? "exhausted" : buildRetryMarker(attempts),
    },
  });
}

export async function enqueueStatusSms(
  tx: Prisma.TransactionClient,
  appointment: Appointment,
  settings: { clinicName: string; phone: string }
) {
  // Invalidate queued events on every transition, even if a later transition
  // restores the same status before the worker wakes up.
  await tx.smsLog.updateMany({
    where: { appointmentId: appointment.id, status: { in: ["PENDING", "FAILED"] },
      providerRef: { notIn: ["exhausted", "obsolete"] } },
    data: { status: "FAILED", providerRef: "obsolete", errorMessage: "Appointment changed" },
  });
  if (!SMS_ENABLED || !["CONFIRMED", "CANCELLED"].includes(appointment.status)) return;
  const confirmed = appointment.status === "CONFIRMED";
  const build = confirmed ? buildConfirmationMessage : buildCancellationMessage;
  await tx.smsLog.create({
    data: {
      appointmentId: appointment.id,
      phone: appointment.patientPhone,
      type: confirmed ? "CONFIRMATION" : "CANCELLATION",
      message: build(appointment.patientLanguage, appointment.patientName,
        dateToIsoDate(appointment.date), appointment.startTime, settings.clinicName, settings.phone),
    },
  });
}

export async function sendSms(options: SmsOptions): Promise<boolean> {
  if (!SMS_ENABLED) return false;
  const { appointmentId, type } = options;
  return prisma.$transaction(async tx => {
    const key = "notification:" + appointmentId + ":" + type;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const existing = await tx.smsLog.findFirst({
      where: { appointmentId, type, providerRef: { not: "obsolete" } },
      select: { id: true },
    });
    if (existing) return false;
    await tx.smsLog.create({ data: options });
    return true;
  });
}

// Skip cooling-down entries without letting a full page hide ready messages.
// Seek by the stable order rather than offset, since other workers update this queue.
async function runnableMessages(limit: number) {
  const ready: Array<SmsLog & { status: "PENDING" | "FAILED" }> = [];
  const pageSize = Math.max(limit * 3, 24);
  const now = Date.now();
  let after: Pick<SmsLog, "createdAt" | "id"> | undefined;
  while (ready.length < limit) {
    const page: SmsLog[] = await prisma.smsLog.findMany({
      where: {
        status: { in: ["PENDING", "FAILED"] },
        providerRef: { notIn: ["exhausted", "obsolete"] },
        createdAt: { lte: new Date(now) },
        ...(after ? { OR: [
          { createdAt: { gt: after.createdAt } },
          { createdAt: after.createdAt, id: { gt: after.id } },
        ] } : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: pageSize,
    });
    for (const log of page) {
      if ((log.status === "PENDING" || log.status === "FAILED") && shouldRetrySmsLog(log.providerRef, now)) {
        ready.push({ ...log, status: log.status });
        if (ready.length === limit) break;
      }
    }
    if (page.length < pageSize) break;
    after = page[page.length - 1];
  }
  return ready;
}

export async function processSmsOutbox(limit = 10): Promise<SmsOutboxResult> {
  const result: SmsOutboxResult = {
    processed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
  };

  if (!SMS_ENABLED || limit <= 0) return result;
  for (const log of await runnableMessages(limit)) {
    const claimMarker = await claimSmsLog(
      {
        id: log.id,
        status: log.status,
        providerRef: log.providerRef,
      },
      Date.now()
    );

    if (!claimMarker) {
      continue;
    }

    result.processed++;

    const expected = log.type === "CANCELLATION" ? "CANCELLED" : "CONFIRMED";
    const current = await prisma.appointment.findUnique({
      where: {
        id: log.appointmentId,
        smsLogs: { some: { id: log.id, providerRef: claimMarker } },
      },
      select: { status: true, date: true },
    });
    if (current?.status !== expected ||
        (log.type === "REMINDER" && dateToIsoDate(current.date) !== getTomorrowDateInTurkey())) {
      await prisma.smsLog.updateMany({
        where: { id: log.id, providerRef: claimMarker },
        data: { status: "FAILED", providerRef: "obsolete", errorMessage: "Appointment changed" },
      });
      result.skipped++;
      continue;
    }

    let ref: string;
    try {
      ref = await sendNetgsm(log.phone, log.message);
    } catch {
      await finalizeSmsLogFailure(log.id, claimMarker);
      logEvent({
        level: "error", event: "sms_send_failed", route: "lib:sms",
        meta: { appointmentId: log.appointmentId, type: log.type },
      });
      result.failed++;
      continue;
    }
    // Storage failures are not provider rejections.
    await finalizeSmsLogSuccess(log, claimMarker, ref);
    result.sent++;
  }

  return result;
}

export function kickSmsOutboxProcessing() {
  if (smsOutboxRuntime.__adakanSmsOutboxPromise) {
    return smsOutboxRuntime.__adakanSmsOutboxPromise;
  }

  smsOutboxRuntime.__adakanSmsOutboxPromise = processSmsOutbox().finally(() => {
    smsOutboxRuntime.__adakanSmsOutboxPromise = null;
  });

  return smsOutboxRuntime.__adakanSmsOutboxPromise;
}
