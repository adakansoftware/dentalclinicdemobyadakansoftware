import { isCalendarDate } from "@/lib/date";
import { z } from "zod";
import { sanitizeEmailInput, sanitizePhoneInput, sanitizeTextInput, sanitizeTextareaInput } from "@/lib/input";

// Server action zod schemas live here (not in the "use server" files) because
// a "use server" module may only export async functions — exporting a schema
// from there breaks the Next.js build. The actions import these schemas and
// tests exercise them directly without touching the action modules.

const patientNameSchema = z.string().transform(sanitizeTextInput)
  .pipe(z.string().min(2, "Ad soyad en az 2 karakter olmali").max(120));

const phoneSchema = z.string().trim().max(30)
  .regex(/^\+?[\d ()-]+$/, "Geçerli telefon numarası girin")
  .refine(value => {
    const digits = value.replace(/\D/g, "").replace(/^00/, "");
    return digits.length >= 10 && digits.length <= 15 && !/^0+$/.test(digits);
  }, "Geçerli telefon numarası girin");

export const createAppointmentSchema = z
  .object({
    serviceId: z.string().max(64).min(1, "Hizmet secimi gerekli"),
    specialistId: z.string().max(64).min(1, "Uzman secimi gerekli"),
    date: z.string().refine(isCalendarDate, "Gecerli tarih girin"),
    startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Gecerli saat girin"),
    endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Gecerli bitis saati girin"),
    patientName: patientNameSchema,
    patientPhone: phoneSchema,
    patientEmail: z.string().trim().email().or(z.literal("")),
    patientNote: z.string().trim().max(500).optional(),
    patientLanguage: z.enum(["TR", "EN"]).default("TR"),
  })
  .refine((data) => data.startTime < data.endTime, {
    message: "Bitis saati baslangic saatinden sonra olmali",
    path: ["endTime"],
  });

export const cancelAppointmentSchema = z.object({
  patientName: patientNameSchema,
  patientPhone: phoneSchema,
  date: z.string().refine(isCalendarDate, "Gecerli tarih girin"),
  patientLanguage: z.enum(["TR", "EN"]).default("TR"),
});

export const lookupAppointmentsSchema = z.object({
  patientName: patientNameSchema,
  patientPhone: phoneSchema,
  patientLanguage: z.enum(["TR", "EN"]).default("TR"),
});

export const contactSchema = z.object({
  name: z.string().trim().min(2, "Ad soyad gerekli").max(120).transform(sanitizeTextInput),
  phone: phoneSchema.transform(sanitizePhoneInput),
  email: z.string().trim().email("Gecerli e-posta girin").transform(sanitizeEmailInput).or(z.literal("")),
  subject: z.string().trim().min(3, "Konu gerekli").max(160).transform(sanitizeTextInput),
  message: z.string().trim().min(10, "Mesaj gerekli").max(2000).transform(sanitizeTextareaInput),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Gecerli bir e-posta girin").transform(sanitizeEmailInput),
  password: z.string().min(1, "Sifre gereklidir"),
});
