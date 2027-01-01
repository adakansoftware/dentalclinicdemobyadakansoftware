import { getEnv } from "@/lib/env";
import { authorizeBearerSecret } from "@/lib/endpoint-guard";
import { isRequestIpAllowed, parseIpAllowlist } from "@/lib/ip-policy";
import { processSmsOutbox } from "@/lib/sms";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const env = getEnv();
  const allowed = parseIpAllowlist(env.INTERNAL_API_IP_ALLOWLIST);
  if ((allowed.length && !isRequestIpAllowed(request.headers, allowed)) ||
      !env.CRON_SECRET || !authorizeBearerSecret(request.headers, env.CRON_SECRET)) {
    return new Response(null, { status: 401 });
  }
  // Per-message claims allow cron and immediate dispatch to run concurrently.
  return Response.json(await processSmsOutbox(4), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
