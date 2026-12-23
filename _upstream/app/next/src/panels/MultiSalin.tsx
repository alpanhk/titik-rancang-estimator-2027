"use client";
// O5 MultiSalin: panel salin item/bab antar RAB, duplikasi sheet & gedung, template terhubung,
// penyesuaian dengan override, pratinjau propagasi dan sinkronisasi.
// Kontrak integrasi A2: satu props {p:Project}; state & transaksi diurus sendiri.
// Proyek Multi-RAB memakai mutateMulti (satu undo + validasi tiap sheet + kunci) lewat
// multiO12integrasi; proyek tunggal tetap memakai mutate seperti 02.
import { useMemo, useState } from "react";
import { Building2, Check, Copy, Files, Lock, RefreshCw, Search, TriangleAlert, X } from "lucide-react";
import type { Project } from "@/domain/types";
import {
  activeSheetId5,
  areaOf5,
  duplikatGedung5,
  duplikatSheet5,
  listSheets5,
  lockedOf5,
  multiOf5,
  pratinjauPropagasi5,
  ringkasSheet5,
  salinItem5,
  sheetOf5,
  sinkronTemplate5,
  ubahOverride5,
  validate5,
  type Hasil5,
  type Mode5,
} from "@/domain/multiO5";
import { getProject } from "@/state/project";
import { toast } from "@/state/app";
import { jalankanTransaksi } from "./multiO12integrasi";

const LABEL_MODE: Record<Mode5, string> = {
  bebas: "Bebas — salinan mandiri ber-ID baru",
  terhubung: "Terhubung template — ikut perubahan",
  penyesuaian: "Penyesuaian — override dilindungi",
};

interface Pending {
  judul: string;
  rincian: string;
  label: string;
  aksi: () => void;
}

interface Pesan {
  teks: string;
  baik: boolean;
}

export function MultiSalin({ p }: { p: Project }) {
  const sheets = listSheets5(p);
  const multi = multiOf5(p);
  const aktif = activeSheetId5(p) ?? p.id;
  const ringkas = ringkasSheet5(p);
  const masalah = validate5(p);

  const [dari, setDari] = useState<string>(aktif);
  const [ke, setKe] = useState<string>(sheets.find((s) => s.node.id !== aktif)?.node.id ?? aktif);
  const [cari, setCari] = useState("");
  const [pilih, setPilih] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<Mode5>("bebas");
  const [sisip, setSisip] = useState("");
  const [dupSheet, setDupSheet] = useState<string>(aktif);
  const [dupNama, setDupNama] = useState("");
  const [dupMode, setDupMode] = useState<Mode5>("bebas");
  const [dupGedung, setDupGedung] = useState<string>(multi?.nodes.find((n) => n.kind === "gedung")?.id ?? "");
  const [dupArea, setDupArea] = useState("");
  const [template, setTemplate] = useState<string>("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [pesan, setPesan] = useState<Pesan | null>(null);

  const sumber = sheetOf5(p, dari);
  const tujuan = sheetOf5(p, ke);
  const targetTerkunci = lockedOf5(p, ke);
  const daftar = useMemo(() => {
    if (!sumber) return [];
    const q = cari.trim().toLowerCase();
    if (!q) return sumber.items;
    return sumber.items.filter(
      (it) => it.name.toLowerCase().includes(q) || (it.code ?? "").toLowerCase().includes(q) || (it.ahsp ?? "").toLowerCase().includes(q),
    );
  }, [sumber, cari]);
  const idDipilih = sumber ? sumber.items.filter((it) => pilih[it.id]).map((it) => it.id) : [];
  const pratinjau = multi && template ? pratinjauPropagasi5(p, template) : null;

  const sumberNama = (id: string) => sheets.find((s) => s.node.id === id)?.node.name ?? id;

  function jalankan(label: string, fn: (cur: Project) => Hasil5): void {
    const aktifSekarang = getProject();
    if (!aktifSekarang || aktifSekarang.id !== p.id) {
      setPesan({ teks: "Hanya RAB aktif yang dapat diubah dari panel ini.", baik: false });
      return;
    }
    const out: { h?: Hasil5 } = {};
    const tx = (cur: Project): Project => {
      const h = fn(cur);
      out.h = h;
      return h.ok ? h.project : cur;
    };
    // Multi: mutateMulti (satu undo, validasi sheet, kunci). Tunggal: mutate biasa.
    const diterapkan = jalankanTransaksi(aktifSekarang, label, tx);
    const h = out.h;
    if (!h) {
      setPesan({ teks: "Tidak ada perubahan.", baik: false });
      return;
    }
    if (!h.ok) {
      setPesan({ teks: `Dibatalkan: ${h.alasan}`, baik: false });
      toast(`Dibatalkan: ${h.alasan}`);
      return;
    }
    if (!diterapkan) {
      setPesan({ teks: "Perubahan tidak diterapkan (ditolak penjaga revisi atau tidak ada perubahan).", baik: false });
      toast("Perubahan tidak diterapkan");
      return;
    }
    const warn = h.peringatan.length ? ` · ${h.peringatan.length} peringatan` : "";
    setPesan({ teks: `${h.pesan}${warn} — Ctrl+Z untuk mengurungkan`, baik: true });
    toast(h.pesan);
  }

  const toggle = (id: string) => setPilih((s) => ({ ...s, [id]: !s[id] }));

  const mintaSalin = () => {
    if (!sumber || !tujuan || !idDipilih.length) return;
    setPending({
      judul: "Konfirmasi salin item",
      rincian: `${idDipilih.length} baris dari "${sumberNama(dari)}" ke "${sumberNama(ke)}" (${LABEL_MODE[mode]}). Relasi jadwal/progres/BBS/komersial ikut dipetakan; satu transaksi undo.`,
      label: "Salin sekarang",
      aksi: () =>
        jalankan(`Salin ${idDipilih.length} baris ke ${sumberNama(ke)}`, (cur) =>
          salinItem5(cur, { dari, ke, itemIds: idDipilih, mode, insertAfterId: sisip || null }),
        ),
    });
  };

  const mintaDuplikatSheet = () => {
    const src = sheets.find((s) => s.node.id === dupSheet);
    if (!src) return;
    setPending({
      judul: "Konfirmasi duplikat sheet",
      rincian: `Sheet "${src.node.name}" disalin sebagai "${dupNama.trim() || `${src.node.name} (salinan)`}" (${LABEL_MODE[dupMode]}). Salinan nonaktif; proyek asal utuh.`,
      label: "Duplikat sheet",
      aksi: () => jalankan(`Duplikat sheet ${src.node.name}`, (cur) => duplikatSheet5(cur, dupSheet, { mode: dupMode, name: dupNama.trim() || undefined })),
    });
  };

  const mintaDuplikatGedung = () => {
    const g = multi?.nodes.find((n) => n.id === dupGedung);
    if (!g) return;
    setPending({
      judul: "Konfirmasi duplikat gedung",
      rincian: `Gedung "${g.name}" beserta seluruh RAB di dalamnya disalin${dupArea.trim() ? ` ke wilayah ${dupArea.trim()}` : ""}. Node & ID baru, relasi template internal dipetakan.`,
      label: "Duplikat gedung",
      aksi: () => jalankan(`Duplikat gedung ${g.name}`, (cur) => duplikatGedung5(cur, dupGedung, { area: dupArea.trim() || undefined })),
    });
  };

  const mintaSinkron = () => {
    if (!pratinjau?.ok) return;
    const siap = pratinjau.baris.filter((b) => b.status === "siap");
    if (!siap.length) return;
    setPending({
      judul: "Konfirmasi sinkron template",
      rincian: `${siap.length} RAB tertaut: ${pratinjau.total.diperbarui} diperbarui, ${pratinjau.total.ditambah} ditambah, ${pratinjau.total.dilewatiOverride} override dilindungi. Satu transaksi undo.`,
      label: "Sinkronkan",
      aksi: () => jalankan("Sinkron template", (cur) => sinkronTemplate5(cur, template)),
    });
  };

  const lepasOverride = (nodeId: string, itemId: string) => {
    jalankan(`Lepas override ${itemId}`, (cur) => ubahOverride5(cur, nodeId, [itemId], "lepas"));
  };

  const opsiSheet = sheets.map((s) => (
    <option key={s.node.id} value={s.node.id}>
      {s.node.name}
      {s.active ? " (aktif)" : ""}
      {areaOf5(p, s.node.id) ? ` · ${areaOf5(p, s.node.id)}` : ""}
    </option>
  ));

  return (
    <div className="pan multi-salin" data-testid="multi-salin">
      <div className="ptool wrap">
        <Copy size={14} />
        <b>Salin &amp; Duplikat</b>
        <span className="sep" />
        <span className="muted small">
          {ringkas.total} RAB · {ringkas.area.join(", ") || "tanpa wilayah"} · {ringkas.terkunci} terkunci
        </span>
        <span className="grow" />
        <span className="muted small" data-testid="multi-salin-status-multi">
          {multi ? "Multi-RAB aktif" : "Proyek tunggal"}
        </span>
      </div>
      <div className="pan-body pad">
        {!multi && (
          <div className="notice" data-testid="multi-salin-tanpa-multi">
            Multi-RAB belum aktif. Salin di dalam RAB ini tetap bisa; duplikat sheet/gedung dan sinkron template memerlukan Multi-RAB
            yang diaktifkan dari ruang kerja.
          </div>
        )}
        {masalah.length > 0 && (
          <div className="notice bad" data-testid="multi-salin-validasi">
            <b>
              <TriangleAlert size={13} /> {masalah.length} masalah struktur
            </b>
            <div className="small">{masalah.slice(0, 4).join(" · ")}{masalah.length > 4 ? " · …" : ""}</div>
          </div>
        )}
        {pending && (
          <div className="notice" data-testid="multi-salin-konfirmasi">
            <b>{pending.judul}</b>
            <div className="small">{pending.rincian}</div>
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <button
                type="button"
                className="btn sm primary"
                data-testid="multi-salin-konfirmasi-ya"
                onClick={() => {
                  const aksi = pending.aksi;
                  setPending(null);
                  aksi();
                }}
              >
                <Check size={13} /> {pending.label}
              </button>
              <button type="button" className="btn sm" data-testid="multi-salin-konfirmasi-batal" onClick={() => setPending(null)}>
                <X size={13} /> Batal
              </button>
            </div>
          </div>
        )}
        {pesan && (
          <div className={pesan.baik ? "notice" : "notice bad"} data-testid="multi-salin-pesan" role="status">
            {pesan.teks}
          </div>
        )}

        {/* ---------- Salin item/bab ---------- */}
        <div className="sub-h">1 · Salin item / bab antar RAB</div>
        <div className="frm">
          <label htmlFor="multi-salin-dari">Dari RAB</label>
          <select id="multi-salin-dari" data-testid="multi-salin-dari" value={dari} onChange={(e) => { setDari(e.target.value); setPilih({}); }}>
            {opsiSheet}
          </select>
          <label htmlFor="multi-salin-ke">Ke RAB</label>
          <select id="multi-salin-ke" data-testid="multi-salin-ke" value={ke} onChange={(e) => setKe(e.target.value)}>
            {opsiSheet}
          </select>
          <label htmlFor="multi-salin-mode">Mode</label>
          <select id="multi-salin-mode" data-testid="multi-salin-mode" value={mode} onChange={(e) => setMode(e.target.value as Mode5)}>
            {(Object.keys(LABEL_MODE) as Mode5[]).map((m) => (
              <option key={m} value={m}>
                {LABEL_MODE[m]}
              </option>
            ))}
          </select>
          <label htmlFor="multi-salin-sisip">Sisipkan setelah</label>
          <select id="multi-salin-sisip" data-testid="multi-salin-sisip" value={sisip} onChange={(e) => setSisip(e.target.value)}>
            <option value="">Akhir RAB tujuan</option>
            {(tujuan?.items ?? []).map((it) => (
              <option key={it.id} value={it.id}>
                {"  ".repeat(it.level)}
                {it.name || it.id}
              </option>
            ))}
          </select>
        </div>
        {targetTerkunci && (
          <div className="notice bad" data-testid="multi-salin-terkunci">
            <Lock size={13} /> RAB tujuan terkunci — salin ditolak sampai kunci dibuka.
          </div>
        )}
        <div className="addbar wrap">
          <label className="chk">
            <Search size={13} />
            <input
              data-testid="multi-salin-cari"
              placeholder="Cari uraian, kode, AHSP…"
              value={cari}
              onChange={(e) => setCari(e.target.value)}
              style={{ minWidth: 180 }}
            />
          </label>
          <button type="button" className="btn sm" data-testid="multi-salin-pilih-semua" onClick={() => setPilih((s) => ({ ...s, ...Object.fromEntries(daftar.map((i) => [i.id, true])) }))}>
            Pilih semua
          </button>
          <button type="button" className="btn sm" data-testid="multi-salin-kosongkan" onClick={() => setPilih({})}>
            Kosongkan
          </button>
          <span className="muted small" data-testid="multi-salin-jumlah-pilih">
            {idDipilih.length} dipilih
          </span>
        </div>
        <div
          data-testid="multi-salin-daftar"
          style={{ maxHeight: 220, overflow: "auto", border: "1px solid var(--line2)", background: "#fff" }}
        >
          {daftar.length === 0 && <div className="muted small" style={{ padding: 6 }}>Tidak ada baris.</div>}
          {daftar.map((it) => (
            <label
              key={it.id}
              className="chk"
              data-testid={`multi-salin-item-${it.id}`}
              style={{ display: "flex", width: "100%", padding: "1px 6px", paddingLeft: 6 + it.level * 14, height: 22 }}
            >
              <input type="checkbox" checked={!!pilih[it.id]} onChange={() => toggle(it.id)} />
              {it.type === "group" ? <b>{it.name || "(kelompok)"}</b> : <span>{it.name || "(tanpa uraian)"}</span>}
              {it.code && <span className="muted small">{it.code}</span>}
              {it.unit && <span className="muted small">{it.unit}</span>}
            </label>
          ))}
        </div>
        <div className="addbar wrap">
          <button type="button" className="btn sm primary" data-testid="multi-salin-terapkan" disabled={!sumber || !tujuan || !idDipilih.length || targetTerkunci} onClick={mintaSalin}>
            <Copy size={13} /> Salin {idDipilih.length || ""}…
          </button>
          <span className="muted small">Mode template mempertahankan ID item agar sinkron &amp; override dapat mencocokkan.</span>
        </div>

        {/* ---------- Duplikat sheet ---------- */}
        <div className="sub-h">2 · Duplikat sheet RAB</div>
        <div className="frm">
          <label htmlFor="multi-salin-dup-sheet">Sheet sumber</label>
          <select id="multi-salin-dup-sheet" data-testid="multi-salin-dup-sheet" value={dupSheet} onChange={(e) => setDupSheet(e.target.value)}>
            {opsiSheet}
          </select>
          <label htmlFor="multi-salin-dup-nama">Nama salinan</label>
          <input id="multi-salin-dup-nama" data-testid="multi-salin-dup-nama" placeholder="(otomatis: nama (salinan))" value={dupNama} onChange={(e) => setDupNama(e.target.value)} />
          <label htmlFor="multi-salin-dup-mode">Mode</label>
          <select id="multi-salin-dup-mode" data-testid="multi-salin-dup-mode" value={dupMode} onChange={(e) => setDupMode(e.target.value as Mode5)}>
            {(Object.keys(LABEL_MODE) as Mode5[]).map((m) => (
              <option key={m} value={m}>
                {LABEL_MODE[m]}
              </option>
            ))}
          </select>
        </div>
        <div className="addbar wrap">
          <button type="button" className="btn sm" data-testid="multi-salin-dup-sheet-terapkan" disabled={!multi || !sheets.some((s) => s.node.id === dupSheet)} onClick={mintaDuplikatSheet}>
            <Files size={13} /> Duplikat sheet…
          </button>
          {!multi && <span className="muted small">Perlu Multi-RAB aktif.</span>}
        </div>

        {/* ---------- Duplikat gedung ---------- */}
        <div className="sub-h">3 · Duplikat seluruh gedung</div>
        <div className="frm">
          <label htmlFor="multi-salin-dup-gedung">Gedung</label>
          <select id="multi-salin-dup-gedung" data-testid="multi-salin-dup-gedung" value={dupGedung} onChange={(e) => setDupGedung(e.target.value)}>
            {(multi?.nodes ?? [])
              .filter((n) => n.kind === "gedung")
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                  {areaOf5(p, n.id) ? ` · ${areaOf5(p, n.id)}` : ""}
                </option>
              ))}
          </select>
          <label htmlFor="multi-salin-dup-area">Wilayah salinan</label>
          <input
            id="multi-salin-dup-area"
            data-testid="multi-salin-dup-area"
            placeholder="kosong = warisi wilayah induk; isi 4 digit untuk pindah wilayah"
            maxLength={4}
            inputMode="numeric"
            value={dupArea}
            onChange={(e) => setDupArea(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </div>
        <div className="addbar wrap">
          <button type="button" className="btn sm" data-testid="multi-salin-dup-gedung-terapkan" disabled={!multi || !dupGedung} onClick={mintaDuplikatGedung}>
            <Building2 size={13} /> Duplikat gedung…
          </button>
          {!multi && <span className="muted small">Perlu Multi-RAB aktif.</span>}
        </div>

        {/* ---------- Sinkron template ---------- */}
        <div className="sub-h">4 · Pratinjau &amp; sinkron template</div>
        <div className="frm">
          <label htmlFor="multi-salin-template">Template</label>
          <select id="multi-salin-template" data-testid="multi-salin-template" value={template} onChange={(e) => setTemplate(e.target.value)}>
            <option value="">(pilih RAB template)</option>
            {opsiSheet}
          </select>
        </div>
        {pratinjau && !pratinjau.ok && <div className="notice bad" data-testid="multi-salin-pratinjau-galat">{pratinjau.alasan}</div>}
        {pratinjau?.ok && (
          <div data-testid="multi-salin-pratinjau">
            <div className="muted small" style={{ marginBottom: 4 }}>
              Template: <b>{pratinjau.templateNama}</b> · {pratinjau.baris.length} RAB tertaut · {pratinjau.total.diperbarui} diperbarui ·{" "}
              {pratinjau.total.ditambah} ditambah · {pratinjau.total.dilewatiOverride} override dilindungi · {pratinjau.total.usang} lokal/usang
            </div>
            <table className="tbl hover">
              <thead>
                <tr>
                  <th>RAB tertaut</th>
                  <th>Wilayah</th>
                  <th>Status</th>
                  <th className="num">Ubah</th>
                  <th className="num">Tambah</th>
                  <th className="num">Override</th>
                  <th className="num">Lokal</th>
                </tr>
              </thead>
              <tbody>
                {pratinjau.baris.map((b) => (
                  <tr key={b.targetId} data-testid={`multi-salin-pratinjau-${b.targetId}`}>
                    <td>{b.targetName}</td>
                    <td>{b.area || "—"}</td>
                    <td>{b.status === "siap" ? "siap" : b.status === "terkunci" ? "terkunci" : b.status === "siklus" ? "siklus" : "tanpa sheet"}</td>
                    <td className="num">{b.diperbarui}</td>
                    <td className="num">{b.ditambah}</td>
                    <td className="num">{b.dilewatiOverride}</td>
                    <td className="num">{b.usang}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {multi &&
              pratinjau.baris.map((b) => {
                const ov = multi.nodes.find((n) => n.id === b.targetId)?.overrides ?? [];
                if (!ov.length) return null;
                return (
                  <div key={b.targetId} className="muted small" style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center", padding: "2px 0" }}>
                    <span>Override {b.targetName}:</span>
                    {ov.map((id) => (
                      <button key={id} type="button" className="btn sm" data-testid={`multi-salin-lepas-override-${id}`} title="Lepas override agar item ikut template lagi" onClick={() => lepasOverride(b.targetId, id)}>
                        {id} <X size={11} />
                      </button>
                    ))}
                  </div>
                );
              })}
          </div>
        )}
        <div className="addbar wrap">
          <button
            type="button"
            className="btn sm primary"
            data-testid="multi-salin-sinkron-terapkan"
            disabled={!pratinjau?.ok || !pratinjau.baris.some((b) => b.status === "siap")}
            onClick={mintaSinkron}
          >
            <RefreshCw size={13} /> Sinkronkan…
          </button>
          <span className="muted small">Override tidak pernah ditimpa. Item lokal di luar template dipertahankan.</span>
        </div>
      </div>
    </div>
  );
}
