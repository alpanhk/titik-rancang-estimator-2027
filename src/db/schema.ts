import { bigint, doublePrecision, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/** Proyek per ruang kerja. Kunci ruang kerja hanya disimpan sebagai hash. */
export const cloudProjects = pgTable(
  "cloud_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceHash: text("workspace_hash").notNull(),
    projectId: text("project_id").notNull(),
    name: text("name").notNull(),
    location: text("location").notNull().default(""),
    owner: text("owner").notNull().default(""),
    revision: integer("revision").notNull().default(0),
    total: doublePrecision("total").notNull().default(0),
    itemCount: integer("item_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cloud_projects_ws_project_uq").on(t.workspaceHash, t.projectId), index("cloud_projects_ws_idx").on(t.workspaceHash, t.updatedAt)],
);

/** Setiap revisi menyimpan isi lengkap proyek agar dapat dipulihkan dan dibandingkan. */
export const cloudVersions = pgTable(
  "cloud_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cloudId: uuid("cloud_id").notNull().references(() => cloudProjects.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    kind: text("kind", { enum: ["manual", "auto"] }).notNull(),
    label: text("label").notNull().default(""),
    sha256: text("sha256").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    total: doublePrecision("total").notNull().default(0),
    itemCount: integer("item_count").notNull().default(0),
    payload: text("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cloud_versions_rev_uq").on(t.cloudId, t.revision)],
);

/** Foto dokumentasi lapangan per ruang kerja; isi disimpan sebagai base64 (maks. 1,5 MB per foto). */
export const photos = pgTable(
  "photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceHash: text("workspace_hash").notNull(),
    projectId: text("project_id").notNull(),
    mime: text("mime").notNull(),
    bytes: integer("bytes").notNull(),
    data: text("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("photos_ws_idx").on(t.workspaceHash, t.projectId)],
);
