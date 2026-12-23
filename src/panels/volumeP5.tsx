"use client";
// P5 (A5) — PANEL KATALOG PARAMETER & TEMPLAT FLEKSIBEL.
// Kontrak: P/agen/1/api.md §7.4/§8. Komponen dipakai ulang oleh panel volume A2
// (ParameterPicker untuk tombol + Kolom) dan panel template (TemplatePicker).
// Tidak mengedit berkas UI A2: semua kontrol di sini milik modul P5.
import { useState } from "react";
import { Check, Plus, Search, Trash2, X } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, parseNum } from "@/core/format";
import { activeVolumeTable, VOLUME_COLUMN_TYPES } from "@/domain/volumeP1";
import {
  VOLUME_PARAM_SCOPES,
  addParametersToTable,
  allTemplates,
  applyTemplateWithResult,
  collectProjectParameters,
  deleteTemplate,
  findTemplate,
  newVolumeParamId,
  normalizeVolumeParameter,
  parameterNameConflict,
  previewOk,
  previewTemplate,
  saveTemplate,
  searchParameters,
  templateUsage,
  type ParameterPickerProps,
  type TemplatePickerProps,
  type VolumeParameter,
  type VolumeParamType,
} from "@/domain/volumeP5";
import { useProject } from "@/state/project";
import { useCtxRow, ContextBar, Empty, type PanelProps } from "./common";

// ---------- util tampilan ----------

const decOf = (v: number): number => {
  const s = String(v);
  const d = s.includes(".") ? s.split(".")[1].length : 0;
  return Math.min(6, Math.max(2, d));
};
/** Angka tampilan Indonesia: minimal 2 desimal, tanpa kehilangan presisi signifikan. */
export const showNum = (v: number): string => fmt(v, decOf(v));

const TYPE_LABEL: Record<string, string> = {
  number: "Angka",
  text: "Teks",
  choice: "Pilihan",
  percent: "Persen",
  unit: "Satuan",
  formula: "Rumus",
  reference: "Referensi",
  bim: "BIM",
};
const SCOPE_LABEL: Record<string, string> = {
  project: "Proyek",
  gedung: "Gedung",
  lantai: "Lantai",
  rab: "RAB",
  item: "Pekerjaan",
};

const chip = (text: string, kind?: string) => (
  <span className={cls("chip", kind)} title={text}>
    {text}
  </span>
);

// ---------- form parameter baru ----------

function ParameterCreateForm({
  catalog,
  onCancel,
  onCreated,
}: {
  catalog: readonly VolumeParameter[];
  onCancel: () => void;
  onCreated: (p: VolumeParameter) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<VolumeParamType>("number");
  const [unit, setUnit] = useState("");
  const [dec, setDec] = useState("2");
  const [scope, setScope] = useState<(typeof VOLUME_PARAM_SCOPES)[number]>("item");
  const [scopeId, setScopeId] = useState("");
  const [source, setSource] = useState("");
  const [revision, setRevision] = useState("");
  const [options, setOptions] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const submit = () => {
    const taken = new Set(catalog.map((p) => p.paramId));
    const paramId = newVolumeParamId(taken);
    const raw: Record<string, unknown> = { paramId, name, type, scope };
    if (unit.trim()) raw.unit = unit;
    if (dec.trim() !== "") raw.dec = Number(dec);
    if (scopeId.trim()) raw.scopeId = scopeId;
    if (source.trim()) raw.source = source;
    if (revision.trim()) raw.revision = revision;
    if (type === "choice") raw.options = options.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
    const norm = normalizeVolumeParameter(raw);
    if (typeof norm === "string") {
      setErr(norm);
      return;
    }
    const conflict = parameterNameConflict(catalog, norm);
    if (conflict) {
      setErr(`Nama/alias bentrok dengan parameter "${conflict.name}" (${conflict.paramId})`);
      return;
    }
    onCreated(norm);
  };

  return (
    <div className="p5-form" data-testid="param-create-form" style={{ padding: 8, borderTop: "1px solid var(--line2)", background: "#fbfcfd" }}>
      <div className="muted" style={{ marginBottom: 6 }}>
        Buat parameter baru (opsi sekunder) — cari parameter yang sudah ada lebih dulu.
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 6 }}>
        <label>
          <span className="muted">Nama</span>
          <input className="ni" data-testid="param-create-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Tebal dinding" />
        </label>
        <label>
          <span className="muted">Tipe</span>
          <select className="ni" data-testid="param-create-type" value={type} onChange={(e) => setType(e.target.value as VolumeParamType)}>
            {VOLUME_COLUMN_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t] ?? t}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="muted">Satuan</span>
          <input className="ni" data-testid="param-create-unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder={type === "unit" ? "wajib, mis. m²" : "opsional, mis. m"} />
        </label>
        <label>
          <span className="muted">Presisi</span>
          <input className="ni" data-testid="param-create-dec" value={dec} onChange={(e) => setDec(e.target.value.replace(/[^0-9]/g, ""))} placeholder="0–6" />
        </label>
        <label>
          <span className="muted">Lingkup</span>
          <select className="ni" data-testid="param-create-scope" value={scope} onChange={(e) => setScope(e.target.value as (typeof VOLUME_PARAM_SCOPES)[number])}>
            {VOLUME_PARAM_SCOPES.map((s) => (
              <option key={s} value={s}>
                {SCOPE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="muted">ID lingkup</span>
          <input className="ni" data-testid="param-create-scope-id" value={scopeId} onChange={(e) => setScopeId(e.target.value)} placeholder="opsional: id pekerjaan/RAB/gedung" />
        </label>
        <label>
          <span className="muted">Sumber gambar</span>
          <input className="ni" data-testid="param-create-source" value={source} onChange={(e) => setSource(e.target.value)} placeholder="mis. A-05" />
        </label>
        <label>
          <span className="muted">Revisi</span>
          <input className="ni" data-testid="param-create-revision" value={revision} onChange={(e) => setRevision(e.target.value)} placeholder="mis. 2" />
        </label>
        {type === "choice" && (
          <label>
            <span className="muted">Pilihan (pisah ; atau ,)</span>
            <input className="ni" data-testid="param-create-options" value={options} onChange={(e) => setOptions(e.target.value)} placeholder="dinding; kolom; balok" />
          </label>
        )}
      </div>
      {err && (
        <div className="chip err" data-testid="param-create-error" style={{ marginTop: 6 }}>
          {err}
        </div>
      )}
      <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
        <button className="btn primary sm" data-testid="param-create-submit" onClick={submit}>
          <Check /> Buat parameter
        </button>
        <button className="btn sm" data-testid="param-create-cancel" onClick={onCancel}>
          <X /> Batal
        </button>
      </div>
    </div>
  );
}

// ---------- pemilih parameter (dipakai A2 untuk + Kolom) ----------

/**
 * Pemilih parameter bersama. Mencari parameter yang SUDAH ADA lebih dulu,
 * menandai yang sudah tampil dan mencegah duplikat; opsi sekunder membuat
 * parameter baru. Props: `P5-API-PARAM`.
 */
export function ParameterPicker({ itemId, tableId, existingColumnIds, onPick, onCreate }: ParameterPickerProps) {
  const p = useProject();
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [sessionParams, setSessionParams] = useState<VolumeParameter[]>([]);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const item = p?.items.find((x) => x.id === itemId);
  const table = item ? (tableId ? (item.volTables ?? []).find((t) => t.id === tableId) : activeVolumeTable(item)) : undefined;
  const catalog = p ? collectProjectParameters(p, sessionParams) : [];
  const filtered = searchParameters(catalog, q).filter((x) => !typeFilter || x.type === typeFilter);
  const shown = new Set((table?.columns ?? []).map((c) => c.paramId).filter((x): x is string => !!x));
  const taken = new Set([...(existingColumnIds ?? []), ...(table?.columns ?? []).map((c) => c.id)]);

  const toggle = (id: string) =>
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const add = () => {
    if (!table) {
      setNotice("Tabel tujuan tidak ditemukan.");
      return;
    }
    const params = catalog.filter((x) => selected.includes(x.paramId));
    const ids = addParametersToTable(itemId, table.id, params, taken);
    if (!ids.length) {
      setNotice("Tidak ada parameter ditambahkan (sudah tampil, bentuk tidak sah, batas kolom, atau sheet terkunci).");
      return;
    }
    onPick?.(params.slice(0, ids.length));
    setSelected([]);
    setNotice(`${ids.length} kolom parameter ditambahkan ke tabel.`);
  };

  return (
    <div className="p5-picker" data-testid="param-picker" style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="ptool">
        <label className="srch">
          <Search />
          <input data-testid="param-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="cari nama, alias, satuan, sumber…" />
        </label>
        <select className="ni" data-testid="param-type-filter" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} title="Saring tipe parameter">
          <option value="">Semua tipe</option>
          {VOLUME_COLUMN_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t] ?? t}
            </option>
          ))}
        </select>
        <span className="grow" />
        <button className="tbtn" data-testid="param-create-toggle" onClick={() => setCreating((v) => !v)} title="Buat parameter baru bila belum ada">
          <Plus />
          <span className="lbl">Parameter baru</span>
        </button>
        <button className="tbtn" data-testid="param-add" disabled={!selected.length || !table} onClick={add} title="Tambah parameter terpilih ke tabel (satu transaksi)">
          <Check />
          <span className="lbl">Tambah ({selected.length})</span>
        </button>
      </div>
      {notice && (
        <div className="chip" data-testid="param-notice" style={{ margin: 6 }}>
          {notice}
        </div>
      )}
      {creating && (
        <ParameterCreateForm
          catalog={catalog}
          onCancel={() => setCreating(false)}
          onCreated={(param) => {
            setSessionParams((cur) => [...cur, param]);
            setSelected((cur) => [...cur, param.paramId]);
            setCreating(false);
            setNotice(`Parameter "${param.name}" dibuat (sesi ini) dan siap ditambahkan.`);
            onCreate?.(param);
          }}
        />
      )}
      <div className="pan-body">
        {!p ? (
          <Empty title="Proyek belum dimuat" />
        ) : !filtered.length ? (
          <Empty title="Tidak ada parameter yang cocok">
            Cari dengan kata lain, atau buat parameter baru lewat tombol <b>Parameter baru</b>.
          </Empty>
        ) : (
          <table className="tbl hover" data-testid="param-list">
            <thead>
              <tr>
                <th style={{ width: 24 }} />
                <th>Parameter</th>
                <th style={{ width: 90 }}>Tipe</th>
                <th style={{ width: 70 }}>Satuan</th>
                <th style={{ width: 120 }}>Lingkup</th>
                <th style={{ width: 90 }}>Sumber</th>
                <th style={{ width: 90 }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((param) => {
                const isShown = shown.has(param.paramId);
                return (
                  <tr key={param.paramId} data-testid={`param-row-${param.paramId}`} className={cls(isShown && "muted")}>
                    <td>
                      <input
                        type="checkbox"
                        data-testid={`param-check-${param.paramId}`}
                        checked={selected.includes(param.paramId)}
                        disabled={isShown}
                        onChange={() => toggle(param.paramId)}
                      />
                    </td>
                    <td>
                      <b>{param.name}</b>
                      {param.aliases?.length ? <span className="muted"> · {param.aliases.join(", ")}</span> : null}
                    </td>
                    <td>{chip(TYPE_LABEL[param.type] ?? param.type)}</td>
                    <td>{param.unit ? chip(param.unit) : <span className="muted">—</span>}</td>
                    <td>
                      {chip(SCOPE_LABEL[param.scope] ?? param.scope)}
                      {param.scopeId ? <span className="muted"> {param.scopeId}</span> : null}
                    </td>
                    <td className="muted">
                      {[param.source, param.revision ? `rev ${param.revision}` : ""].filter(Boolean).join(" · ") || "—"}
                    </td>
                    <td>{isShown ? chip("sudah tampil", "ok") : <span className="muted">tersedia</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ---------- pemilih templat ----------

/**
 * Pemilih & penerap templat volume. Pratinjau angka dulu, satu transaksi saat
 * menerapkan, dan pustaka pribadi per sheet tanpa menggandakan sumber.
 * Props: `P5-API-TEMPLATE`.
 */
export function TemplatePicker({ itemId, templates, onApplied }: TemplatePickerProps) {
  const p = useProject();
  const personal = templates ?? p?.volumeTemplates ?? [];
  const all = allTemplates(personal);
  const [tplId, setTplId] = useState<string>(all[0]?.id ?? "");
  const tpl = findTemplate(all, tplId);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const values: Record<string, number> = {};
  const invalidKeys: string[] = [];
  if (tpl) {
    for (const inp of tpl.inputs) {
      const raw = draft[inp.key];
      if (raw === undefined) continue;
      const v = parseNum(raw);
      if (v === null) invalidKeys.push(inp.key);
      else values[inp.key] = v;
    }
  }
  const preview = tpl ? previewTemplate(tpl, values) : null;
  const canApply = !!tpl && !!preview && previewOk(preview) && !invalidKeys.length;
  const isPersonal = !!tpl && personal.some((x) => x.id === tpl.id);
  const usage = tpl && p ? templateUsage(p, tpl.id).length : 0;

  const apply = () => {
    if (!tpl || !canApply) return;
    const r = applyTemplateWithResult(itemId, tpl, values);
    if (!r.ok) {
      setNotice("Templat ditolak: nilai tidak sah, tidak ada pekerjaan, atau sheet terkunci/tertermin.");
      return;
    }
    setNotice(`Templat "${tpl.name}" diterapkan (${r.tableIds.length} tabel).`);
    onApplied?.(r.tableIds);
  };

  const save = () => {
    if (!tpl) return;
    const id = saveTemplate(tpl);
    setNotice(id ? `Templat "${tpl.name}" tersimpan sebagai pustaka pribadi sheet ini (${id}).` : "Templat tidak dapat disimpan (bentuk tidak sah atau batas tercapai).");
  };

  const remove = () => {
    if (!tpl) return;
    if (confirmDelete !== tpl.id) {
      setConfirmDelete(tpl.id);
      setNotice(`Klik hapus sekali lagi untuk menghapus permanen templat "${tpl.name}".`);
      return;
    }
    const ok = deleteTemplate(tpl.id);
    setConfirmDelete(null);
    setNotice(ok ? `Templat "${tpl.name}" dihapus dari pustaka pribadi.` : "Templat tidak dapat dihapus (bukan templat pribadi atau ditolak).");
    if (ok) setTplId(BUILTIN_FIRST_ID);
  };

  return (
    <div className="p5-templates" data-testid="template-picker" style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="ptool">
        <span className="muted">{all.length} templat</span>
        <span className="grow" />
        <button className="tbtn" data-testid="template-save" disabled={!tpl} onClick={save} title="Simpan templat ke pustaka pribadi sheet ini (tanpa menggandakan sumber)">
          <Plus />
          <span className="lbl">Simpan pribadi</span>
        </button>
        <button className="tbtn" data-testid="template-delete" disabled={!isPersonal} onClick={remove} title={isPersonal ? "Hapus templat pribadi" : "Hanya templat pribadi yang dapat dihapus"}>
          <Trash2 />
          <span className="lbl">{confirmDelete === tpl?.id ? "Yakin hapus?" : "Hapus"}</span>
        </button>
        <button className="tbtn" data-testid="template-apply" disabled={!canApply} onClick={apply} title="Terapkan templat ke pekerjaan (satu transaksi undo)">
          <Check />
          <span className="lbl">Terapkan</span>
        </button>
      </div>
      {notice && (
        <div className="chip" data-testid="template-notice" style={{ margin: 6 }}>
          {notice}
        </div>
      )}
      <div className="pan-body" style={{ display: "grid", gridTemplateColumns: "minmax(160px,220px) minmax(0,1fr)", gap: 8, alignItems: "start" }}>
        <div data-testid="template-list" style={{ borderRight: "1px solid var(--line2)", paddingRight: 6 }}>
          {all.map((t) => (
            <button
              key={t.id}
              className={cls("nav-doc", t.id === tplId && "open")}
              data-testid={`template-row-${t.id}`}
              onClick={() => {
                setTplId(t.id);
                setDraft({});
                setConfirmDelete(null);
                setNotice(null);
              }}
              style={{ width: "100%" }}
            >
              <span>{t.name}</span>
              <i>{personal.some((x) => x.id === t.id) ? "pribadi" : t.group}</i>
            </button>
          ))}
        </div>
        <div style={{ padding: 6 }}>
          {!tpl ? (
            <Empty title="Pilih templat" />
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 6 }}>
                <b>{tpl.name}</b>
                {chip(tpl.group)}
                {isPersonal ? chip("pribadi", "ok") : chip("bawaan")}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 6 }}>
                {tpl.inputs.map((inp) => (
                  <label key={inp.key}>
                    <span className="muted">
                      {inp.label} ({inp.unit})
                    </span>
                    <input
                      className="ni"
                      data-testid={`template-input-${inp.key}`}
                      value={draft[inp.key] ?? (inp.default !== undefined ? String(inp.default) : "")}
                      onChange={(e) => setDraft((d) => ({ ...d, [inp.key]: e.target.value }))}
                      placeholder={inp.key}
                    />
                  </label>
                ))}
              </div>
              {invalidKeys.length > 0 && <div className="chip err">Angka tidak sah: {invalidKeys.join(", ")}</div>}
              <table className="tbl" data-testid="template-preview" style={{ marginTop: 6 }}>
                <thead>
                  <tr>
                    <th>Keluaran</th>
                    <th className="num">Nilai</th>
                    <th>Satuan</th>
                    <th>Rumus (dapat diubah)</th>
                  </tr>
                </thead>
                <tbody>
                  {preview?.outputs.map((o, i) => (
                    <tr key={i} data-testid={`template-preview-row-${i}`}>
                      <td>
                        {o.output.name} {o.estimate ? chip("estimasi", "warn") : null}
                      </td>
                      <td className="num">
                        <b>{showNum(o.value)}</b>
                      </td>
                      <td>{o.unit}</td>
                      <td className="code" style={{ whiteSpace: "pre-wrap" }}>
                        ={o.expr}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview?.issues.map((iss, i) => (
                <div key={i} className={cls("chip", iss.sev === "error" ? "err" : iss.sev === "warn" ? "warn" : undefined)} data-testid={`template-issue-${i}`} style={{ marginTop: 4, whiteSpace: "normal", height: "auto" }}>
                  {iss.msg}
                </div>
              ))}
              {usage > 0 && (
                <div className="muted" style={{ marginTop: 6 }}>
                  Templat ini tercatat pada {usage} baris volume (jejak `tpl`). Menghapus templat tidak menghapus barisnya.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const BUILTIN_FIRST_ID = "TPL-K1";

// ---------- panel gabungan (titik daftar A12) ----------

/**
 * Panel katalog parameter + templat. A12 mendaftarkannya di registry panel
 * (lihat P/agen/P5/api.md bagian wiring); panelId bebas, mis. "tool.volp5".
 */
export function VolumeP5Panel({ panelId }: PanelProps) {
  const { p, row } = useCtxRow(panelId);
  const [tab, setTab] = useState<"param" | "tpl">("param");
  if (!p) return null;
  const itemId = row && row.type === "item" ? row.id : undefined;
  return (
    <div className="pan" data-testid="volume-p5">
      <ContextBar
        panelId={panelId}
        row={row}
        extra={
          <div style={{ display: "flex", gap: 2 }}>
            <button className={cls("tbtn", tab === "param" && "on")} data-testid="volume-p5-tab-param" onClick={() => setTab("param")}>
              <Search />
              <span className="lbl">Parameter</span>
            </button>
            <button className={cls("tbtn", tab === "tpl" && "on")} data-testid="volume-p5-tab-template" onClick={() => setTab("tpl")}>
              <Plus />
              <span className="lbl">Templat</span>
            </button>
          </div>
        }
      />
      {!itemId ? (
        <Empty title="Pilih satu pekerjaan di RAB">
          Katalog parameter dan templat bekerja pada pekerjaan yang dipilih.
        </Empty>
      ) : tab === "param" ? (
        <ParameterPicker itemId={itemId} />
      ) : (
        <TemplatePicker itemId={itemId} />
      )}
    </div>
  );
}
