"use client";
// Input Addendum / CCO / VO (A18) — TANPA props: membaca proyek aktif dan menulis lewat mutate sendiri.
// A23 memasang <AdendumInputs /> di panels/laporan.tsx. Data hidup di Project.addendum
// (module augmentation domain/addendum.ts; types.ts tidak disunting).
import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, parseNum } from "@/core/format";
import { uid } from "@/core/store";
import {
  ADDENDUM_KINDS, ADDENDUM_KIND_LABEL, addAddendumEntry, addendumEntriesOf, auditAddendum,
  emptyAddendumEntry, nextAddendumNumber, removeAddendumEntry, setAddendumKontrakAwal, updateAddendumEntry,
} from "@/domain/addendum";
import type { AddendumEntry, AddendumKind } from "@/domain/addendum";
import { toast } from "@/state/app";
import { mutate, useComputed, useProject } from "@/state/project";
import { NumInput, TextInput } from "./estimasi";

/** Angka opsional: kosong = null (bukan 0), commit saat blur/Enter. */
function OptNumInput({ value, onCommit, placeholder }: { value: number | null | undefined; onCommit: (v: number | null) => void; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const shown = draft ?? (value === null || value === undefined ? "" : String(value));
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(null);
      return;
    }
    if (draft === null) return;
    const txt = draft.trim();
    setDraft(null);
    if (txt === "") {
      if (value !== null && value !== undefined) onCommit(null);
      return;
    }
    const n = parseNum(txt);
    if (n === null) toast(`"${txt}" bukan angka yang dikenali`);
    else if (n !== value) onCommit(n);
  };
  return (
    <input
      className={cls("ni num", draft !== null && "dirty")}
      value={shown}
      placeholder={placeholder}
      inputMode="decimal"
      onChange={(e) => {
        cancelled.current = false;
        setDraft(e.target.value);
      }}
      onBlur={commit}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function AdendumInputs() {
  const p = useProject();
  const c = useComputed();
  if (!p || !c) return null;
  const entries = addendumEntriesOf(p);
  const audit = auditAddendum(p, c.total);
  const terms = p.commercial?.terms ?? [];
  const addendumEntries = entries.filter((e) => e.kind === "addendum");
  const masalah = audit.issues.length + audit.rows.reduce((n, r) => n + r.issues.length, 0);

  const patch = (id: string, value: Partial<AddendumEntry>, label: string) => {
    if (!mutate(label, (pp) => updateAddendumEntry(pp, id, value))) toast("Tidak ada perubahan tersimpan");
  };
  const add = (kind: AddendumKind) => {
    const entry = emptyAddendumEntry(kind, uid("ADD").toUpperCase(), nextAddendumNumber(kind, entries));
    if (!mutate(`Tambah ${ADDENDUM_KIND_LABEL[kind]}`, (pp) => addAddendumEntry(pp, entry))) toast("Dokumen tidak dapat ditambahkan");
  };
  const remove = (e: AddendumEntry) => {
    if (!mutate(`Hapus ${e.nomor || e.id}`, (pp) => removeAddendumEntry(pp, e.id))) toast("Tidak ada yang dihapus");
  };

  return (
    <div className="pan" data-adendum-inputs>
      <div className="ptool wrap">
        <b>Addendum / CCO / VO</b>
        <span className="chip">{entries.length} dokumen</span>
        {entries.length === 0 ? (
          <span className="chip">belum ada</span>
        ) : audit.valid ? (
          <span className="chip ok">Tervalidasi</span>
        ) : (
          <span className="chip err">{masalah} masalah</span>
        )}
        <span className="grow" />
        {ADDENDUM_KINDS.map((k) => (
          <button key={k} className="btn sm" onClick={() => add(k)} title={`Tambah dokumen ${ADDENDUM_KIND_LABEL[k]}`}>
            <Plus /> {ADDENDUM_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <div className="pan-body pad">
        <div className="frm wide">
          <label>Kontrak awal (dasar rantai saldo)</label>
          <OptNumInput
            value={p.addendum?.kontrakAwal ?? null}
            placeholder={`kosong = nilai RAB Rp${fmt(c.total, 0)}`}
            onCommit={(v) => {
              if (!mutate("Ubah kontrak awal addendum", (pp) => setAddendumKontrakAwal(pp, v))) toast("Kontrak awal tidak berubah");
            }}
          />
          <span className="muted">
            Nilai RAB saat ini Rp{fmt(c.total, 0)}. Addendum tidak menambah RAB otomatis — jangan masukkan lingkup yang sudah ada di RAB agar tidak dihitung dua kali.
          </span>
        </div>

        {entries.length === 0 ? (
          <div className="notice">Belum ada addendum/CCO/VO. Laporan 39 dan 40 tetap ditahan sampai dokumen dicatat; tombol di atas selalu tersedia.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>Jenis</th>
                <th>Nomor</th>
                <th>Tanggal</th>
                <th>Dasar</th>
                <th className="num">Penambahan</th>
                <th className="num">Pengurangan</th>
                <th className="num">Saldo awal</th>
                <th className="num">Saldo akhir</th>
                <th>Induk / termin</th>
                <th>Catatan</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {audit.rows.map((r) => {
                const e = r.entry;
                return (
                  <tr key={e.id}>
                    <td>{r.index}</td>
                    <td>
                      <select
                        value={e.kind}
                        onChange={(ev) => {
                          const kind = ev.target.value as AddendumKind;
                          patch(e.id, kind === "addendum" ? { kind, indukId: null } : { kind }, "Ubah jenis dokumen");
                        }}
                      >
                        {ADDENDUM_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {ADDENDUM_KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <TextInput value={e.nomor} draftKey={`addendum:${e.id}:nomor`} onCommit={(v) => patch(e.id, { nomor: v }, "Ubah nomor dokumen")} />
                    </td>
                    <td>
                      <input className="ni" type="date" value={e.tanggal} onChange={(ev) => patch(e.id, { tanggal: ev.target.value }, "Ubah tanggal dokumen")} />
                    </td>
                    <td>
                      <TextInput value={e.dasar} draftKey={`addendum:${e.id}:dasar`} onCommit={(v) => patch(e.id, { dasar: v }, "Ubah dasar dokumen")} />
                    </td>
                    <td className="num">
                      <NumInput value={e.penambahan} draftKey={`addendum:${e.id}:tambah`} onCommit={(v) => patch(e.id, { penambahan: Math.max(0, v) }, "Ubah penambahan")} />
                    </td>
                    <td className="num">
                      <NumInput value={e.pengurangan} draftKey={`addendum:${e.id}:kurang`} onCommit={(v) => patch(e.id, { pengurangan: Math.max(0, v) }, "Ubah pengurangan")} />
                    </td>
                    <td className="num">
                      <OptNumInput value={e.saldoAwal} placeholder="otomatis" onCommit={(v) => patch(e.id, { saldoAwal: v }, "Ubah saldo awal")} />
                    </td>
                    <td className="num">
                      <OptNumInput value={e.saldoAkhir} placeholder="otomatis" onCommit={(v) => patch(e.id, { saldoAkhir: v }, "Ubah saldo akhir")} />
                    </td>
                    <td>
                      {e.kind !== "addendum" && addendumEntries.length > 0 && (
                        <select value={e.indukId ?? ""} onChange={(ev) => patch(e.id, { indukId: ev.target.value || null }, "Ubah induk addendum")} title="CCO/VO yang sudah tercakup addendum tidak dijumlahkan lagi">
                          <option value="">(berdiri sendiri)</option>
                          {addendumEntries.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.nomor || a.id}
                            </option>
                          ))}
                        </select>
                      )}
                      {terms.length > 0 && (
                        <select value={e.termRef ?? ""} onChange={(ev) => patch(e.id, { termRef: ev.target.value || null }, "Ubah rujukan termin")} title="Rujukan termin lama (acuan saja, bukan nilai tambah)">
                          <option value="">(tanpa termin)</option>
                          {terms.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      <TextInput value={e.note ?? ""} draftKey={`addendum:${e.id}:note`} onCommit={(v) => patch(e.id, { note: v }, "Ubah catatan dokumen")} />
                    </td>
                    <td>
                      {r.issues.length ? (
                        <span className="chip err" title={r.issues.join("; ")}>
                          Periksa
                        </span>
                      ) : r.status === "tercakup" ? (
                        <span className="chip">Tercakup</span>
                      ) : r.status === "ganda" ? (
                        <span className="chip err">Ganda</span>
                      ) : (
                        <span className="chip ok">Valid</span>
                      )}
                    </td>
                    <td>
                      <button className="xbtn" title="Hapus dokumen" onClick={() => remove(e)}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {entries.length > 0 && (
          <div className="kv">
            <span>Total penambahan</span>
            <b>Rp {fmt(audit.totalPenambahan, 2)}</b>
            <span>Total pengurangan</span>
            <b>Rp {fmt(audit.totalPengurangan, 2)}</b>
            <span>Perubahan neto</span>
            <b>Rp {fmt(audit.totalPerubahan, 2)}</b>
            <span>Kontrak akhir tervalidasi</span>
            <b>{audit.saldoAkhir == null ? "belum tervalidasi" : `Rp ${fmt(audit.saldoAkhir, 2)}`}</b>
          </div>
        )}

        {audit.warnings.map((w) => (
          <div key={w} className="notice">
            {w}
          </div>
        ))}
        {audit.issues.map((w) => (
          <div key={w} className="notice bad">
            {w}
          </div>
        ))}
        {audit.rows.flatMap((r) =>
          r.issues.map((i) => (
            <div key={`${r.entry.id}:${i}`} className="notice bad">
              {r.entry.nomor || r.entry.id}: {i}
            </div>
          )),
        )}
      </div>
    </div>
  );
}
