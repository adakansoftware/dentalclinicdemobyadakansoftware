import { expect, test, vi } from "vitest";
import { logEvent } from "@/lib/observability";

test("failed writes retain correlation fields without patient details", () => {
  const output = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    logEvent({
      level: "error", event: "booking_failed", requestId: "req-1",
      message: "Failing row contains private-data",
      meta: { durationMs: 20, records: [{ patientName: "private-data", note: "private-data",
        error: { message: "private-data" }, phone: "private-data" }] },
    });
    const line = output.mock.calls[0][0];
    expect(line).not.toContain("private-data");
    expect(JSON.parse(line)).toMatchObject({
      event: "booking_failed", requestId: "req-1", meta: { durationMs: 20 },
    });
  } finally {
    output.mockRestore();
  }
});
