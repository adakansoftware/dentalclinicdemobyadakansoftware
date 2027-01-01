CREATE TYPE "AppointmentActor" AS ENUM ('PATIENT', 'ADMIN');
CREATE TABLE "AppointmentHistory" (
  "id" BIGSERIAL PRIMARY KEY,
  "appointmentId" TEXT NOT NULL REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "previousStatus" "AppointmentStatus",
  "nextStatus" "AppointmentStatus" NOT NULL,
  "actor" "AppointmentActor" NOT NULL,
  "adminId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "history_actor" CHECK (("actor" = 'ADMIN') = ("adminId" IS NOT NULL)),
  CONSTRAINT "history_transition" CHECK ("previousStatus" IS DISTINCT FROM "nextStatus")
);
CREATE INDEX "AppointmentHistory_appointmentId_id_idx" ON "AppointmentHistory" ("appointmentId", "id");
