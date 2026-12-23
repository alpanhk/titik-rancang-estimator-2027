"use client";
// Pengaturan format laporan volume dan dokumen Bantuan.
import { cls } from "@/core/cls";
import { usePersistScroll } from "@/core/store";
import { reportIdOf } from "@/domain/reports";
import { VOLUME_DOC_COLUMNS } from "@/domain/volumeP7";
import { resolveScheduleScope } from "@/domain/multiO7";
import { COMMANDS } from "@/registry/commands";
import { PANELS } from "@/registry/meta";
import { useComputed, useProject } from "@/state/project";
import { useUi } from "@/state/ui";
import { SimTag, type PanelProps } from "./common";
import { ScheduleScopeSelect, SCHEDULE_SCOPE_DEFAULT, SCHEDULE_SCOPE_KEY } from "./scheduleScope";

/** Pengaturan laporan estimasi: kertas, orientasi, cakupan kurva S dan format dokumen volume. */
export function LapPengaturan() {
  const p = useProject();
  const c = useComputed();
  const [type] = useUi("lap.type", "rab");
  const [scheduleScope, setScheduleScope] = useUi<string>(SCHEDULE_SCOPE_KEY, SCHEDULE_SCOPE_DEFAULT);
  const [paper, setPaper] = useUi("lap.paper", "A4");
  const [orient, setOrient] = useUi("lap.orient", "portrait");
  const [paperW, setPaperW] = useUi("lap.paperW", 210);
  const [paperH, setPaperH] = useUi("lap.paperH", 297);
  // Format dokumen 08/09 (pratinjau cetak) — TERPISAH dari susunan kolom tampilan grid volume.
  const [volMode, setVolMode] = useUi("lap.volmode", "konvensional");
  const [volScope, setVolScope] = useUi("lap.volscope", "aktif");
  const [volGrid, setVolGrid] = useUi("lap.volgrid", true);
  const [volFloor, setVolFloor] = useUi("lap.volfloor", true);
  const [volDrawing, setVolDrawing] = useUi("lap.voldrawing", true);
  const [volFormula, setVolFormula] = useUi("lap.volformula", false);
  const [volSource, setVolSource] = useUi("lap.volsource", false);
  const [volHideCols, setVolHideCols] = useUi("lap.volcolumns.hidden", "");
  if (!p || !c) return null;
  const isVolDoc = reportIdOf(type) === "08" || reportIdOf(type) === "09";
  const scopeInfo = p.multiRab ? resolveScheduleScope(p, scheduleScope) : null;
  // Format kustom Q7: pilih kolom parameter yang dicetak. Minimal satu kolom selalu tersisa.
  const hiddenCols = new Set(String(volHideCols).split(",").filter(Boolean));
  const toggleVolColumn = (c: string): void => {
    const next = new Set(hiddenCols);
    if (next.has(c)) next.delete(c);
    else if (VOLUME_DOC_COLUMNS.length - next.size > 1) next.add(c);
    setVolHideCols([...next].join(","));
  };
  return (
    <>
        {reportIdOf(type) === "29" && p.multiRab && (
          <label className="frm">Cakupan Kurva S
            <ScheduleScopeSelect p={p} value={scheduleScope} onChange={setScheduleScope} testId="lap-cakupan-kurva-s" />
            {scopeInfo && (
              <span className={cls("muted small", scopeInfo.error && "bad")} data-testid="lap-cakupan-info" role={scopeInfo.error ? "alert" : undefined}>
                {scopeInfo.error ?? `${scopeInfo.label} · angka dan daftar RAB penyusun mengikuti cakupan ini`}
              </span>
            )}
          </label>
        )}
        {isVolDoc && (
          <>
            <h2>Format perhitungan volume</h2>
            <div className="frm" data-vol-doc-settings>
              <label>Mode</label>
              <select
                className="ni"
                aria-label="Mode dokumen volume"
                value={volMode}
                onChange={(e) => {
                  const m = e.target.value;
                  setVolMode(m);
                  // Detail teknis membuka rumus + sumber; mode lain menutupnya (masih bisa diubah manual).
                  setVolFormula(m === "detail-teknis");
                  setVolSource(m === "detail-teknis");
                }}
              >
                <option value="konvensional">Konvensional (12 kolom)</option>
                <option value="detail-teknis">Detail teknis</option>
                <option value="ringkas">Ringkas</option>
              </select>
              <label>Lingkup sheet</label>
              <select className="ni" aria-label="Lingkup sheet volume" value={volScope} onChange={(e) => setVolScope(e.target.value)}>
                <option value="aktif">Sheet aktif</option>
                <option value="semua">Semua sheet</option>
              </select>
              <label>Tampilkan di KET</label>
              <label className="chk">
                <input type="checkbox" checked={volGrid} onChange={(e) => setVolGrid(e.target.checked)} /> as / grid
              </label>
              <label className="chk">
                <input type="checkbox" checked={volFloor} onChange={(e) => setVolFloor(e.target.checked)} /> lantai
              </label>
              <label className="chk">
                <input type="checkbox" checked={volDrawing} onChange={(e) => setVolDrawing(e.target.checked)} /> gambar &amp; revisi
              </label>
              <label className="chk">
                <input type="checkbox" checked={volFormula} onChange={(e) => setVolFormula(e.target.checked)} /> rumus
              </label>
              <label className="chk">
                <input type="checkbox" checked={volSource} onChange={(e) => setVolSource(e.target.checked)} /> sumber / ID
              </label>
              <label>Kolom dicetak</label>
              <div className="vol-cols" data-vol-doc-columns>
                {VOLUME_DOC_COLUMNS.map((c) => {
                  const shown = !hiddenCols.has(c);
                  return (
                    <label className="chk" key={c}>
                      <input
                        type="checkbox"
                        checked={shown}
                        disabled={shown && VOLUME_DOC_COLUMNS.length - hiddenCols.size <= 1}
                        onChange={() => toggleVolColumn(c)}
                      />{" "}
                      {c}
                    </label>
                  );
                })}
              </div>
              <p className="muted" data-vol-doc-note>
                Hanya berlaku untuk hasil cetak, tidak mengubah kolom di Lembar Volume.
              </p>
            </div>
          </>
        )}
        <div className="frm">
          <label>Kertas cetak</label>
          <select className="ni" aria-label="Kertas cetak" value={paper} onChange={(e) => setPaper(e.target.value)}>
            <option value="A4">A4</option>
            <option value="F4">F4 (Folio)</option>
            <option value="A3">A3</option>
            <option value="custom">Custom (mm)</option>
          </select>
          {String(paper).toLowerCase() === "custom" && (
            <>
              <label>Lebar (mm)</label>
              <input className="ni" aria-label="Lebar kertas (mm)" type="number" value={paperW} onChange={(e) => setPaperW(Number(e.target.value))} />
              <label>Tinggi (mm)</label>
              <input className="ni" aria-label="Tinggi kertas (mm)" type="number" value={paperH} onChange={(e) => setPaperH(Number(e.target.value))} />
            </>
          )}
          <label>Orientasi</label>
          <select className="ni" aria-label="Orientasi kertas" value={orient} onChange={(e) => setOrient(e.target.value)}>
            <option value="portrait">Potret</option>
            <option value="landscape">Lanskap</option>
          </select>
        </div>
    </>
  );
}

const MAP: [string, string][] = [
  ["Pilih baris di RAB", "Properties, Detail AHSP, Lembar Volume, Catatan, Biaya & Progres, Daftar Elemen, Model BIM (sorot), Jadwal (aktivitas), Rekap & Distribusi Biaya (bab), status bar"],
  ["Klik elemen di Model BIM", "Properti Elemen + memilih pekerjaan beton terkait di RAB (lalu seluruh panel di atas mengikuti)"],
  ["Klik aktivitas di Jadwal / baris Pengendalian", "Memilih bab / sub bab di RAB; Model menyorot seluruh elemen kelompok tersebut"],
  ["Klik masalah di Validasi, bab di Navigator / Rekap / Grafik", "RAB membuka bab induk dan menggulir ke baris tersebut"],
  ["Klik ganda AHSP di Database Master", "Menerapkan analisa ke pekerjaan aktif; harga satuan dan total langsung diperbarui"],
  ["Ubah Lembar Volume / Kalkulator", "Kolom Volume RAB, jumlah harga, rekap, kebutuhan sumber daya"],
  ["Geser Timeline 4D", "Warna status elemen pada Model BIM"],
];

export function BantuanDoc(_: PanelProps) {
  const ref = usePersistScroll("bantuan");
  return (
    <div className="pan">
      <div className="pan-body pad help" ref={ref}>
        <h2>Titik Rancang Estimator 2027: panduan singkat</h2>
        <h3>Alur proyek</h3>
        <ol>
          <li><b>Siklus Proyek</b> menampilkan sembilan tahap dari persiapan sampai serah terima akhir. Klik satu tahap untuk melihat tugasnya, lalu <b>Kerjakan</b> atau buka dokumennya.</li>
          <li><b>Paket & Kontrak</b> diisi satu kali. Nama para pihak, nomor kontrak dan nilainya dipakai pada semua dokumen.</li>
          <li><b>Konsultan Perencana</b>, <b>Konsultan Pengawas</b> dan <b>Kontraktor</b> berisi tabel kerja tiap peran. Tempel langsung dari Excel dengan <kbd>Ctrl+V</kbd>; klik nomor baris untuk membuka formulir.</li>
          <li><b>Dokumen & Laporan</b> memuat semua surat, berita acara dan laporan dalam satu tabel. Kolom kelengkapan menunjukkan mana yang siap dicetak. Klik satu baris untuk melihat, mencetak, atau mengunduhnya.</li>
          <li><b>Jadwal</b> adalah time schedule per pekerjaan dengan kurva S di atas bar. Tombol <b>Susun otomatis</b> membuat jadwal dari RAB; seret bar atau isi kolom Mulai, Durasi dan Real % untuk mengubahnya. Cetak A3 atau unduh Excel dengan grafik kurva S.</li>
          <li><b>Ubah isi</b> pada pratinjau dokumen mengubah teks langsung di kertas, untuk satu dokumen atau semua sejenisnya. Bagian dapat disembunyikan atau ditambah, dan logo kop dapat diunggah. Nilai dari data tetap ikut diperbarui.</li>
          <li><b>Foto</b> ditambahkan pada formulir baris laporan harian, inspeksi, NCR, cacat dan kegiatan K3, lalu tampil sebagai dokumentasi pada dokumennya.</li>
          <li>Status tahap dibaca dari data. Bila pekerjaan dilakukan di luar aplikasi, pilih <b>Tandai selesai</b> atau <b>Tidak perlu</b>.</li>
        </ol>
        <p className="muted">Putaran 6: RAB, database/AHSP/BBS, BIM quantity takeoff, CPM/4D, cost control 5D, laporan dan pemulihan dalam satu data proyek.</p>
        <h3>Mulai bekerja</h3>
        <ol>
          <li>
            <b>File › Proyek Baru</b> (Alt+N) → isi nama → lembar RAB kosong terbuka. Klik <b>Tambah Bab pertama</b> atau tempel baris dari Excel.
          </li>
          <li>Isi sel langsung seperti di Excel: panah untuk berpindah, <kbd>Enter</kbd>/<kbd>F2</kbd> atau langsung ketik untuk mengubah, <kbd>Tab</kbd> ke kanan, <kbd>Esc</kbd> batal. Kolom Volume menerima rumus seperti <kbd>=2*3,5</kbd>.</li>
          <li>Ketik kode pada kolom <b>Kode AHSP</b> (ada saran otomatis) atau klik ganda analisa di <b>Database Master</b>.</li>
          <li>Buka <b>Lembar Volume</b> untuk menghitung volume dari dimensi; setiap baris memperlihatkan rumus dan sketsanya.</li>
          <li>BIM sepenuhnya opsional — workspace Estimasi tidak menampilkan panel model sama sekali.</li>
        </ol>
        <h3>Mengatur ruang kerja (docking)</h3>
        <ul>
          <li><b>Seret tab</b> = memindahkan satu panel saja. <b>Seret area kosong di bilah tab</b> = memindahkan seluruh kelompok.</li>
          <li>Saat menyeret: lepaskan di tengah panel lain untuk menggabung sebagai tab, di tepinya untuk membelah (kiri/kanan/atas/bawah), pada penanda di tepi layar untuk dock ke sisi workspace, atau di luar area kerja untuk menjadikannya floating. <kbd>Esc</kbd> membatalkan.</li>
          <li>Tanpa drag: klik kanan tab atau tombol <b>⋮</b> → Dock ke sisi, Pisahkan, Gabung dengan, Float, Auto-hide, Maksimalkan.</li>
          <li>Klik ganda tab atau <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd> = maksimalkan / restore. Klik ganda pembatas = samakan ukuran.</li>
          <li>Panel yang ditutup dibuka kembali lewat <b>Tampilan › Panel</b>, ribbon, Navigator, atau <kbd>Ctrl</kbd>+<kbd>K</kbd>.</li>
          <li>Ikon gembok pada bilah konteks panel = <b>kunci konteks</b>: panel berhenti mengikuti pilihan sehingga dua pekerjaan dapat dibandingkan.</li>
          <li>Susunan tersimpan otomatis per workspace. <b>Tampilan › Simpan Sebagai</b> membuat workspace pribadi; <b>Reset</b> mengembalikan bawaan tanpa menyentuh data proyek.</li>
        </ul>
        <h3>Peta hubungan panel</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th style={{ width: "34%" }}>Tindakan</th>
              <th>Panel / dokumen yang ikut diperbarui</th>
            </tr>
          </thead>
          <tbody>
            {MAP.map(([a, b]) => (
              <tr key={a}>
                <td>{a}</td>
                <td>{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>Pintasan keyboard</h3>
        <div className="keys">
          {COMMANDS.filter((x) => x.keys).map((x) => (
            <span key={x.id}>
              <kbd>{x.keys}</kbd> {x.title}
            </span>
          ))}
          <span>
            <kbd>Alt+Q</kbd> Cari perintah (alternatif)
          </span>
          <span>
            <kbd>Spasi</kbd> Lipat / buka kelompok di RAB
          </span>
        </div>
        <h3>Dokumen dan panel ({PANELS.length})</h3>
        <table className="tbl">
          <tbody>
            {PANELS.map((x) => (
              <tr key={x.id}>
                <td style={{ width: 150 }}>
                  <b>{x.title}</b>
                </td>
                <td style={{ width: 70 }}>{x.kind === "doc" ? "Dokumen" : "Panel"}</td>
                <td style={{ width: 110 }}>{x.cat}</td>
                <td>{x.desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>Alur lengkap</h3><ol><li>Susun RAB atau tempel Excel, pilih buku harga dan AHSP, lalu rincikan volume/BBS.</li><li>Bila memakai BIM, ambil kuantitas dari rules; snapshot sebelum revisi model.</li><li>Buat jadwal dari WBS, atur kalender dan dependensi, hitung CPM, lalu simpan baseline.</li><li>Catat progres, biaya aktual dan opname; terbitkan termin dan pembayaran untuk EVM/cash flow.</li><li>Ekspor workbook atau cetak PDF dari Data &amp; Integritas dan Pratinjau Laporan.</li></ol>
        <h3>Batas workbook</h3><ul><li><b>Workbook desktop (.xlsx)</b> memuat RAB/AHSP/kebutuhan/BBS; templat jadwal/opname/termin/arus kas/serah terima di dalamnya tidak memuat data NEXT proyek — gunakan laporan PDF untuk dokumen itu.</li><li>Workbook browser (.xls SpreadsheetML) memuat jadwal, cash flow dan EVM karena dirakit dari proyek NEXT di peramban; angka final tetap dari mesin berversi.</li></ul>
        <h3>Batas versi browser</h3><ul><li>Model bawaan dan buku harga adalah data simulasi berlabel. JSON konektor Revit dapat diimpor penuh; IFC STEP dibaca web-ifc termasuk geometri (jaring + kotak pembatas) dan kuantitas Qto — berkas .rvt asli belum tersedia.</li><li>Kurva S dan histogram memakai distribusi linear di dalam aktivitas.</li><li>Penyimpanan browser bukan pengganti berkas proyek desktop dengan transaksi atomik.</li></ul><SimTag>SIMULASI</SimTag>
      </div>
    </div>
  );
}
