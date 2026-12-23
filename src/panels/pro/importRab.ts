"use client";
// Impor BoQ dari .xlsx/.csv: berkas dibaca lokal, lalu masuk ke layar tinjau tempel yang sudah ada (tidak langsung mengubah RAB).
import { gridToTsv, readDelimited, readXlsx, type XCell } from "@/domain/pro/xlsxRead";
import { ohpPct } from "@/domain/compute";
import { appStore, openDialog, toast } from "@/state/app";
import { openPanel } from "@/state/layout";
import { getProject } from "@/state/project";
import { analyzePaste, recheckPasteRow } from "../gridIO";

const filled = (r: readonly XCell[]) => r.filter((c) => c !== null && String(c).trim() !== "").length;
const headerAt = (rows: readonly XCell[][]) => rows.slice(0, 40).findIndex((r) => r.some((c) => /uraian|deskripsi|jenis pekerjaan|nama pekerjaan/i.test(String(c ?? ""))) && filled(r) >= 3);

function review(rows: XCell[][], included: boolean) {
  const body = rows.filter((r) => filled(r) > 0), p = getProject();
  if (!body.length || !p) return toast("Lembar ini kosong");
  const a = analyzePaste(gridToTsv(body), p), k = 1 + ohpPct(p) / 100;
  // Harga kontrak yang sudah memuat overhead & profit dikembalikan ke biaya langsung agar tidak ditambah dua kali.
  if (included && k > 1) a.rows = a.rows.map((r) => (r.price === null ? r : recheckPasteRow({ ...r, priceRaw: String(r.price / k).replace(".", ",") }, p)));
  appStore.set({ paste: a });
  openPanel("doc.rab");
}

export function importRabFile() {
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".xlsx,.csv,.tsv,.txt";
  input.onchange = async () => {
    const f = input.files?.[0], p = getProject();
    if (!f || !p) return;
    try {
      const all = /\.xlsx$/i.test(f.name) ? await readXlsx(new Uint8Array(await f.arrayBuffer())) : [{ name: f.name, rows: readDelimited(await f.text()) }];
      const sheets = all.filter((s) => s.rows.some((r) => filled(r) > 0)), pc = ohpPct(p);
      if (!sheets.length) return toast("Berkas tidak berisi data");
      if (sheets.length === 1 && !(pc > 0)) return review(sheets[0].rows, false);
      const named = sheets.findIndex((s) => /rab|boq|bq|kuantitas/i.test(s.name) && headerAt(s.rows) >= 0), guess = named >= 0 ? named : Math.max(0, sheets.findIndex((s) => headerAt(s.rows) >= 0));
      openDialog({
        title: "Impor BoQ", message: f.name, okLabel: "Tinjau",
        fields: [
          ...(sheets.length > 1 ? [{ key: "s", label: "Lembar", value: String(guess), options: sheets.map((s, i): [string, string] => [String(i), `${s.name} (${s.rows.filter((r) => filled(r) > 0).length} baris)`]) }] : []),
          ...(pc > 0 ? [{ key: "o", label: "Harga di berkas", value: "in", options: [["in", `Sudah termasuk overhead & profit (${pc}%)`], ["ex", "Belum termasuk, tambahkan otomatis"]] as [string, string][] }] : []),
        ],
        onOk: (v) => review(sheets[Number(v.s ?? 0)]?.rows ?? [], v.o === "in"),
      });
    } catch (e) { toast(e instanceof Error ? e.message : "Berkas tidak dapat dibaca"); }
  };
  input.click();
}
