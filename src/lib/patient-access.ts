import { normalizePatientPhone } from "@/lib/patient-phone";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { enforceRateLimitByKeyAsync } from "@/lib/security";
import { sendNetgsm } from "@/lib/sms";

type Request = {
  patientPhone: string;
  patientName: string;
  patientLanguage: "TR" | "EN";
  date?: string;
  visits: { id: string; updatedAt: Date }[];
};

const kind = "patient-access";
const keyOf = (token: string) => kind + ":" + createHash("sha256").update(token).digest("hex");

// A link authorizes a single subsequent form submission. Opening it never cancels a visit.
export async function requirePatientAccess(input: Request, token: FormDataEntryValue | null) {
  const env = getEnv();
  const english = input.patientLanguage === "EN";
  const unavailable = english ? "Please contact the clinic for verification." : "Doğrulama için klinikle iletişime geçin.";
  const origin = env.NEXT_PUBLIC_SITE_URL || env.NEXT_PUBLIC_APP_URL;
  if (env.SMS_ENABLED !== "true" || !origin || new URL(origin).protocol !== "https:") return unavailable;
  const destination = normalizePatientPhone(input.patientPhone);
  if (!/^905\d{9}$/.test(destination)) return unavailable;
  const digest = (value: string) => createHmac("sha256", env.SESSION_SECRET).update(value).digest("hex");
  const name = input.patientName.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
  const target = input.date ? input.visits.map(v => [v.id, v.updatedAt.toISOString()]) : input.visits.map(v => v.id);
  const scope = digest(JSON.stringify([destination, name, input.date ?? "lookup", target]));
  if (token) {
    if (typeof token === "string" && /^[\w-]{32}$/.test(token)) {
      const result = await prisma.securityState.deleteMany({
        where: { key: keyOf(token), kind, value: scope, expiresAt: { gt: new Date() } },
      });
      if (result.count === 1) return null;
    }
    return english ? "Invalid or expired link. Request a new one." : "Bağlantı geçersiz veya süresi dolmuş. Yeniden talep edin.";
  }
  const allowed = await enforceRateLimitByKeyAsync({
    scope: kind, limit: 3, windowMs: 15 * 60_000,
  }, digest(destination));
  if (!allowed) return english ? "Try again later." : "Daha sonra tekrar deneyin.";

  const notice = english
    ? "If a matching visit is found, open the SMS link and repeat within 5 minutes. Otherwise contact the clinic."
    : "Eşleşme varsa SMS bağlantısını açıp 5 dakika içinde formu tekrarlayın. SMS gelmezse kliniği arayın.";
  if (!input.visits.length || (input.date && input.visits.length !== 1)) return notice;
  const secret = randomBytes(24).toString("base64url");
  const key = keyOf(secret);
  const link = new URL(english ? "/en/appointment" : "/appointment", origin);
  link.hash = "verify=" + secret;
  await prisma.securityState.create({
    data: { key, kind, value: scope, expiresAt: new Date(Date.now() + 5 * 60_000) },
  });
  const purpose = input.date ? (english ? "Cancellation" : "Iptal") : (english ? "Lookup" : "Sorgu");
  try {
    await sendNetgsm(destination, purpose + (english ? ": repeat request within 5 min. Do not share. " :
      ": 5 dk icinde formu tekrar gonderin. Paylasmayin. ") + link.href);
  } catch {
    await prisma.securityState.deleteMany({ where: { key, kind } });
    return notice;
  }
  return notice;
}
