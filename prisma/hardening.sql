CREATE UNIQUE INDEX IF NOT EXISTS appointment_active_slot_unique
ON "Appointment" ("specialistId", "date", "startTime", "endTime")
WHERE status IN ('PENDING', 'CONFIRMED');

CREATE INDEX IF NOT EXISTS appointment_lookup_phone_date_idx
ON "Appointment" ("date", "patientPhone", "status");

CREATE INDEX IF NOT EXISTS appointment_lookup_specialist_date_idx
ON "Appointment" ("specialistId", "date", "status");

-- Half-open minute ranges allow consecutive visits, including different durations.
-- Fail on invalid historical rows instead of silently moving patient bookings.
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"Appointment"'::regclass
                 AND conname = 'appointment_valid_times') THEN
    ALTER TABLE "Appointment" ADD CONSTRAINT appointment_valid_times CHECK (
      "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND
      "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "startTime" < "endTime"
    );
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"Appointment"'::regclass
                 AND conname = 'appointment_active_no_overlap') THEN
    ALTER TABLE "Appointment" ADD CONSTRAINT appointment_active_no_overlap
      EXCLUDE USING gist (
        "specialistId" WITH =, "date" WITH =,
        int4range(
          left("startTime", 2)::int * 60 + right("startTime", 2)::int,
          left("endTime", 2)::int * 60 + right("endTime", 2)::int, '[)'
        ) WITH &&
      ) WHERE (status IN ('PENDING', 'CONFIRMED'));
  END IF;
END $$;
