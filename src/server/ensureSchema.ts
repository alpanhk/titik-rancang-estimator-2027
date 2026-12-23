// Pastikan tabel penyimpanan server ada pada basis data baru. Bentuknya sama dengan src/db/schema.ts dan aman dijalankan berulang.
import { sql } from "drizzle-orm";
import { db } from "@/db";

let siap: Promise<void> | null = null;
async function buat(): Promise<void> {
  await db.transaction(async (tx) => {
    // Kunci penasihat mencegah dua proses membuat tabel bersamaan.
    await tx.execute(sql`select pg_advisory_xact_lock(72027001)`);
    await tx.execute(sql`create table if not exists cloud_projects (id uuid primary key default gen_random_uuid() not null, workspace_hash text not null, project_id text not null, name text not null, location text default '' not null, owner text default '' not null, revision integer default 0 not null, total double precision default 0 not null, item_count integer default 0 not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null)`);
    await tx.execute(sql`create table if not exists cloud_versions (id uuid primary key default gen_random_uuid() not null, cloud_id uuid not null constraint cloud_versions_cloud_id_cloud_projects_id_fk references cloud_projects(id) on delete cascade, revision integer not null, kind text not null, label text default '' not null, sha256 text not null, bytes bigint not null, total double precision default 0 not null, item_count integer default 0 not null, payload text not null, created_at timestamp with time zone default now() not null)`);
    await tx.execute(sql`create unique index if not exists cloud_projects_ws_project_uq on cloud_projects using btree (workspace_hash, project_id)`);
    await tx.execute(sql`create index if not exists cloud_projects_ws_idx on cloud_projects using btree (workspace_hash, updated_at)`);
    await tx.execute(sql`create unique index if not exists cloud_versions_rev_uq on cloud_versions using btree (cloud_id, revision)`);
    await tx.execute(sql`create table if not exists photos (id uuid primary key default gen_random_uuid() not null, workspace_hash text not null, project_id text not null, mime text not null, bytes integer not null, data text not null, created_at timestamp with time zone default now() not null)`);
    await tx.execute(sql`create index if not exists photos_ws_idx on photos using btree (workspace_hash, project_id)`);
  });
}
/** Sekali per proses; kegagalan tidak disimpan agar permintaan berikutnya mencoba lagi. */
export function ensureSchema(): Promise<void> {
  siap ??= buat().catch((e: unknown) => { siap = null; throw e; });
  return siap;
}
