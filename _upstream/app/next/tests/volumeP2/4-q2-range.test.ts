// Uji Q2 - operasi rentang worksheet: normalisasi pilihan, salin TSV, kosongkan,
// sisip baris, duplikat banyak baris, dan isi ke bawah/kanan (rumus relatif).
// Semua murni: tidak menyentuh store proyek.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { VolumeTable } from "@/domain/types";
import { VOLUME_TABLE_ID_PREFIX } from "@/domain/volumeP1";
import {
  VOL_STANDARD_COLUMN_ID,
  clearTableRange,
  duplicateTableRows,
  insertTableRows,
  newVolumeWorksheet,
  normalizeSelection,
  previewFillRange,
  selectionSize,
  tableRangeRowIds,
  tableRangeTsv,
  withCellText,
} from "@/domain/volumeP2";

const table = (): VolumeTable => {
  const base = newVolumeWorksheet({ id: "VT-Q2", name: "Q2" });
  let t: VolumeTable = { ...base, rows: [{ ...base.rows[0], id: "R1" }, { id: "R2", cells: {} }, { id: "R3", cells: {} }, { id: "R4", cells: {} }] };
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.pjg, "10");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.lbr, "3,5");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.isi, "=PJG*LBR");
  return t;
};

test("normalizeSelection: urut, terbatas, dan ukuran rentang", () => {
  assert.deepEqual(normalizeSelection({ r: 3, c: 4 }, { r: 1, c: 2 }, 5, 6), { r1: 1, r2: 3, c1: 2, c2: 4 });
  assert.deepEqual(normalizeSelection({ r: 99, c: 99 }, { r: -5, c: -2 }, 5, 6), { r1: 0, r2: 4, c1: 0, c2: 5 });
  assert.equal(normalizeSelection({ r: 0, c: 0 }, { r: 0, c: 0 }, 0, 6), null, "tabel kosong tidak punya sel");
  const s = normalizeSelection({ r: 1, c: 1 }, { r: 2, c: 3 }, 10, 10);
  assert.ok(s);
  assert.deepEqual(selectionSize(s), { rows: 2, cols: 3, cells: 6 });
});

test("tableRangeRowIds + tableRangeTsv: urutan baris dan teks mentah", () => {
  const t = table();
  assert.deepEqual(tableRangeRowIds(t, { r1: 1, r2: 3 }), ["R2", "R3", "R4"]);
  const tsv = tableRangeTsv(t, { r1: 0, r2: 1 }, [VOL_STANDARD_COLUMN_ID.pjg, VOL_STANDARD_COLUMN_ID.isi]);
  assert.equal(tsv, "10\t=PJG*LBR\n\t");
});

test("clearTableRange: hanya sel pada baris x kolom rentang yang dikosongkan", () => {
  const t = table();
  const next = clearTableRange(t, ["R1"], [VOL_STANDARD_COLUMN_ID.pjg]);
  assert.equal(next.rows[0].cells[VOL_STANDARD_COLUMN_ID.pjg], undefined);
  assert.ok(next.rows[0].cells[VOL_STANDARD_COLUMN_ID.lbr], "sel lain di baris sama tetap");
  assert.ok(next.rows[0].cells[VOL_STANDARD_COLUMN_ID.isi], "rumus lain tetap");
  // Baris lain tidak tersentuh.
  assert.deepEqual(next.rows.slice(1), t.rows.slice(1));
  // Tidak ada perubahan → baris yang sama dikembalikan (identitas stabil).
  const again = clearTableRange(next, ["R1"], [VOL_STANDARD_COLUMN_ID.pjg]);
  assert.equal(again.rows[0], next.rows[0]);
});

test("insertTableRows: menyisipkan di indeks mana pun dengan ID unik", () => {
  const t = table();
  const top = insertTableRows(t, 0, 2);
  assert.equal(top.rows.length, t.rows.length + 2);
  assert.deepEqual(top.rows.slice(2).map((r) => r.id), t.rows.map((r) => r.id), "baris lama bergeser utuh");
  assert.equal(new Set(top.rows.map((r) => r.id)).size, top.rows.length, "ID unik");
  assert.ok(top.rows[0].cells && Object.keys(top.rows[0].cells).length === 0, "baris baru kosong");
  const end = insertTableRows(t, 999);
  assert.equal(end.rows[end.rows.length - 1].id.startsWith(VOLUME_TABLE_ID_PREFIX.row), true);
});

test("duplicateTableRows: banyak baris disalin tepat setelah aslinya, dalam", () => {
  let t = table();
  t = withCellText(t, 1, VOL_STANDARD_COLUMN_ID.pjg, "7");
  const next = duplicateTableRows(t, ["R1", "R2"]);
  assert.equal(next.rows.length, t.rows.length + 2);
  assert.equal(next.rows[0].id, "R1");
  assert.equal(next.rows[2].id, "R2", "salinan R2 tetap setelah R2 asli");
  assert.deepEqual(next.rows[1].cells, t.rows[0].cells, "salinan R1 berisi sel R1");
  assert.deepEqual(next.rows[3].cells, t.rows[1].cells, "salinan R2 berisi sel R2");
  // Salinan dalam: mengubah salinan tidak mengubah aslinya.
  next.rows[1].cells[VOL_STANDARD_COLUMN_ID.pjg]!.raw = "99";
  assert.notEqual(t.rows[0].cells[VOL_STANDARD_COLUMN_ID.pjg]!.raw, "99");
});

test("previewFillRange ke bawah: rumus bergeser per baris, nilai dievaluasi", () => {
  let t = table();
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.ket, "=D1*2"); // D = PJG (slot logis ke-4)
  const colIds = t.columns.map((c) => c.id);
  const s = normalizeSelection({ r: 0, c: 2 }, { r: 2, c: 2 }, t.rows.length, colIds.length);
  assert.ok(s);
  const out = previewFillRange(t, s, colIds, "down");
  assert.equal(out.changed, 2);
  assert.deepEqual(out.errors, []);
  assert.equal(out.table.rows[1].cells[VOL_STANDARD_COLUMN_ID.ket]?.raw, "=D2*2");
  assert.equal(out.table.rows[2].cells[VOL_STANDARD_COLUMN_ID.ket]?.raw, "=D3*2");
  // Sumber tidak diubah.
  assert.equal(out.table.rows[0].cells[VOL_STANDARD_COLUMN_ID.ket]?.raw, "=D1*2");
});

test("previewFillRange ke kanan: rujukan kolom bergeser, baris tetap", () => {
  let t = table();
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.ket, "=D1+$D$1");
  const colIds = t.columns.map((c) => c.id);
  const s = normalizeSelection({ r: 0, c: 2 }, { r: 0, c: 3 }, t.rows.length, colIds.length);
  assert.ok(s);
  const out = previewFillRange(t, s, colIds, "right");
  assert.equal(out.changed, 1);
  assert.equal(out.table.rows[0].cells[VOL_STANDARD_COLUMN_ID.pjg]?.raw, "=E1+$D$1");
});

test("previewFillRange: rentang satu baris/kolom ditolak dengan pesan jelas", () => {
  const t = table();
  const colIds = t.columns.map((c) => c.id);
  const s = normalizeSelection({ r: 0, c: 0 }, { r: 0, c: 0 }, t.rows.length, colIds.length);
  assert.ok(s);
  const down = previewFillRange(t, s, colIds, "down");
  assert.equal(down.changed, 0);
  assert.match(down.errors[0]?.msg ?? "", /lebih dari satu baris|baris di atas/);
  const right = previewFillRange(t, s, colIds, "right");
  assert.equal(right.changed, 0);
  assert.match(right.errors[0]?.msg ?? "", /lebih dari satu kolom|kolom kiri/);
});
