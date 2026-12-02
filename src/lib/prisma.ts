import { PrismaClient } from "@prisma/client";
import { getEnv } from "@/lib/env";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const env = getEnv();

function normalizeRuntimeDatabaseUrl(databaseUrl: string) {
  try {
    const url = new URL(databaseUrl);
    const host = url.hostname.toLowerCase();
    const isManagedPostgres = host.includes("neon.tech") || host.includes("pooler.");
    if (isManagedPostgres) {
      // Retire idle sockets before the managed database suspends. Explicit
      // deployment settings take precedence over these small-pool defaults.
      const defaults = {
        connection_limit: "5",
        connect_timeout: "10",
        pool_timeout: "10",
        max_idle_connection_lifetime: "30",
      };
      for (const [key, value] of Object.entries(defaults)) {
        if (!url.searchParams.has(key)) url.searchParams.set(key, value);
      }
    }

    if (process.platform === "win32" && process.env.NODE_ENV !== "production") {
      const channelBinding = url.searchParams.get("channel_binding");

      if (channelBinding === "require") {
        url.searchParams.delete("channel_binding");
        url.searchParams.set("channel_binding", "disable");
      }
    }

    return url.toString();
  } catch {
    return databaseUrl;
  }
}

function getRuntimeDatabaseUrl() {
  return normalizeRuntimeDatabaseUrl(env.DATABASE_URL);
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: {
      db: {
        url: getRuntimeDatabaseUrl(),
      },
    },
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
