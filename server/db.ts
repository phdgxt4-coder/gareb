import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";

// Managed MySQL closes a connection after a few minutes without traffic, and TCP
// keep-alive does not prevent it. Close idle connections before the server does,
// so a request after a quiet period never picks up a dead socket.
const IDLE_TIMEOUT_MS = 240_000;
const CONNECTION_LOST_CODES = new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}

function isReadStatement(query: unknown): boolean {
  const sql = typeof query === "string" ? query : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}

function createDb(uri: string) {
  const pool = mysql.createPool({
    uri,
    connectionLimit: 5,
    maxIdle: 2,
    idleTimeout: IDLE_TIMEOUT_MS,
    enableKeepAlive: true,
  });

  // Retry a read once on another connection when its connection was lost.
  // Writes are never retried: a lost connection cannot say whether they applied.
  for (const method of ["query", "execute"] as const) {
    const run = pool[method].bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const runWithRetry = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }

  return drizzle(pool);
}

let _db: ReturnType<typeof createDb> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error instanceof Error ? error.message : "unknown");
      _db = null;
    }
  }
  return _db;
}

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL);
}
