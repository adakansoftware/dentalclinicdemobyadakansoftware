import { describe, expect, it, vi } from "vitest";
import { isBookingDate, isCalendarDate, getTomorrowDateInTurkey } from "@/lib/date";
import { getAvailableSlotsFromDb } from "@/lib/slots";
import { getSmsRetryState, processSmsOutbox } from "@/lib/sms";
import { updateAppointmentStatusRecord } from "@/lib/appointment-service";

const db = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
  appointment: {
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  },
  smsLog: { create: vi.fn(), findMany: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/settings", () => ({ getSiteSettings: async () => ({}) }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ SMS_ENABLED: "false" }) }));
vi.mock("@/lib/observability", () => ({ logEvent: vi.fn() }));

describe("booking integrity", () => {
  it("rejects dates that roll into the following month", () => {
    expect(isCalendarDate("2027-02-29")).toBe(false);
    expect(isCalendarDate("2028-02-29")).toBe(true);
    const midnight = new Date("2027-01-01T21:00:00Z");
    expect(isBookingDate("2027-01-01", midnight)).toBe(false);
    expect(isBookingDate("2027-01-02", midnight)).toBe(true);
    expect(isBookingDate("2027-07-02", midnight)).toBe(false);
  });

  it.each([45, 60])("reserves the entire %i minute treatment on a 30 minute grid", async durationMinutes => {
    const assignment = vi.fn().mockResolvedValue({ service: { durationMinutes } });
    const schedule = {
      specialistService: { findFirst: assignment },
      workingHour: { findUnique: async () => ({ startTime: "09:00", endTime: "11:00", isOpen: true, slotMinutes: 30 }) },
      appointment: { findMany: async () => [{ startTime: "09:30", endTime: "10:00" }] },
      blockedSlot: { findMany: async () => [] },
    } as unknown as Parameters<typeof getAvailableSlotsFromDb>[0];
    const load = () => getAvailableSlotsFromDb(schedule, "doctor", getTomorrowDateInTurkey(), "treatment");
    const slots = await load();
    expect(slots.map(slot => slot.available)).toEqual([false, false, true]);
    expect(slots[2].endTime).toBe(durationMinutes === 45 ? "10:45" : "11:00");
    expect(assignment.mock.calls[0][0].where).toMatchObject({
      specialistId: "doctor", serviceId: "treatment",
      specialist: { isActive: true }, service: { isActive: true },
    });
    assignment.mockResolvedValue(null);
    expect(await load()).toEqual([]);
  });

  it("rejects a stale cancellation without queuing a notification", async () => {
    db.$transaction.mockImplementation(fn => fn(db));
    const updatedAt = new Date();
    db.appointment.findUnique.mockResolvedValue({ id: "a", specialistId: "doctor", status: "CONFIRMED", updatedAt });
    db.appointment.updateMany.mockResolvedValue({ count: 0 });
    await expect(updateAppointmentStatusRecord({ id: "a", status: "CANCELLED", adminId: "test" }))
      .rejects.toMatchObject({ code: "APPOINTMENT_STATUS_CONFLICT" });
    expect(db.appointment.updateMany.mock.calls[0][0].where).toEqual({ id: "a", status: "CONFIRMED", updatedAt });
    expect(db.appointment.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it("retains retry counts and reads legacy leases", () => {
    expect(getSmsRetryState("processing:2:100")).toEqual({ kind: "processing", attempts: 2, timestamp: 100 });
    expect(getSmsRetryState("processing:100")).toEqual({ kind: "processing", attempts: 0, timestamp: 100 });
  });

  it("leaves queued messages untouched when SMS is disabled", async () => {
    expect((await processSmsOutbox()).sent).toBe(0);
    expect(db.smsLog.findMany).not.toHaveBeenCalled();
  });
});
