import { afterEach, expect, it, vi } from "vitest";
import { safeQuery } from "@/lib/safe-query";

afterEach(() => vi.useRealTimers());

it("retries a closed connection once for an explicitly read-only query", async () => {
  const query = vi.fn().mockRejectedValueOnce({ code: "P1017" }).mockResolvedValue(["service"]);
  expect(await safeQuery("read", query, [], { retryRead: true })).toEqual(["service"]);
  expect(query).toHaveBeenCalledTimes(2);
});

it("does not retry writes or arbitrary errors", async () => {
  const query = vi.fn().mockRejectedValue({ code: "P1017" });
  await safeQuery("write", query, [], { shouldLog: false });
  expect(query).toHaveBeenCalledTimes(1);
  query.mockClear().mockRejectedValue({ code: "P2002" });
  await safeQuery("invalid", query, [], { retryRead: true, shouldLog: false });
  expect(query).toHaveBeenCalledTimes(1);
});

it("propagates persistent errors for required page data", async () => {
  const error = { code: "P1017" };
  const query = vi.fn().mockRejectedValue(error);
  await expect(safeQuery("required", query, [], { retryRead: true, throwOnError: true, shouldLog: false })).rejects.toBe(error);
  expect(query).toHaveBeenCalledTimes(2);
});

it("allows a cold connection more than 2.5 seconds", async () => {
  vi.useFakeTimers();
  const result = safeQuery("cold", () => new Promise<string[]>(resolve => setTimeout(() => resolve(["service"]), 3000)), [], { shouldLog: false });
  await vi.advanceTimersByTimeAsync(3000);
  expect(await result).toEqual(["service"]);
});

it("does not retry a query still running after the timeout", async () => {
  vi.useFakeTimers();
  const query = vi.fn(() => new Promise<string[]>(() => {}));
  const result = safeQuery("timeout", query, [], { timeoutMs: 100, retryRead: true, shouldLog: false });
  await vi.advanceTimersByTimeAsync(100);
  expect(await result).toEqual([]);
  expect(query).toHaveBeenCalledTimes(1);
});
