import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { verifyTurnstileToken } from "@/lib/bot-protection";

vi.mock("next/script", () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("a late form renders, resets and releases the widget using only the public key", async () => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "test-site");
  vi.stubEnv("TURNSTILE_SECRET_KEY", undefined);
  const api = { render: vi.fn(() => "widget"), reset: vi.fn(), remove: vi.fn() };
  vi.stubGlobal("turnstile", api);
  const { default: Fields } = await import("@/components/shared/SpamProtectionFields");
  const { container, unmount } = render(<form><Fields /></form>);
  expect(api.render).toHaveBeenCalledWith(container.querySelector(".cf-turnstile"), { sitekey: "test-site" });
  fireEvent.reset(container.querySelector("form")!);
  expect(api.reset).toHaveBeenCalledWith("widget");
  unmount();
  expect(api.remove).toHaveBeenCalledWith("widget");
});

test("verification requires both keys, a valid JSON response and the configured host", async () => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
  vi.stubEnv("TURNSTILE_SECRET_KEY", undefined);
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  expect(await verifyTurnstileToken("token")).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  vi.stubEnv("TURNSTILE_SECRET_KEY", "private");
  for (const body of ["invalid", '{"success":true}', '{"success":true,"hostname":"other.test"}']) {
    provider.mockResolvedValueOnce(new Response(body));
    expect(await verifyTurnstileToken("token")).toBe(false);
  }
  provider.mockResolvedValueOnce(Response.json({ success: true, hostname: "example.test" }));
  expect(await verifyTurnstileToken("token")).toBe(true);
});
