import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

// Cloud bersifat opsional: tanpa DATABASE_URL aplikasi lokal tetap terbuka penuh,
// dan permintaan cloud gagal secara anggun lewat guarded() di src/server/cloud.ts.
// URL cadangan tidak pernah terhubung; ia hanya menjaga pool tetap terbentuk saat build.
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/estimator_cloud_opsional";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 3000,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
