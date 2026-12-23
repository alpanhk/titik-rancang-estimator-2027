// P4 (A4) — GRAF REFERENSI ID STABIL.
// Kontrak wajib: P/agen/1/api.md bagian 7.3 (volumeP4.ts + panels/volumeP4.tsx).
//
// Prinsip:
// - Murni: tanpa React/store, tidak mengubah masukan, tanpa efek samping, tanpa eval.
// - Identitas = ID stabil, BUKAN nomor cetak/urutan/nama. Rename, geser, sembunyikan
//   kolom tidak pernah mengubah key node atau sisi graph.
// - Referensi hanya data: tidak ada kode yang dieksekusi dari formula/referensi.
// - Kosong != nol: nilai yang tidak dapat diselesaikan adalah NaN + issue, bukan 0.
// - Satu proyek: target referensi wajib berada di proyek yang sama; sheet tak dikenal
//   dilaporkan sebagai target hilang (bukan diikuti ke proyek lain).
//
// Arah dependensi: volumeP4 boleh mengimpor types, volumeP1 dan volume (rumus lama).
// volumeP1/volume/multiO/compute TIDAK boleh mengimpor volumeP4.

import type { Project, VolRef, VolRow, VolumeCell, VolumeColumn, VolumeTable, VolumeTableRow, WorkItem } from "./types";
import { VOLUME_ISSUE_CODES, activeVolumeTable, normalizeVolRef, sheetViews, tableOutputColumn, type VolumeIssue } from "./volumeP1";
import { volRowValue } from "./volume";

/** Pemisah internal key node. ID pengguna yang memuat karakter ini tetap aman karena key hanya dipakai internal. */
export const REF_KEY_SEP = "\u0000";
/** Batas kedalaman rantai referensi; lebih dalam dari ini dilaporkan, bukan ditelusuri tanpa batas. */
export const REF_MAX_DEPTH = 512;

export interface RefNode {
  key: string;
  id: string;
  kind: "row" | "item" | "sheet" | "cell";
  sheetId: string;
  itemId?: string;
  tableId?: string;
  columnId?: string;
}

export interface RefGraph {
  nodes: Map<string, RefNode>;
  out: Map<string, string[]>;
  in: Map<string, string[]>;
}

/** Key node stabil: sheet + jenis + ID. Urutan/nama/nomor cetak tidak pernah masuk key. */
export function refKey(sheetId: string, kind: RefNode["kind"], id: string): string {
  return `${sheetId}${REF_KEY_SEP}${kind}${REF_KEY_SEP}${id}`;
}

export interface RefKeyParts {
  sheetId: string;
  kind: RefNode["kind"];
  id: string;
}

/** Urai key node; null bila bukan key P4. */
export function parseRefKey(key: string): RefKeyParts | null {
  const i = key.indexOf(REF_KEY_SEP);
  if (i < 0) return null;
  const j = key.indexOf(REF_KEY_SEP, i + 1);
  if (j < 0) return null;
  const sheetId = key.slice(0, i);
  const kind = key.slice(i + 1, j);
  const id = key.slice(j + 1);
  if (kind !== "row" && kind !== "item" && kind !== "sheet" && kind !== "cell") return null;
  if (!sheetId || !id) return null;
  return { sheetId, kind, id };
}

/** ID sel gabungan yang stabil: item + tabel + baris + kolom (`*` = tanpa baris, mis. kolom kosong). */
export function cellRefId(itemId: string, tableId: string, rowId: string | undefined, columnId: string): string {
  return [itemId, tableId, rowId ?? "*", columnId].join(REF_KEY_SEP);
}

export interface CellRefParts {
  itemId: string;
  tableId: string;
  rowId?: string;
  columnId: string;
}

/** Urai ID sel gabungan; null bila bentuknya bukan ID sel P4. */
export function parseCellRefId(id: string): CellRefParts | null {
  const parts = id.split(REF_KEY_SEP);
  if (parts.length < 4) return null;
  const [itemId, tableId] = parts;
  const columnId = parts[parts.length - 1];
  const rowId = parts.slice(2, -1).join(REF_KEY_SEP);
  if (!itemId || !tableId || !columnId) return null;
  return { itemId, tableId, ...(rowId && rowId !== "*" ? { rowId } : {}), columnId };
}

// ---------- indeks entitas ----------

interface RowOwner {
  sheetId: string;
  itemId: string;
  rowId: string;
  tableId?: string;
  legacy?: VolRow;
  table?: VolumeTable;
  tableRow?: VolumeTableRow;
}

interface SheetInfo {
  sheetId: string;
  name: string;
  project: Project;
}

interface RefIndex {
  sheets: SheetInfo[];
  sheetById: Map<string, SheetInfo>;
  items: Map<string, { sheetId: string; item: WorkItem }>;
  rows: Map<string, RowOwner[]>;
  /** ID mentah (item/baris/sheet) → key node. Satu ID boleh dimiliki beberapa node (antar sheet). */
  byId: Map<string, string[]>;
  nodes: Map<string, RefNode>;
}

function pushMap<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const cur = map.get(key);
  if (cur) {
    if (!cur.includes(value)) cur.push(value);
  } else map.set(key, [value]);
}

function buildIndex(p: Project): RefIndex {
  const sheets: SheetInfo[] = sheetViews(p).map((v) => ({ sheetId: v.sheetId, name: v.name, project: v.project }));
  const index: RefIndex = {
    sheets,
    sheetById: new Map(sheets.map((s) => [s.sheetId, s])),
    items: new Map(),
    rows: new Map(),
    byId: new Map(),
    nodes: new Map(),
  };
  const addNode = (n: RefNode) => {
    if (!index.nodes.has(n.key)) index.nodes.set(n.key, n);
    pushMap(index.byId, n.id, n.key);
  };
  for (const sh of sheets) {
    addNode({ key: refKey(sh.sheetId, "sheet", sh.sheetId), id: sh.sheetId, kind: "sheet", sheetId: sh.sheetId });
    for (const it of sh.project.items) {
      const itemKey = refKey(sh.sheetId, "item", it.id);
      if (!index.items.has(itemKey)) index.items.set(itemKey, { sheetId: sh.sheetId, item: it });
      addNode({ key: itemKey, id: it.id, kind: "item", sheetId: sh.sheetId });
      for (const r of it.vol ?? []) {
        const key = refKey(sh.sheetId, "row", r.id);
        pushMap(index.rows, key, { sheetId: sh.sheetId, itemId: it.id, rowId: r.id, legacy: r });
        addNode({ key, id: r.id, kind: "row", sheetId: sh.sheetId, itemId: it.id });
      }
      for (const t of it.volTables ?? []) {
        for (const row of t.rows) {
          const key = refKey(sh.sheetId, "row", row.id);
          pushMap(index.rows, key, { sheetId: sh.sheetId, itemId: it.id, rowId: row.id, tableId: t.id, table: t, tableRow: row });
          addNode({ key, id: row.id, kind: "row", sheetId: sh.sheetId, itemId: it.id, tableId: t.id });
        }
      }
    }
  }
  return index;
}

interface TargetHit {
  keys: string[];
  sheetId: string;
  exists: boolean;
  itemMismatch: boolean;
}

function targetOfRef(index: RefIndex, ref: VolRef, sourceSheetId: string): TargetHit {
  if (ref.kind === "sheet") {
    const key = refKey(ref.id, "sheet", ref.id);
    const exists = index.nodes.has(key);
    return { keys: exists ? [key] : [], sheetId: ref.id, exists, itemMismatch: false };
  }
  const sheetId = ref.sheetId ?? sourceSheetId;
  const key = refKey(sheetId, ref.kind, ref.id);
  const exists = index.nodes.has(key);
  let itemMismatch = false;
  if (ref.kind === "row" && ref.itemId && exists) {
    const owners = index.rows.get(key) ?? [];
    itemMismatch = !owners.some((o) => o.itemId === ref.itemId);
  }
  return { keys: exists ? [key] : [], sheetId, exists, itemMismatch };
}

interface RawTargetHit {
  keys: string[];
  exists: boolean;
  ambiguous: boolean;
}

/** ID polos (refIds sel) → node. Utamakan sheet sumber; beberapa kecocokan dilaporkan ambigu. */
function targetsOfRawId(index: RefIndex, sourceSheetId: string, rawId: string): RawTargetHit {
  const cands = (index.byId.get(rawId) ?? []).filter((k) => {
    const n = index.nodes.get(k);
    return !!n && (n.kind === "row" || n.kind === "item" || n.kind === "sheet");
  });
  if (!cands.length) return { keys: [], exists: false, ambiguous: false };
  const same = cands.filter((k) => index.nodes.get(k)?.sheetId === sourceSheetId);
  const pool = same.length ? same : cands;
  return { keys: pool, exists: true, ambiguous: pool.length > 1 };
}

// ---------- pemakaian referensi ----------

/** Satu pemakaian referensi pada data (baris lama, kolom referensi, atau sel referensi). */
export interface RefUse {
  sourceKey: string;
  sheetId: string;
  itemId: string;
  rowId?: string;
  tableId?: string;
  columnId?: string;
  kind: "row" | "column" | "cell";
  ref?: VolRef;
  refIds?: string[];
  /** Satuan yang diharapkan sumber (satuan item/kolom) untuk validasi unit. */
  sourceUnit?: string;
}

function forEachRefUse(p: Project, cb: (u: RefUse) => void): void {
  for (const sh of sheetViews(p)) {
    for (const it of sh.project.items) {
      for (const r of it.vol ?? []) {
        if (!r.ref) continue;
        cb({
          sourceKey: refKey(sh.sheetId, "row", r.id),
          sheetId: sh.sheetId,
          itemId: it.id,
          rowId: r.id,
          kind: "row",
          ref: r.ref,
          ...(it.unit ? { sourceUnit: it.unit } : {}),
        });
      }
      for (const t of it.volTables ?? []) {
        for (const col of t.columns) {
          if (!col.ref) continue;
          const rows: (VolumeTableRow | null)[] = t.rows.length ? t.rows : [null];
          for (const row of rows) {
            cb({
              sourceKey: refKey(sh.sheetId, "cell", cellRefId(it.id, t.id, row?.id, col.id)),
              sheetId: sh.sheetId,
              itemId: it.id,
              ...(row ? { rowId: row.id } : {}),
              tableId: t.id,
              columnId: col.id,
              kind: "column",
              ref: col.ref,
              ...(col.unit ?? it.unit ? { sourceUnit: col.unit ?? it.unit } : {}),
            });
          }
        }
        for (const row of t.rows) {
          for (const col of t.columns) {
            if (col.type !== "reference") continue;
            const cell = row.cells[col.id];
            if (!cell?.refIds?.length) continue;
            cb({
              sourceKey: refKey(sh.sheetId, "cell", cellRefId(it.id, t.id, row.id, col.id)),
              sheetId: sh.sheetId,
              itemId: it.id,
              rowId: row.id,
              tableId: t.id,
              columnId: col.id,
              kind: "cell",
              refIds: cell.refIds,
              ...(col.unit ?? cell.unit ?? it.unit ? { sourceUnit: col.unit ?? cell.unit ?? it.unit } : {}),
            });
          }
        }
      }
    }
  }
}

// ---------- graph ----------

/** Bangun graf ketergantungan: node entitas + sisi sumber → target dari VolRow.ref, VolumeColumn.ref, VolumeCell.refIds. */
export function buildRefGraph(p: Project): RefGraph {
  const index = buildIndex(p);
  const g: RefGraph = { nodes: new Map(index.nodes), out: new Map(), in: new Map() };
  const edge = (from: string, to: string) => {
    const o = g.out.get(from);
    if (o) {
      if (!o.includes(to)) o.push(to);
    } else g.out.set(from, [to]);
    const i = g.in.get(to);
    if (i) {
      if (!i.includes(from)) i.push(from);
    } else g.in.set(to, [from]);
  };
  forEachRefUse(p, (u) => {
    if (!g.nodes.has(u.sourceKey)) {
      const parts = parseRefKey(u.sourceKey);
      g.nodes.set(u.sourceKey, {
        key: u.sourceKey,
        id: parts?.id ?? u.sourceKey,
        kind: parts?.kind ?? "cell",
        sheetId: u.sheetId,
        ...(u.itemId ? { itemId: u.itemId } : {}),
        ...(u.tableId ? { tableId: u.tableId } : {}),
        ...(u.columnId ? { columnId: u.columnId } : {}),
      });
    }
    if (u.ref) {
      const hit = targetOfRef(index, u.ref, u.sheetId);
      for (const k of hit.keys) edge(u.sourceKey, k);
    } else if (u.refIds) {
      for (const rid of u.refIds) {
        const hit = targetsOfRawId(index, u.sheetId, rid);
        for (const k of hit.keys) edge(u.sourceKey, k);
      }
    }
  });
  return g;
}

/** Semua node yang bergantung (langsung/tidak langsung) pada `changed`; seed sendiri tidak ikut keluaran. */
export function affectedBy(g: RefGraph, changed: string[]): string[] {
  const seeds = new Set<string>();
  for (const c of changed) {
    if (g.nodes.has(c)) seeds.add(c);
    else for (const [k, n] of g.nodes) if (n.id === c) seeds.add(k);
  }
  const seen = new Set(seeds);
  const queue = [...seeds];
  const out: string[] = [];
  while (queue.length) {
    const cur = queue.shift() as string;
    for (const dep of g.in.get(cur) ?? []) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      out.push(dep);
      queue.push(dep);
    }
  }
  return out;
}

// ---------- label & kandidat pemilih ----------

/** Label manusia untuk satu key node (bukan identitas; boleh berubah saat rename). */
export function refLabel(p: Project, key: string): string {
  const index = buildIndex(p);
  const parts = parseRefKey(key);
  if (!parts) return key;
  const sh = index.sheetById.get(parts.sheetId);
  const sheetName = sh?.name ?? parts.sheetId;
  if (parts.kind === "sheet") return `${sheetName} (sheet)`;
  if (parts.kind === "item") {
    const it = sh?.project.items.find((x) => x.id === parts.id);
    return `${sheetName} / ${it?.name ?? parts.id}`;
  }
  if (parts.kind === "row") {
    const owner = (index.rows.get(key) ?? [])[0];
    const item = owner ? sh?.project.items.find((x) => x.id === owner.itemId) : undefined;
    const name = owner?.legacy?.ket || owner?.table?.name || parts.id;
    return `${sheetName} / ${item?.name ?? owner?.itemId ?? "?"} / ${name}`;
  }
  const cp = parseCellRefId(parts.id);
  if (!cp) return `${sheetName} / sel ${parts.id}`;
  const item = sh?.project.items.find((x) => x.id === cp.itemId);
  const table = item?.volTables?.find((t) => t.id === cp.tableId);
  const col = table?.columns.find((c) => c.id === cp.columnId);
  return `${sheetName} / ${item?.name ?? cp.itemId} / ${table?.name ?? cp.tableId} / ${col?.name ?? cp.columnId}${cp.rowId ? ` [${cp.rowId}]` : ""}`;
}

export interface RefCandidate {
  key: string;
  id: string;
  kind: "sheet" | "item" | "row";
  sheetId: string;
  sheetName: string;
  itemId?: string;
  itemName?: string;
  tableId?: string;
  name: string;
  unit?: string;
}

/** Kontrak props pemilih referensi (A4/P4) — dipakai panel dan integrator A12. */
export interface ReferencePickerProps {
  itemId: string;
  rowId?: string;
  columnId?: string;
  onPick?: (r: VolRef) => void;
}

/** Daftar target yang boleh dipilih pemilih referensi (sheet, pekerjaan, rincian) dalam satu proyek. */
export function refCandidates(p: Project): RefCandidate[] {
  const out: RefCandidate[] = [];
  for (const sh of sheetViews(p)) {
    out.push({ key: refKey(sh.sheetId, "sheet", sh.sheetId), id: sh.sheetId, kind: "sheet", sheetId: sh.sheetId, sheetName: sh.name, name: sh.name });
    for (const it of sh.project.items) {
      out.push({
        key: refKey(sh.sheetId, "item", it.id),
        id: it.id,
        kind: "item",
        sheetId: sh.sheetId,
        sheetName: sh.name,
        itemId: it.id,
        itemName: it.name,
        name: it.name,
        ...(it.unit ? { unit: it.unit } : {}),
      });
      for (const r of it.vol ?? []) {
        out.push({
          key: refKey(sh.sheetId, "row", r.id),
          id: r.id,
          kind: "row",
          sheetId: sh.sheetId,
          sheetName: sh.name,
          itemId: it.id,
          itemName: it.name,
          name: r.ket || r.id,
          ...(it.unit ? { unit: it.unit } : {}),
        });
      }
      for (const t of it.volTables ?? []) {
        for (const row of t.rows) {
          out.push({
            key: refKey(sh.sheetId, "row", row.id),
            id: row.id,
            kind: "row",
            sheetId: sh.sheetId,
            sheetName: sh.name,
            itemId: it.id,
            itemName: it.name,
            tableId: t.id,
            name: `${t.name} · ${row.id}`,
            ...(it.unit ? { unit: it.unit } : {}),
          });
        }
      }
    }
  }
  return out;
}

// ---------- nilai ----------

interface Resolver {
  p: Project;
  g: RefGraph;
  index: RefIndex;
  memo: Map<string, number>;
  issues: VolumeIssue[];
  seen: Set<string>;
  cycles: Set<string>;
}

function newResolver(p: Project, g: RefGraph, index: RefIndex): Resolver {
  return { p, g, index, memo: new Map(), issues: [], seen: new Set(), cycles: new Set() };
}

function pushIssue(ctx: Resolver, code: string, sev: VolumeIssue["sev"], msg: string, where?: Partial<VolumeIssue>): void {
  const it: VolumeIssue = { code, sev, msg, ...where };
  const k = [it.code, it.sev, it.msg, it.sheetId ?? "", it.itemId ?? "", it.rowId ?? ""].join(REF_KEY_SEP);
  if (ctx.seen.has(k)) return;
  ctx.seen.add(k);
  ctx.issues.push(it);
}

function whereOfKey(index: RefIndex, key: string): Partial<VolumeIssue> {
  const parts = parseRefKey(key);
  if (!parts) return {};
  if (parts.kind === "cell") {
    const cp = parseCellRefId(parts.id);
    return { sheetId: parts.sheetId, ...(cp ? { itemId: cp.itemId, ...(cp.rowId ? { rowId: cp.rowId } : {}) } : {}) };
  }
  if (parts.kind === "item") return { sheetId: parts.sheetId, itemId: parts.id };
  if (parts.kind === "row") return { sheetId: parts.sheetId, rowId: parts.id };
  return { sheetId: parts.sheetId };
}

function enter(ctx: Resolver, key: string, path: Set<string>): boolean {
  if (path.has(key)) {
    if (!ctx.cycles.has(key)) {
      ctx.cycles.add(key);
      // Jalur dependensi lengkap agar pengguna tahu mengapa nilai dibatalkan.
      const chain = [...path];
      const at = chain.indexOf(key);
      const nodes = at >= 0 ? chain.slice(at) : [];
      const labels = [...nodes, key].map((k) => `"${refLabel(ctx.p, k)}"`).join(" → ");
      pushIssue(ctx, VOLUME_ISSUE_CODES.REF_CYCLE, "warn", `Referensi siklus: ${labels}`, whereOfKey(ctx.index, key));
    }
    return false;
  }
  if (path.size >= REF_MAX_DEPTH) {
    pushIssue(ctx, VOLUME_ISSUE_CODES.REF, "warn", `Rantai referensi melebihi batas ${REF_MAX_DEPTH} langkah`, whereOfKey(ctx.index, key));
    return false;
  }
  path.add(key);
  return true;
}

function factorOf(ref: VolRef): number {
  const f = ref.factor ?? 1;
  return Number.isFinite(f) && f > 0 ? f : 1;
}

function signed(value: number, ref: VolRef): number {
  return value * factorOf(ref) * (ref.op === "kurang" ? -1 : 1);
}

function edgeExists(ctx: Resolver, from: string, to: string): boolean {
  return (ctx.g.out.get(from) ?? []).includes(to);
}

function resolveNode(ctx: Resolver, key: string, path: Set<string>): number {
  const cached = ctx.memo.get(key);
  if (cached !== undefined) return cached;
  const parts = parseRefKey(key);
  let v = Number.NaN;
  if (!parts) {
    pushIssue(ctx, VOLUME_ISSUE_CODES.REF, "warn", `Key referensi tidak dikenal: "${key}"`);
  } else if (parts.kind === "cell") {
    v = resolveCell(ctx, parts.sheetId, parts.id, path);
  } else if (enter(ctx, key, path)) {
    try {
      if (parts.kind === "sheet") v = resolveSheetValue(ctx, parts.sheetId, path);
      else if (parts.kind === "item") v = resolveItemValue(ctx, parts.sheetId, parts.id, path);
      else v = resolveRowValue(ctx, key, path);
    } finally {
      path.delete(key);
    }
  }
  if (Number.isFinite(v)) ctx.memo.set(key, v);
  return v;
}

function resolveSheetValue(ctx: Resolver, sheetId: string, path: Set<string>): number {
  const sh = ctx.index.sheetById.get(sheetId);
  if (!sh) {
    pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Sheet target "${sheetId}" tidak ditemukan di proyek ini`, { sheetId });
    return Number.NaN;
  }
  let sum = 0;
  let any = false;
  for (const it of sh.project.items) {
    const v = resolveNode(ctx, refKey(sheetId, "item", it.id), path);
    if (Number.isFinite(v)) {
      sum += v;
      any = true;
    }
  }
  return any ? sum : Number.NaN;
}

function resolveItemValue(ctx: Resolver, sheetId: string, itemId: string, path: Set<string>): number {
  const sh = ctx.index.sheetById.get(sheetId);
  const it = sh?.project.items.find((x) => x.id === itemId);
  if (!sh || !it) {
    pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Pekerjaan target "${itemId}" tidak ditemukan`, { sheetId, itemId });
    return Number.NaN;
  }
  const table = activeVolumeTable(it);
  const out = table ? tableOutputColumn(table) : undefined;
  if (table && out) {
    let sum = 0;
    let any = false;
    for (const row of table.rows) {
      const v = resolveCell(ctx, sheetId, cellRefId(it.id, table.id, row.id, out.id), path);
      if (Number.isFinite(v)) {
        sum += v;
        any = true;
      }
    }
    return any ? sum : Number.NaN;
  }
  if (it.vol?.length) {
    let sum = 0;
    let any = false;
    for (const r of it.vol) {
      const v = resolveNode(ctx, refKey(sheetId, "row", r.id), path);
      if (Number.isFinite(v)) {
        sum += v;
        any = true;
      }
    }
    return any ? sum : Number.NaN;
  }
  if (typeof it.qty === "number" && Number.isFinite(it.qty)) return it.qty;
  return Number.NaN;
}

function resolveRowValue(ctx: Resolver, key: string, path: Set<string>): number {
  const owner = (ctx.index.rows.get(key) ?? [])[0];
  if (!owner) {
    pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Baris target "${key}" tidak ditemukan`, whereOfKey(ctx.index, key));
    return Number.NaN;
  }
  if (owner.legacy) {
    const r = owner.legacy;
    if (r.ref) {
      const hit = targetOfRef(ctx.index, r.ref, owner.sheetId);
      if (!hit.keys.length || !edgeExists(ctx, key, hit.keys[0])) {
        pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Sumber referensi rincian "${r.id}" tidak tersedia; nilai manual baris dipakai`, whereOfKey(ctx.index, key));
        return volRowValue(r);
      }
      const tv = resolveNode(ctx, hit.keys[0], path);
      if (!Number.isFinite(tv)) return Number.NaN;
      return signed(tv, r.ref);
    }
    return volRowValue(r);
  }
  if (owner.table && owner.tableRow) {
    const table = owner.table;
    const row = owner.tableRow;
    const out = tableOutputColumn(table);
    if (out) return resolveCell(ctx, owner.sheetId, cellRefId(owner.itemId, table.id, row.id, out.id), path);
    let sum = 0;
    let any = false;
    for (const col of table.columns) {
      if (!col.ref && col.type !== "reference") continue;
      const v = resolveCell(ctx, owner.sheetId, cellRefId(owner.itemId, table.id, row.id, col.id), path);
      if (Number.isFinite(v)) {
        sum += v;
        any = true;
      }
    }
    if (any) return sum;
    pushIssue(ctx, VOLUME_ISSUE_CODES.TABLE_OUTPUT, "warn", `Baris tabel "${row.id}" tidak punya nilai keluaran`, whereOfKey(ctx.index, key));
  }
  return Number.NaN;
}

interface CellEntities {
  item: WorkItem;
  table: VolumeTable;
  row?: VolumeTableRow;
  column: VolumeColumn;
}

function findCellEntities(ctx: Resolver, sheetId: string, cellId: string): CellEntities | null {
  const cp = parseCellRefId(cellId);
  const sh = ctx.index.sheetById.get(sheetId);
  const item = cp ? sh?.project.items.find((x) => x.id === cp.itemId) : undefined;
  const table = cp ? item?.volTables?.find((t) => t.id === cp.tableId) : undefined;
  const column = cp ? table?.columns.find((c) => c.id === cp.columnId) : undefined;
  if (!cp || !sh || !item || !table || !column) return null;
  const row = cp.rowId ? table.rows.find((r) => r.id === cp.rowId) : undefined;
  return { item, table, ...(row ? { row } : {}), column };
}

function resolveCell(ctx: Resolver, sheetId: string, cellId: string, path: Set<string>): number {
  const key = refKey(sheetId, "cell", cellId);
  const cached = ctx.memo.get(key);
  if (cached !== undefined) return cached;
  if (!enter(ctx, key, path)) return Number.NaN;
  let v = Number.NaN;
  try {
    const ent = findCellEntities(ctx, sheetId, cellId);
    if (!ent) {
      pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Sel target "${cellId}" tidak ditemukan`, whereOfKey(ctx.index, key));
      return Number.NaN;
    }
    const cell: VolumeCell | undefined = ent.row?.cells[ent.column.id];
    if (ent.column.ref) {
      const hit = targetOfRef(ctx.index, ent.column.ref, sheetId);
      if (!hit.keys.length || !edgeExists(ctx, key, hit.keys[0])) {
        pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Sumber referensi kolom "${ent.column.id}" tidak tersedia; nilai cache sel dipakai`, whereOfKey(ctx.index, key));
        if (typeof cell?.value === "number" && Number.isFinite(cell.value)) v = cell.value;
      } else {
        const tv = resolveNode(ctx, hit.keys[0], path);
        if (Number.isFinite(tv)) v = signed(tv, ent.column.ref);
      }
    } else if (ent.column.type === "reference" && cell?.refIds?.length) {
      let sum = 0;
      let any = false;
      let unresolved = false;
      for (const rid of cell.refIds) {
        const hit = targetsOfRawId(ctx.index, sheetId, rid);
        if (!hit.exists) {
          pushIssue(ctx, VOLUME_ISSUE_CODES.REF_TARGET, "warn", `ID referensi sel "${rid}" tidak ditemukan`, whereOfKey(ctx.index, key));
          continue;
        }
        if (hit.ambiguous) {
          pushIssue(ctx, VOLUME_ISSUE_CODES.REF, "warn", `ID referensi sel "${rid}" ambigu (${hit.keys.length} target)`, whereOfKey(ctx.index, key));
          continue;
        }
        if (!edgeExists(ctx, key, hit.keys[0])) continue;
        const tv = resolveNode(ctx, hit.keys[0], path);
        if (Number.isFinite(tv)) {
          sum += tv;
          any = true;
        } else unresolved = true;
      }
      // Target ada tetapi nilainya tidak dapat diselesaikan (siklus/putus) TIDAK boleh
      // diganti nilai cache: sel dependen harus ikut tidak sah.
      if (unresolved) v = Number.NaN;
      else if (any) v = sum;
      else if (typeof cell.value === "number" && Number.isFinite(cell.value)) v = cell.value;
    } else if (typeof cell?.value === "number" && Number.isFinite(cell.value)) {
      v = cell.value;
    }
  } finally {
    path.delete(key);
  }
  if (Number.isFinite(v)) ctx.memo.set(key, v);
  return v;
}

export interface RefResolver {
  graph: RefGraph;
  /** Nilai satu sumber referensi; tiap panggilan punya memo/siklus sendiri. */
  resolve(from: { sheetId: string; itemId: string; rowId?: string; tableId?: string; columnId?: string }): {
    value: number;
    chain: string[];
    issues: VolumeIssue[];
  };
}

/**
 * Resolver dengan satu indeks/graf yang dipakai ulang untuk banyak pembacaan
 * (audit P9 dan revisi perhitungan A12). Tiap `resolve` tetap memakai memo dan
 * deteksi siklus sendiri; tidak ada nilai yang dibagikan antar pembacaan.
 */
export function createRefResolver(p: Project, g?: RefGraph): RefResolver {
  const graph = g ?? buildRefGraph(p);
  const index = buildIndex(p);
  return {
    graph,
    resolve(from) {
      const sourceKey = from.columnId
        ? refKey(from.sheetId, "cell", cellRefId(from.itemId, from.tableId ?? "", from.rowId, from.columnId))
        : from.rowId
          ? refKey(from.sheetId, "row", from.rowId)
          : refKey(from.sheetId, "item", from.itemId);
      const ctx = newResolver(p, graph, index);
      const resolved = resolveNode(ctx, sourceKey, new Set());
      // Satu siklus di klosur dependensi membatalkan nilai akhir: angka yang dirakit
      // dari cabang siklik (sebagian atau lewat cache) tidak boleh tampak sah.
      const value = ctx.cycles.size ? Number.NaN : resolved;
      return { value, chain: dependencyChain(graph, sourceKey), issues: ctx.issues };
    },
  };
}

/**
 * Nilai satu sumber referensi (baris/pekerjaan/sel) dengan rantai ketergantungannya.
 * Nilai yang tidak dapat diselesaikan = NaN + issues; TIDAK pernah dianggap 0.
 * `chain` berisi key node (pakai `refLabel` untuk tampilan), sumber lebih dulu.
 */
export function resolveRefValue(
  p: Project,
  g: RefGraph,
  from: { sheetId: string; itemId: string; rowId?: string; tableId?: string; columnId?: string },
): { value: number; chain: string[]; issues: VolumeIssue[] } {
  return createRefResolver(p, g).resolve(from);
}

/** Semua node terjangkau dari sumber (DFS pra-urutan, siklus dipotong). */
function dependencyChain(g: RefGraph, sourceKey: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [sourceKey];
  while (stack.length && out.length < REF_MAX_DEPTH) {
    const k = stack.pop() as string;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    const deps = g.out.get(k) ?? [];
    for (let i = deps.length - 1; i >= 0; i--) stack.push(deps[i]);
  }
  return out;
}

// ---------- validasi graph ----------

function unitOfTargetKey(index: RefIndex, key: string): string | undefined {
  const parts = parseRefKey(key);
  if (!parts) return undefined;
  const sh = index.sheetById.get(parts.sheetId);
  if (!sh) return undefined;
  if (parts.kind === "item") return sh.project.items.find((x) => x.id === parts.id)?.unit;
  if (parts.kind === "row") {
    const owner = (index.rows.get(key) ?? [])[0];
    return owner ? sh.project.items.find((x) => x.id === owner.itemId)?.unit : undefined;
  }
  if (parts.kind === "cell") {
    const cp = parseCellRefId(parts.id);
    const it = cp ? sh.project.items.find((x) => x.id === cp.itemId) : undefined;
    const col = cp ? it?.volTables?.find((t) => t.id === cp.tableId)?.columns.find((c) => c.id === cp.columnId) : undefined;
    return col?.unit ?? it?.unit;
  }
  return undefined;
}

/**
 * Masalah referensi P4: target hilang/lintas proyek, siklus, satuan tidak konsisten,
 * ID sel ambigu. Memakai kode `VOLUME_ISSUE_CODES` P1 (bukan kode baru).
 */
export function refIssues(p: Project, g?: RefGraph): VolumeIssue[] {
  const graph = g ?? buildRefGraph(p);
  const index = buildIndex(p);
  const issues: VolumeIssue[] = [];
  const seen = new Set<string>();
  const push = (code: string, sev: VolumeIssue["sev"], msg: string, where?: Partial<VolumeIssue>) => {
    const it: VolumeIssue = { code, sev, msg, ...where };
    const k = [it.code, it.sev, it.msg, it.sheetId ?? "", it.itemId ?? "", it.rowId ?? ""].join(REF_KEY_SEP);
    if (seen.has(k)) return;
    seen.add(k);
    issues.push(it);
  };

  forEachRefUse(p, (u) => {
    const where: Partial<VolumeIssue> = { sheetId: u.sheetId, itemId: u.itemId, ...(u.rowId ? { rowId: u.rowId } : {}) };
    if (u.ref) {
      const norm = normalizeVolRef(u.ref);
      if (typeof norm === "string") {
        push(VOLUME_ISSUE_CODES.REF, "error", `Referensi tidak sah: ${norm}`, where);
        return;
      }
      const hit = targetOfRef(index, norm, u.sheetId);
      if (!hit.exists) {
        const t = norm.kind === "sheet" ? `sheet "${norm.id}"` : `${norm.kind} "${norm.id}"${norm.sheetId ? ` di sheet "${norm.sheetId}"` : ""}`;
        push(VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Target referensi ${t} tidak ditemukan (mungkin lintas proyek)`, where);
        return;
      }
      if (hit.itemMismatch) push(VOLUME_ISSUE_CODES.REF_TARGET, "warn", `Baris target "${norm.id}" bukan milik pekerjaan "${norm.itemId ?? ""}"`, where);
      const target = hit.keys[0];
      if (target && target === u.sourceKey) {
        const label = `"${refLabel(p, u.sourceKey)}"`;
        push(VOLUME_ISSUE_CODES.REF_CYCLE, "warn", `Referensi menunjuk dirinya sendiri: ${label} → ${label}`, where);
      }
      const tu = target ? unitOfTargetKey(index, target) : undefined;
      if (tu && u.sourceUnit && tu.trim() && u.sourceUnit.trim() && tu !== u.sourceUnit)
        push(VOLUME_ISSUE_CODES.REF_UNIT, "warn", `Satuan target "${tu}" berbeda dari sumber "${u.sourceUnit}"`, where);
    } else if (u.refIds) {
      for (const rid of u.refIds) {
        const hit = targetsOfRawId(index, u.sheetId, rid);
        if (!hit.exists) {
          push(VOLUME_ISSUE_CODES.REF_TARGET, "warn", `ID referensi "${rid}" tidak ditemukan (mungkin lintas proyek)`, where);
          continue;
        }
        if (hit.ambiguous) push(VOLUME_ISSUE_CODES.REF, "warn", `ID referensi "${rid}" ambigu (${hit.keys.length} target)`, where);
        for (const k of hit.keys) {
          if (k === u.sourceKey) {
            const label = `"${refLabel(p, k)}"`;
            push(VOLUME_ISSUE_CODES.REF_CYCLE, "warn", `Sel merujuk dirinya sendiri: ${label} → ${label}`, where);
          }
          const tu = unitOfTargetKey(index, k);
          if (tu && u.sourceUnit && tu.trim() && u.sourceUnit.trim() && tu !== u.sourceUnit)
            push(VOLUME_ISSUE_CODES.REF_UNIT, "warn", `Satuan target "${tu}" berbeda dari sumber "${u.sourceUnit}"`, where);
        }
      }
    }
  });

  // Dependensi agregasi resolver bukan referensi tersimpan. Tambahkan hanya pada
  // traversal siklus, agar graf penghapusan tetap berisi tautan eksplisit saja.
  const dependencies = (key: string): readonly string[] => {
    const node = parseRefKey(key);
    if (!node) return graph.out.get(key) ?? [];
    if (node.kind === "sheet") {
      return (index.sheetById.get(node.sheetId)?.project.items ?? [])
        .map((item) => refKey(node.sheetId, "item", item.id));
    }
    if (node.kind === "item") {
      const item = index.items.get(key)?.item;
      const table = item ? activeVolumeTable(item) : undefined;
      const out = table ? tableOutputColumn(table) : undefined;
      if (table && out) return table.rows.map((row) => refKey(node.sheetId, "cell", cellRefId(node.id, table.id, row.id, out.id)));
      return (item?.vol ?? []).map((row) => refKey(node.sheetId, "row", row.id));
    }
    if (node.kind === "row") {
      const owner = index.rows.get(key)?.[0];
      const table = owner?.table;
      if (owner && table && owner.tableRow) {
        const out = tableOutputColumn(table);
        return (out ? [out] : table.columns.filter((col) => col.ref || col.type === "reference"))
          .map((col) => refKey(node.sheetId, "cell", cellRefId(owner.itemId, table.id, owner.rowId, col.id)));
      }
    }
    return graph.out.get(key) ?? [];
  };

  // Siklus pada graph (DFS warna, tanpa rekursi).
  const color = new Map<string, 0 | 1 | 2>();
  const cycleDone = new Set<string>();
  for (const start of graph.nodes.keys()) {
    if (color.get(start)) continue;
    color.set(start, 1);
    const stack: { n: string; i: number; edges: readonly string[] }[] = [{ n: start, i: 0, edges: dependencies(start) }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = top.edges[top.i];
      if (next === undefined) {
        color.set(top.n, 2);
        stack.pop();
        continue;
      }
      top.i++;
      const c = color.get(next) ?? 0;
      if (c === 1) {
        const sig = `${top.n}${REF_KEY_SEP}${next}`;
        if (!cycleDone.has(sig)) {
          cycleDone.add(sig);
          // Jalur siklus lengkap: dari kemunculan pertama target sampai kembali ke target.
          const at = stack.findIndex((s) => s.n === next);
          const nodes = (at >= 0 ? stack.slice(at) : [{ n: top.n }]).map((s) => s.n);
          const labels = [...nodes, next].map((k) => `"${refLabel(p, k)}"`).join(" → ");
          push(VOLUME_ISSUE_CODES.REF_CYCLE, "warn", `Siklus referensi: ${labels}`, whereOfKey(index, top.n));
        }
      } else if (c === 0) {
        color.set(next, 1);
        stack.push({ n: next, i: 0, edges: dependencies(next) });
      }
    }
  }
  return issues;
}

// ---------- penghapusan aman ----------

/** Perluas target ke entitas yang ikut terhapus (sheet → isinya, item → baris/sel, baris tabel → selnya). */
function deleteScope(index: RefIndex, g: RefGraph, key: string): Set<string> {
  const scope = new Set<string>([key]);
  const node = g.nodes.get(key);
  if (!node) return scope;
  if (node.kind === "sheet") {
    for (const [k, n] of g.nodes) if (n.sheetId === node.sheetId) scope.add(k);
  } else if (node.kind === "item") {
    for (const [k, n] of g.nodes) if (n.sheetId === node.sheetId && n.itemId === node.id) scope.add(k);
  } else if (node.kind === "row" && node.tableId) {
    for (const [k, n] of g.nodes) {
      if (n.sheetId !== node.sheetId || n.kind !== "cell" || n.tableId !== node.tableId) continue;
      const cp = parseCellRefId(n.id);
      if (cp?.rowId === node.id) scope.add(k);
    }
  }
  return scope;
}

function idToKeys(g: RefGraph, ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const keys = g.nodes.has(id) ? [id] : [...g.nodes.entries()].filter(([, n]) => n.id === id).map(([k]) => k);
    for (const k of keys) if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/** Cek aman menghapus ID: blokir bila masih dirujuk sumber di luar himpunan yang dihapus. */
export function planDeleteRefs(p: Project, ids: string[]): { allowed: boolean; blocked: { id: string; by: string[] }[] } {
  const g = buildRefGraph(p);
  const targets = idToKeys(g, ids);
  if (!targets.length) return { allowed: true, blocked: [] };
  const scopes = new Map<string, Set<string>>();
  const all = new Set<string>();
  for (const t of targets) {
    const s = deleteScope(buildIndex(p), g, t);
    scopes.set(t, s);
    for (const k of s) all.add(k);
  }
  const blocked: { id: string; by: string[] }[] = [];
  const done = new Set<string>();
  for (const t of targets) {
    const node = g.nodes.get(t);
    const by = new Set<string>();
    for (const k of scopes.get(t) ?? []) {
      for (const src of g.in.get(k) ?? []) if (!all.has(src)) by.add(src);
    }
    const id = node?.id ?? t;
    const sig = `${id}${REF_KEY_SEP}${[...by].sort().join("|")}`;
    if (by.size && !done.has(sig)) {
      done.add(sig);
      blocked.push({ id, by: [...by].sort() });
    }
  }
  return { allowed: blocked.length === 0, blocked };
}

// ---------- putus hubungan ke manual ----------

export interface RefDetachEntry {
  sourceKey: string;
  sheetId: string;
  itemId: string;
  rowId?: string;
  tableId?: string;
  columnId?: string;
  kind: "row" | "column" | "cell";
  ref?: VolRef;
  refIds?: string[];
  locked: boolean;
}

export interface RefDetachResult {
  project: Project;
  detached: RefDetachEntry[];
  blocked: { id: string; by: string[] }[];
}

/**
 * Putus hubungan referensi ke `ids` secara EKSPLISIT dan ubah sumbernya menjadi manual:
 * VolRow.ref dihapus, VolumeColumn.ref dihapus, VolumeCell.refIds yang menunjuk target
 * dibuang. Nilai manual/cache yang sudah ada dipertahankan; tidak ada nilai target yang
 * disalin diam-diam. Kolom referensi ber-`locked` menolak pelepasan kecuali `force`.
 * Hanya sheet aktif (bidang root) yang diproses; sheet nonaktif dipanggil terpisah.
 */
export function detachRefsToManual(sheet: Project, ids: string[], opts?: { force?: boolean }): RefDetachResult {
  const index = buildIndex(sheet);
  const g = buildRefGraph(sheet);
  const targetKeys = new Set(idToKeys(g, ids));
  if (!targetKeys.size) return { project: sheet, detached: [], blocked: [] };
  const sheetId = sheet.multiRab?.activeId ?? sheet.id;
  const planned: RefDetachEntry[] = [];
  const blockedMap = new Map<string, Set<string>>();
  const block = (keys: string[], sourceKey: string) => {
    for (const k of keys) {
      if (!targetKeys.has(k)) continue;
      const id = g.nodes.get(k)?.id ?? k;
      const cur = blockedMap.get(id) ?? new Set<string>();
      cur.add(sourceKey);
      blockedMap.set(id, cur);
    }
  };
  for (const it of sheet.items) {
    for (const r of it.vol ?? []) {
      if (!r.ref) continue;
      const hit = targetOfRef(index, r.ref, sheetId);
      if (!hit.keys.some((k) => targetKeys.has(k))) continue;
      planned.push({
        sourceKey: refKey(sheetId, "row", r.id),
        sheetId,
        itemId: it.id,
        rowId: r.id,
        kind: "row",
        ref: r.ref,
        locked: false,
      });
    }
    for (const t of it.volTables ?? []) {
      for (const col of t.columns) {
        if (!col.ref) continue;
        const hit = targetOfRef(index, col.ref, sheetId);
        if (!hit.keys.some((k) => targetKeys.has(k))) continue;
        const sourceKey = refKey(sheetId, "cell", cellRefId(it.id, t.id, undefined, col.id));
        if (col.locked === true && !opts?.force) {
          block(hit.keys, sourceKey);
          continue;
        }
        planned.push({ sourceKey, sheetId, itemId: it.id, tableId: t.id, columnId: col.id, kind: "column", ref: col.ref, locked: col.locked === true });
      }
      for (const row of t.rows) {
        for (const col of t.columns) {
          if (col.type !== "reference") continue;
          const cell = row.cells[col.id];
          if (!cell?.refIds?.length) continue;
          const kept: string[] = [];
          const removed: string[] = [];
          for (const rid of cell.refIds) {
            const hit = targetsOfRawId(index, sheetId, rid);
            if (hit.keys.some((k) => targetKeys.has(k))) removed.push(rid);
            else kept.push(rid);
          }
          if (!removed.length) continue;
          const sourceKey = refKey(sheetId, "cell", cellRefId(it.id, t.id, row.id, col.id));
          if (col.locked === true && !opts?.force) {
            for (const rid of removed) {
              const hit = targetsOfRawId(index, sheetId, rid);
              block(hit.keys, sourceKey);
            }
            continue;
          }
          planned.push({
            sourceKey,
            sheetId,
            itemId: it.id,
            rowId: row.id,
            tableId: t.id,
            columnId: col.id,
            kind: "cell",
            refIds: kept,
            locked: col.locked === true,
          });
        }
      }
    }
  }
  if (blockedMap.size) return { project: sheet, detached: [], blocked: [...blockedMap.entries()].map(([id, by]) => ({ id, by: [...by].sort() })) };
  if (!planned.length) return { project: sheet, detached: [], blocked: [] };
  const bySource = new Map(planned.map((e) => [e.sourceKey, e]));
  const items = sheet.items.map((it) => {
    let changed = false;
    const vol = it.vol?.map((r) => {
      const plan = bySource.get(refKey(sheetId, "row", r.id));
      if (!plan || plan.kind !== "row") return r;
      changed = true;
      const { ref: _ref, ...rest } = r;
      void _ref;
      return rest;
    });
    const volTables = it.volTables?.map((t) => {
      let tChanged = false;
      const columns = t.columns.map((c) => {
        const plan = bySource.get(refKey(sheetId, "cell", cellRefId(it.id, t.id, undefined, c.id)));
        if (!plan || plan.kind !== "column") return c;
        tChanged = true;
        const { ref: _ref, ...rest } = c;
        void _ref;
        return rest;
      });
      const rows = t.rows.map((row) => {
        let rChanged = false;
        const cells: Record<string, VolumeCell> = {};
        for (const [cid, cell] of Object.entries(row.cells)) {
          const plan = bySource.get(refKey(sheetId, "cell", cellRefId(it.id, t.id, row.id, cid)));
          if (!plan || plan.kind !== "cell") {
            cells[cid] = cell;
            continue;
          }
          rChanged = true;
          const next: VolumeCell = { ...cell };
          if (plan.refIds?.length) next.refIds = plan.refIds;
          else delete next.refIds;
          cells[cid] = next;
        }
        if (!rChanged) return row;
        tChanged = true;
        return { ...row, cells };
      });
      if (!tChanged) return t;
      changed = true;
      return { ...t, columns, rows };
    });
    if (!changed) return it;
    return { ...it, ...(vol ? { vol } : {}), ...(volTables ? { volTables } : {}) };
  });
  return { project: { ...sheet, items }, detached: planned, blocked: [] };
}

// ---------- remap saat clone ----------

function remapRefIds(ids: string[], idMap: ReadonlyMap<string, string>, rowMap: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const next = rowMap.get(id) ?? idMap.get(id) ?? id;
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
  }
  return out;
}

function remapOneRef(ref: VolRef, idMap: ReadonlyMap<string, string>, rowMap: ReadonlyMap<string, string>): VolRef {
  const out: VolRef = { ...ref };
  if (ref.kind === "item") {
    const n = idMap.get(ref.id);
    if (n) out.id = n;
  } else if (ref.kind === "row") {
    const n = rowMap.get(ref.id) ?? idMap.get(ref.id);
    if (n) out.id = n;
    if (ref.itemId) {
      const ni = idMap.get(ref.itemId);
      if (ni) out.itemId = ni;
    }
  } else {
    const n = idMap.get(ref.id);
    if (n) out.id = n;
  }
  if (ref.sheetId) {
    const ns = idMap.get(ref.sheetId);
    if (ns) out.sheetId = ns;
  }
  return out;
}

function rawRefOf(raw: string): VolRef | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const norm = normalizeVolRef(parsed);
    return typeof norm === "string" ? null : norm;
  } catch {
    return null;
  }
}

/**
 * Remap seluruh referensi satu sheet setelah klon/duplikasi: VolRow.ref,
 * VolumeColumn.ref, VolumeCell.refIds (dan raw JSON referensi kolom referensi).
 * ID yang tidak ada di peta dipertahankan (mis. node sheet yang tidak disalin).
 * Tidak mengubah masukan.
 */
export function remapSheetRefs(sheet: Project, idMap: ReadonlyMap<string, string>, rowMap: ReadonlyMap<string, string>): Project {
  const items = sheet.items.map((it) => {
    const vol = it.vol?.map((r) => (r.ref ? { ...r, ref: remapOneRef(r.ref, idMap, rowMap) } : r));
    const volTables = it.volTables?.map((t) => {
      const columns = t.columns.map((c) => (c.ref ? { ...c, ref: remapOneRef(c.ref, idMap, rowMap) } : c));
      const rows = t.rows.map((row) => {
        const cells: Record<string, VolumeCell> = {};
        for (const [cid, cell] of Object.entries(row.cells)) {
          let next: VolumeCell = cell;
          if (cell.refIds?.length) next = { ...next, refIds: remapRefIds(cell.refIds, idMap, rowMap) };
          const col = t.columns.find((c) => c.id === cid);
          if (col?.type === "reference" && typeof cell.raw === "string") {
            const rr = rawRefOf(cell.raw);
            if (rr) next = { ...next, raw: JSON.stringify(remapOneRef(rr, idMap, rowMap)) };
          }
          cells[cid] = next;
        }
        return { ...row, cells };
      });
      return { ...t, columns, rows };
    });
    if (!vol && !volTables) return it;
    return { ...it, ...(vol ? { vol } : {}), ...(volTables ? { volTables } : {}) };
  });
  return { ...sheet, items };
}

// ---------- pratinjau perubahan berantai ----------

function withoutTargets(g: RefGraph, targets: Set<string>): RefGraph {
  const out = new Map<string, string[]>();
  const inn = new Map<string, string[]>();
  for (const [k, list] of g.out) {
    if (targets.has(k)) continue;
    const kept = list.filter((x) => !targets.has(x));
    if (kept.length) out.set(k, kept);
  }
  for (const [k, list] of g.in) {
    if (targets.has(k)) continue;
    const kept = list.filter((x) => !targets.has(x));
    if (kept.length) inn.set(k, kept);
  }
  return { nodes: g.nodes, out, in: inn };
}

function previewRowId(n: RefNode): string {
  if (n.kind === "row") return n.id;
  if (n.kind === "cell") {
    const cp = parseCellRefId(n.id);
    return cp?.rowId ?? n.id;
  }
  return n.id;
}

/**
 * Pratinjau SEBELUM perubahan massal: bila referensi ke `id` dilepas (target dihapus),
 * bandingkan nilai sekarang vs nilai setelahnya untuk semua node terdampak.
 * Nilai tak terselesaikan = NaN (bukan 0).
 */
export function refPreview(p: Project, id: string): { rowId: string; before: number; after: number; delta: number }[] {
  const g = buildRefGraph(p);
  const targets = new Set(idToKeys(g, [id]));
  if (!targets.size) return [];
  const affected = affectedBy(g, [...targets]);
  if (!affected.length) return [];
  const gAfter = withoutTargets(g, targets);
  const index = buildIndex(p);
  const beforeCtx = newResolver(p, g, index);
  const afterCtx = newResolver(p, gAfter, index);
  const out: { rowId: string; before: number; after: number; delta: number }[] = [];
  for (const key of affected) {
    const node = g.nodes.get(key);
    if (!node) continue;
    const before = resolveNode(beforeCtx, key, new Set());
    const after = resolveNode(afterCtx, key, new Set());
    if (!Number.isFinite(before) && !Number.isFinite(after)) continue;
    out.push({ rowId: previewRowId(node), before, after, delta: after - before });
  }
  return out;
}
