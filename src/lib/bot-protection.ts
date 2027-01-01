import { getOptionalEnv } from "@/lib/env";

export async function verifyTurnstileToken(token: FormDataEntryValue | null): Promise<boolean> {
  const env = getOptionalEnv();

  if (!env.TURNSTILE_SECRET_KEY && !env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return true;
  if (!env.TURNSTILE_SECRET_KEY || !env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return false;

  if (typeof token !== "string" || token.trim().length === 0) {
    return false;
  }

  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token,
  });

  let response: Response;

  try {
    response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return false;
  }

  if (!response.ok) {
    return false;
  }

  const result = await response.json().catch(() => null);
  if (result?.success !== true || typeof result.hostname !== "string" || !result.hostname) {
    return false;
  }

  const allowedHosts = [
    env.NEXT_PUBLIC_APP_URL,
    env.NEXT_PUBLIC_SITE_URL,
    env.NEXTAUTH_URL,
    env.VERCEL_PROJECT_PRODUCTION_URL,
  ]
    .filter(Boolean)
    .flatMap((value) => {
      try {
        const url = value?.startsWith("http://") || value?.startsWith("https://") ? value : `https://${value}`;
        return [new URL(url).hostname.toLowerCase()];
      } catch {
        return [];
      }
    });

  return allowedHosts.includes(result.hostname.toLowerCase());
}
