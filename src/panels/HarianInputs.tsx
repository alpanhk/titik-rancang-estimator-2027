"use client";
// A17 L6 · Input catatan harian bertanggal untuk Laporan 34 (harian/mingguan/bulanan).
// Tanpa props: membaca/menulis proyek aktif sendiri lewat state project (dipasang A23 di laporan.tsx).
// Rekap minggu/bulan, validasi, dan penghalang final memakai modul domain yang sama dengan builder 34.
import { useState } from "react";
import { CalendarDays, Download, Pencil, Printer, RotateCcw, Save, Trash2 } from "lucide-react";
import { uid } from "@/core/store";
import { fmt } from "@/core/format";
import { calendarOf } from "@/domain/integration";
import { reportWeekOf } from "@/domain/compute";
import {
  harianFinalBlockers,
  harianNotesOf,
  recapHarian,
  sortHarian,
  validateHarianDraft,
  validateHarianNotes,
  weekOfDate,
  type HarianNote,
} from "@/domain/harianNotes";
import { runCmd } from "@/registry/commands";
import { mutate, revisionBlockStore, useProject } from "@/state/project";
import { setUi } from "@/state/ui";
import { toast } from "@/state/app";

const todayIso = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * Panel input catatan harian: simpan/ubah/hapus entri bertanggal pada proyek (satu transaksi undo),
 * rekap minggu & bulan, validasi, penghalang final, serta jalan pintas cetak/Excel laporan 34.
 */
export function HarianInputs() {
  const p = useProject();
  const [tanggal, setTanggal] = useState(todayIso());
  const [catatan, setCatatan] = useState("");
  const [cuaca, setCuaca] = useState("");
  const [tenaga, setTenaga] = useState("");
  const [kendala, setKendala] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  if (!p) return null;

  const startDate = calendarOf(p).startDate;
  const reportWeek = reportWeekOf(p);
  const opts = { startDate, reportWeek };
  const harian = harianNotesOf(p);
  const issues = validateHarianNotes(harian, opts);
  const errors = issues.filter((i) => i.level === "error");
  const warnings = issues.filter((i) => i.level === "warning");
  const recap = recapHarian(harian, opts);
  const finalBlockers = harianFinalBlockers(harian, opts);

  const resetForm = () => {
    setEditId(null);
    setTanggal(todayIso());
    setCatatan("");
    setCuaca("");
    setTenaga("");
    setKendala("");
  };
  const startEdit = (n: HarianNote) => {
    setEditId(n.id);
    setTanggal(n.tanggal);
    setCatatan(n.catatan);
    setCuaca(n.cuaca ?? "");
    setTenaga(n.tenaga === undefined || n.tenaga === null ? "" : String(n.tenaga));
    setKendala(n.kendala ?? "");
  };
  const simpan = () => {
    const tenagaNum = tenaga.trim() === "" ? null : Number(tenaga.replace(",", "."));
    const draftIssues = validateHarianDraft({ tanggal, catatan, tenaga: tenagaNum });
    if (draftIssues.length) {
      toast(draftIssues[0]);
      return;
    }
    const note: HarianNote = {
      id: editId ?? uid("HD-"),
      tanggal,
      catatan: catatan.trim(),
      ...(cuaca.trim() ? { cuaca: cuaca.trim() } : {}),
      ...(tenagaNum === null ? {} : { tenaga: tenagaNum }),
      ...(kendala.trim() ? { kendala: kendala.trim() } : {}),
      updatedAt: Date.now(),
    };
    const ok = mutate(editId ? "Ubah catatan harian" : "Tambah catatan harian", (pp) => {
      const cur = harianNotesOf(pp);
      return { ...pp, harian: editId ? cur.map((x) => (x.id === editId ? note : x)) : [...cur, note] };
    });
    if (!ok) {
      toast(revisionBlockStore.get().reason ?? "Catatan harian tidak tersimpan — tidak ada perubahan");
      return;
    }
    toast(editId ? "Catatan harian diperbarui" : "Catatan harian tersimpan di proyek");
    resetForm();
  };
  const hapus = (n: HarianNote) => {
    const ok = mutate("Hapus catatan harian", (pp) => ({ ...pp, harian: harianNotesOf(pp).filter((x) => x.id !== n.id) }));
    if (!ok) toast(revisionBlockStore.get().reason ?? "Catatan harian tidak terhapus — tidak ada perubahan");
    else if (editId === n.id) resetForm();
  };
  const tampilLaporan = () => setUi("lap.type", "r34");

  return (
    <div className="pan harian-input-panel" data-harian-inputs>
      <style>{"@media print { .harian-input-panel { display: none !important; } }"}</style>
      <div className="ptool wrap">
        <CalendarDays />
        <b>Harian</b>
        <span className="muted">
          Laporan 34 · {harian.length} catatan · minggu laporan {reportWeek}
        </span>
        <span className="grow" />
        <button className="btn sm" onClick={tampilLaporan} title="Tampilkan laporan 34 di pratinjau">
          Buka laporan 34
        </button>
        <button className="btn sm" onClick={() => { tampilLaporan(); runCmd("lap.print"); }} title="Cetak / simpan PDF laporan 34 (termasuk bagian harian)">
          <Printer /> Cetak
        </button>
        <button className="btn sm" onClick={() => { tampilLaporan(); runCmd("lap.csv"); }} title="Ekspor laporan 34 ke .xlsx formula aktif; ditahan bila laporan masih memiliki penghalang final">
          <Download /> Excel
        </button>
      </div>

      <div className="pan-body pad">
        <div className="sub-h">{editId ? `Ubah catatan ${editId}` : "Input catatan harian bertanggal"}</div>
        <div className="frm">
          <label>Tanggal</label>
          <input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} />
          <label>Uraian kegiatan</label>
          <textarea rows={3} value={catatan} placeholder="Pekerjaan yang dilaksanakan hari itu" onChange={(e) => setCatatan(e.target.value)} />
          <label>Cuaca</label>
          <input value={cuaca} placeholder="Cerah / Berawan / Hujan …" onChange={(e) => setCuaca(e.target.value)} />
          <label>Tenaga hadir (orang)</label>
          <input type="number" min={0} step={1} value={tenaga} placeholder="kosong = tidak dicatat" onChange={(e) => setTenaga(e.target.value)} />
          <label>Kendala</label>
          <input value={kendala} placeholder="Kendala / kejadian penting (opsional)" onChange={(e) => setKendala(e.target.value)} />
        </div>
        <div className="addbar wrap">
          <button className="btn primary sm" onClick={simpan}>
            <Save /> {editId ? "Simpan perubahan" : "Tambah catatan"}
          </button>
          {editId && (
            <button className="btn sm" onClick={resetForm}>
              <RotateCcw /> Batal ubah
            </button>
          )}
          <span className="muted">Tersimpan di proyek aktif (ikut urungkan/ulangi). Minggu dihitung 7 hari dari kalender jadwal mulai {startDate}.</span>
        </div>
      </div>

      <div className="pan-body">
        <div className="sub-h">Catatan tersimpan ({harian.length})</div>
        {harian.length ? (
          <table className="tbl hover">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th className="num">Minggu</th>
                <th>Uraian</th>
                <th>Cuaca</th>
                <th className="num">Tenaga (orang)</th>
                <th>Kendala</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sortHarian(harian, true).map((n) => {
                const w = weekOfDate(startDate, n.tanggal);
                const tenagaOk = typeof n.tenaga === "number" && isFinite(n.tenaga) && n.tenaga >= 0;
                return (
                  <tr key={n.id}>
                    <td>{n.tanggal}</td>
                    <td className="num">{w === null ? "—" : w}</td>
                    <td>{n.catatan || "(uraian kosong)"}</td>
                    <td>{n.cuaca ?? ""}</td>
                    <td className="num">{tenagaOk ? fmt(n.tenaga as number, 0) : "—"}</td>
                    <td>{n.kendala ?? ""}</td>
                    <td>
                      <button className="xbtn" title="Ubah entri" onClick={() => startEdit(n)}>
                        <Pencil />
                      </button>
                      <button className="xbtn" title="Hapus entri (dapat diurungkan)" onClick={() => hapus(n)}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="notice">
            Belum ada catatan harian tersimpan. Bagian Harian laporan 34 ditahan sampai minimal satu catatan bertanggal diisi.
          </div>
        )}
      </div>

      <div className="pan-body pad">
        <div className="sub-h">Rekap mingguan (minggu 0 s.d. {reportWeek})</div>
        <table className="tbl">
          <thead>
            <tr>
              <th>Minggu</th>
              <th>Tanggal</th>
              <th className="num">Entri</th>
              <th className="num">Tenaga tercatat</th>
              <th className="num">Tanpa tenaga</th>
            </tr>
          </thead>
          <tbody>
            {recap.weeks.map((w) => (
              <tr key={w.week}>
                <td>{w.week}</td>
                <td>{w.start && w.end ? `${w.start} – ${w.end}` : "—"}</td>
                <td className="num">{w.entries.length}</td>
                <td className="num">{w.tenaga}</td>
                <td className="num">{w.tenagaMissing}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="sub-h">Rekap bulanan (minggu 0–3 = Bulan 1, 4–7 = Bulan 2, dst.)</div>
        <table className="tbl">
          <thead>
            <tr>
              <th>Bulan</th>
              <th>Rentang minggu</th>
              <th className="num">Entri</th>
              <th className="num">Tenaga tercatat</th>
              <th className="num">Tanpa tenaga</th>
            </tr>
          </thead>
          <tbody>
            {recap.months.map((m) => (
              <tr key={m.month}>
                <td>Bulan {m.month}</td>
                <td>
                  {m.firstWeek}–{m.lastWeek}
                </td>
                <td className="num">{m.entries.length}</td>
                <td className="num">{m.tenaga}</td>
                <td className="num">{m.tenagaMissing}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {recap.outside.length > 0 && (
          <div className="notice">
            {recap.outside.length} catatan bertanggal setelah minggu laporan ({recap.outside.map((n) => n.tanggal).join(", ")}) tetap tersimpan tetapi tidak masuk rekap minggu/bulan laporan.
          </div>
        )}
        {recap.invalid.length > 0 && (
          <div className="notice bad">
            {recap.invalid.length} catatan bertanggal tidak sah / sebelum mulai proyek ({recap.invalid.map((n) => n.tanggal).join(", ")}) tidak dapat dipetakan ke minggu.
          </div>
        )}
        <p className="muted">
          Tenaga tercatat = jumlah medan tenaga yang sah; entri tanpa tenaga dibiarkan kosong (tidak diasumsikan 0 orang). Catatan harian tidak mengubah opname, progres, atau biaya aktual.
        </p>
      </div>

      <div className="pan-body pad">
        <div className="sub-h">Validasi dan penghalang final</div>
        {errors.length === 0 && warnings.length === 0 ? (
          <div className="notice">Tidak ada galat catatan harian.</div>
        ) : (
          <>
            {errors.map((i, k) => (
              <div key={`e${k}`} className="notice bad">
                Galat · {i.tanggal ?? "—"} · {i.message}
              </div>
            ))}
            {warnings.map((i, k) => (
              <div key={`w${k}`} className="notice">
                Peringatan · {i.tanggal ?? "—"} · {i.message}
              </div>
            ))}
          </>
        )}
        {finalBlockers.length ? (
          <div className="notice bad" data-harian-blocked role="alert">
            Final laporan 34 ditahan: {finalBlockers.join(" ")}
          </div>
        ) : (
          <div className="notice" data-harian-ok>
            Catatan harian tidak menahan final. Penghalang laporan lain (mis. jadwal aktivitas kosong atau galat data proyek) tetap dapat menahan cetak/ekspor.
          </div>
        )}
      </div>
    </div>
  );
}
