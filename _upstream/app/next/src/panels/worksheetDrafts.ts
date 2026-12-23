// Draf edit sel worksheet yang belum di-commit. Disimpan di memori modul (bukan
// state komponen) agar berganti tab/panel/tabel/sheet/window tidak membuang
// ketikan. Draf hanya dipulihkan bila isi dasar sel belum berubah, sehingga
// tidak pernah menimpa perubahan lain. Murni: tanpa akses DOM/store.
export interface WorksheetDraft {
  text: string;
  caret: number;
  base: string;
}

/** Batas jumlah draf; draf tertua dibuang lebih dulu. */
export const MAX_WORKSHEET_DRAFTS = 200;

const DRAFTS = new Map<string, WorksheetDraft>();

/** Kunci unik draf: panel + pekerjaan + tabel + baris + kolom. */
export function worksheetDraftKey(panelId: string, itemId: string, tableId: string, rowId: string, colId: string): string {
  return `${panelId}|${itemId}|${tableId}|${rowId}|${colId}`;
}

/** Simpan/perbarui draf; urutan akses terbaru dipindah ke belakang (LRU). */
export function saveWorksheetDraft(key: string, draft: WorksheetDraft): void {
  DRAFTS.delete(key);
  DRAFTS.set(key, draft);
  while (DRAFTS.size > MAX_WORKSHEET_DRAFTS) {
    const first = DRAFTS.keys().next().value;
    if (first === undefined) break;
    DRAFTS.delete(first);
  }
}

export function getWorksheetDraft(key: string): WorksheetDraft | undefined {
  return DRAFTS.get(key);
}

/** Buang draf (setelah commit atau batal). True bila ada yang dibuang. */
export function dropWorksheetDraft(key: string): boolean {
  return DRAFTS.delete(key);
}

/**
 * Teks yang boleh dipulihkan untuk sel dengan isi dasar `base`:
 * hanya bila draf ada DAN basisnya sama. Selain itu null (pakai isi sel).
 */
export function restorableDraftText(key: string, base: string): string | null {
  const d = DRAFTS.get(key);
  return d && d.base === base ? d.text : null;
}

/** Jumlah draf tersimpan (dipakai indikator & uji). */
export function worksheetDraftCount(): number {
  return DRAFTS.size;
}

/** Kosongkan semua draf (uji/reset workspace). */
export function clearWorksheetDrafts(): void {
  DRAFTS.clear();
}
