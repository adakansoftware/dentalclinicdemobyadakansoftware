import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { grantRecentAdminStepUp, hasRecentAdminStepUp, requireAdmin, verifyStepUpPassword } from "@/lib/auth";
import { logAdminEvent } from "@/lib/admin-audit";
import { getSuspicionDecisionAsync, recordSuspiciousActivityAsync } from "@/lib/attack-monitor";
import { logEvent } from "@/lib/observability";
import { isTrustedMutationOrigin } from "@/lib/request-origin";
import { ResilienceError, runWithCircuitBreaker, runWithConcurrencyLimit } from "@/lib/resilience";
import { isBackendError } from "@/lib/backend-errors";
import { buildIpRateLimitKeyFromHeaders, getRateLimitDecisionByKeyAsync } from "@/lib/security";
import type { ActionResult } from "@/types";

type RevalidateTarget =
  | string
  | {
      path: string;
      type?: "layout" | "page";
    };

interface AdminMutationResult<T = unknown> {
  data?: T;
  message?: string;
  meta?: Record<string, unknown>;
  revalidate?: RevalidateTarget[];
}

interface RunAdminMutationOptions<T = unknown> {
  route: string;
  event: string;
  execute: (adminId: string) => Promise<AdminMutationResult<T>>;
  getErrorMessage?: (error: unknown) => string;
  requireStepUp?: boolean;
  stepUpPassword?: string;
}

function applyRevalidation(targets: RevalidateTarget[]) {
  for (const target of targets) {
    if (typeof target === "string") {
      revalidatePath(target);
      continue;
    }

    revalidatePath(target.path, target.type);
  }
}

export async function runAdminMutation<T = unknown>(
  options: RunAdminMutationOptions<T>
): Promise<ActionResult<T>> {
  const requestHeaders = await headers();
  const clientIpKey = buildIpRateLimitKeyFromHeaders(requestHeaders);

  if (!isTrustedMutationOrigin(requestHeaders, options.route)) {
    await recordSuspiciousActivityAsync(clientIpKey, 3);
    logEvent({
      level: "warn",
      event: "admin_mutation_origin_rejected",
      route: options.route,
      meta: {
        origin: requestHeaders.get("origin") ?? undefined,
        referer: requestHeaders.get("referer") ?? undefined,
      },
    });
    return { success: false, error: "Istek kaynagi dogrulanamadi" };
  }

  const suspicionDecision = await getSuspicionDecisionAsync(clientIpKey);
  if (suspicionDecision.blocked) {
    return { success: false, error: "Supheli yonetim trafigi gecici olarak engellendi" };
  }

  const contentLength = Number(requestHeaders.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 1_500_000) {
    await recordSuspiciousActivityAsync(clientIpKey, 2);
    return { success: false, error: "Istek boyutu desteklenmiyor" };
  }

  const admin = await requireAdmin(true);
  const perIpDecision = await getRateLimitDecisionByKeyAsync(
    {
      scope: "admin-mutation-ip",
      limit: 20,
      windowMs: 60 * 1000,
      keySuffix: options.route,
    },
    clientIpKey
  );
  if (!perIpDecision.allowed) {
    await recordSuspiciousActivityAsync(clientIpKey, 1);
    return { success: false, error: "Cok fazla yonetim islemi yapildi. Lutfen biraz sonra tekrar deneyin." };
  }

  const perAdminDecision = await getRateLimitDecisionByKeyAsync(
    {
      scope: "admin-mutation-admin",
      limit: 40,
      windowMs: 60 * 1000,
      keySuffix: `${admin.id}:${options.route}`,
    },
    clientIpKey
  );
  if (!perAdminDecision.allowed) {
    await recordSuspiciousActivityAsync(clientIpKey, 1);
    return { success: false, error: "Yonetim islemi gecici olarak yavaslatildi. Lutfen biraz sonra tekrar deneyin." };
  }

  if (options.requireStepUp) {
    const alreadyVerified = await hasRecentAdminStepUp(admin.id);
    if (!alreadyVerified) {
      const validStepUp = await verifyStepUpPassword(options.stepUpPassword, admin.passwordHash);
      if (!validStepUp) {
        await recordSuspiciousActivityAsync(clientIpKey, 2);
        return { success: false, error: "Bu islem icin admin sifresiyle tekrar dogrulama gerekli." };
      }

      await grantRecentAdminStepUp(admin.id);
    }
  }

  try {
    const scope = `admin-mutation-route:${options.route}`;
    const outcome = await runWithConcurrencyLimit("admin-mutations-global", 8, () =>
      runWithConcurrencyLimit(scope, 2, () =>
        runWithCircuitBreaker(scope, { failureThreshold: 5, cooldownMs: 30_000 }, async () => {
          try {
            // Racing a timer cannot cancel a database commit. Keep the permit until it settles.
            return { ok: true as const, result: await options.execute(admin.id) };
          } catch (error) {
            if (!isBackendError(error)) throw error;
            return { ok: false as const, error };
          }
        })
      )
    );
    if (!outcome.ok) throw outcome.error;
    const result = outcome.result;

    logAdminEvent({
      admin,
      event: options.event,
      route: options.route,
      meta: result.meta,
    });

    if (result.revalidate?.length) {
      try {
        applyRevalidation(result.revalidate);
      } catch {
        // The write already committed. Retrying it could create a second record.
        logEvent({ level: "warn", route: options.route, event: "admin_revalidation_failed" });
        return { success: true, data: result.data, message: "Kaydedildi. Güncel veriler için sayfayı yenileyin." };
      }
    }

    return {
      success: true,
      data: result.data,
      message: result.message,
    };
  } catch (error) {
    const message = options.getErrorMessage?.(error) ?? "Islem tamamlanamadi";

    logAdminEvent({
      admin,
      event: `${options.event}_failed`,
      route: options.route,
      message: error instanceof Error ? error.message : "Unknown admin mutation error",
      meta: {
        failureMessage: message,
        resilienceCode: error instanceof ResilienceError ? error.code : undefined,
      },
    });

    return {
      success: false,
      error: error instanceof ResilienceError ? "Yonetim servisi gecici olarak yogun. Lutfen tekrar deneyin." : message,
    };
  }
}
