interface SafeQueryOptions {
  timeoutMs?: number;
  shouldLog?: boolean;
  logTimeouts?: boolean;
  /** Enable only for reads that are safe to execute twice. */
  retryRead?: boolean;
  throwOnError?: boolean;
}

const loggedMessages = new Map<string, number>();

function shouldLogMessage(message: string): boolean {
  const now = Date.now();
  const lastLoggedAt = loggedMessages.get(message) ?? 0;

  if (now - lastLoggedAt < 10_000) {
    return false;
  }

  loggedMessages.set(message, now);
  return true;
}

export async function safeQuery<T>(
  label: string,
  query: () => Promise<T>,
  fallback: T,
  options: SafeQueryOptions = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 15000;
  const shouldLog = options.shouldLog ?? true;
  const logTimeouts = options.logTimeouts ?? true;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const execute = async () => {
    try {
      return await query();
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (options.retryRead && !timedOut && (code === "P1001" || code === "P1002" || code === "P1017")) {
        return await query();
      }
      throw error;
    }
  };

  try {
    return await Promise.race([
      execute(),
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          reject(new Error(`Timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    if (shouldLog) {
      const message = `${label} failed`;
      const isTimeout = error instanceof Error && error.message.startsWith("Timed out after ");

      if ((!isTimeout || logTimeouts) && shouldLogMessage(message)) {
        if (process.env.NODE_ENV === "production") {
          console.error(message);
        } else {
          console.error(`${label} failed:`, error);
        }
      }
    }
    if (options.throwOnError) throw error;
    return fallback;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}
