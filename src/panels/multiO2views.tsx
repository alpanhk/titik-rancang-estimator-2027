// Komponen tampilan Multi RAB (A2) — murni props, tanpa akses store.
// Dipakai multiO2host.tsx dan dapat dirender/diuji tanpa modul pemilik lain.
import { useEffect, useRef, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import {
  Building2, ChevronDown, ChevronRight, CornerDownRight, ExternalLink, FileSpreadsheet, GripVertical, Layers, Locate, Lock, LockOpen,
  MapPin, Search, TriangleAlert, X,
} from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import type { CompareResult, NodeKind, SearchResult, TreeRow } from "./multiO2model";
import { KIND_LABEL } from "./multiO2model";

const KindIcon = ({ kind }: { kind: NodeKind }) =>
  kind === "lokasi" ? <MapPin /> : kind === "gedung" ? <Building2 /> : <FileSpreadsheet />;

// ---------- Header & indikator biaya aktif ----------

export function MultiHeader(props: {
  activeName: string;
  path: string[];
  area: string;
  locked: boolean;
  cost: number | null;
  nItems: number;
  issues: number;
  onMenu?: (e: RMouseEvent<HTMLButtonElement>) => void;
  onValidate?: () => void;
  onClose?: () => void;
}) {
  const { activeName, path, area, locked, cost, nItems, issues, onMenu, onValidate, onClose } = props;
  return (
    <header className="multi-head">
      <div className="multi-brand" data-testid="multi-header">
        <Layers />
        <b>Multi RAB</b>
        <span className="multi-sub" title={path.join(" / ")}>
          {path.length > 1 ? path.slice(0, -1).join(" / ") : "Akar proyek"} / <strong>{activeName}</strong>
        </span>
        {area && (
          <span className="multi-chip" data-testid="multi-area" title="Kode wilayah empat digit (warisan induk)">
            Wilayah {area}
          </span>
        )}
        {locked && (
          <span className="multi-chip warn" data-testid="multi-locked" title="Sheet aktif terkunci">
            <Lock /> Terkunci
          </span>
        )}
      </div>
      <div className="multi-cost" id="multi-cost-active" data-testid="multi-cost-active" title="Nilai baris sheet aktif dari compute proyek (memo per objek proyek); total akhir dengan PPN ada di MultiRekap">
        <span>Nilai aktif</span>
        <b>{cost === null ? "—" : `Rp ${rp(cost)}`}</b>
        <span className="multi-muted">
          {fmt(nItems, 0)} pekerjaan
          {issues > 0 ? ` · ${issues} periksa` : ""}
        </span>
      </div>
      <span className="grow" />
      {onValidate && (
        <button type="button" className="multi-btn" data-testid="multi-validate" onClick={onValidate} title="Periksa struktur Multi RAB">
          Periksa
        </button>
      )}
      {onMenu && (
        <button type="button" className="multi-icon" data-testid="multi-menu" aria-label="Menu Multi RAB" onClick={onMenu}>
          ⋯
        </button>
      )}
      {onClose && (
        <button type="button" className="multi-icon" data-testid="multi-close" aria-label="Tutup Multi RAB" onClick={onClose}>
          <X />
        </button>
      )}
    </header>
  );
}

// ---------- Navigator pohon ----------

export interface DropHint {
  overId: string;
  zone: "inside" | "before" | "after";
}

export interface TreeViewProps {
  visible: TreeRow[];
  selectedId: string | null;
  focusedId: string | null;
  collapsed: Readonly<Record<string, true>>;
  draggingId: string | null;
  dropHint: DropHint | null;
  onFocusRow: (id: string) => void;
  onSelectRow: (id: string, kind: NodeKind) => void;
  onToggleRow: (id: string) => void;
  onKeyDown: (e: RKeyboardEvent<HTMLElement>, id: string) => void;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDragOverRow: (id: string, zone: DropHint["zone"]) => void;
  onDropRow: (id: string, zone: DropHint["zone"]) => void;
}

export function MultiTree(props: TreeViewProps) {
  const { visible, selectedId, focusedId, collapsed, draggingId, dropHint, onFocusRow, onSelectRow, onToggleRow, onKeyDown, onDragStart, onDragEnd, onDragOverRow, onDropRow } = props;
  const zoneOf = (e: { currentTarget: EventTarget & Element; clientY: number }): DropHint["zone"] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / Math.max(1, rect.height);
    return y < 0.28 ? "before" : y > 0.72 ? "after" : "inside";
  };
  return (
    <ul className="multi-tree" id="multi-tree" role="tree" aria-label="Struktur proyek Multi RAB" data-testid="multi-tree">
      {visible.map((r) => {
        const id = r.node.id;
        const open = !collapsed[id];
        const hint = dropHint?.overId === id ? dropHint.zone : null;
        return (
          <li
            key={id}
            role="treeitem"
            aria-level={r.depth + 1}
            aria-expanded={r.hasChildren ? open : undefined}
            aria-selected={selectedId === id}
            data-testid={`multi-node-${id}`}
            data-kind={r.node.kind}
            className={cls("multi-row", selectedId === id && "on", draggingId === id && "dragging", hint && `drop-${hint}`, r.orphan && "bad", r.cycle && "bad")}
            tabIndex={focusedId === id ? 0 : -1}
            draggable
            onFocus={() => onFocusRow(id)}
            onClick={() => {
              onFocusRow(id);
              onSelectRow(id, r.node.kind);
            }}
            onDoubleClick={() => r.node.kind === "rab" && onSelectRow(id, r.node.kind)}
            onKeyDown={(e) => onKeyDown(e, id)}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);
              onDragStart(id);
            }}
            onDragEnd={onDragEnd}
            onDragOver={(e) => {
              e.preventDefault();
              onDragOverRow(id, zoneOf(e));
            }}
            onDrop={(e) => {
              e.preventDefault();
              onDropRow(id, zoneOf(e));
            }}
          >
            <span className="multi-tw" aria-hidden>
              {r.hasChildren ? (
                <button
                  type="button"
                  tabIndex={-1}
                  className="multi-tw-btn"
                  data-testid={`multi-toggle-${id}`}
                  aria-label={open ? `Lipat ${r.node.name}` : `Buka ${r.node.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRow(id);
                  }}
                >
                  {open ? <ChevronDown /> : <ChevronRight />}
                </button>
              ) : (
                <span className="multi-tw-sp" />
              )}
            </span>
            <span className="multi-kind" data-kind={r.node.kind} title={KIND_LABEL[r.node.kind]}>
              <KindIcon kind={r.node.kind} />
            </span>
            <span className="multi-name" title={r.node.name}>
              {r.node.name || "(tanpa nama)"}
            </span>
            {r.area && <span className="multi-tag area">{r.area}</span>}
            {r.lockedBy && (
              <span className="multi-tag lock" title={`Terkunci oleh ${r.lockedBy.name}`}>
                <Lock />
              </span>
            )}
            {r.orphan && <span className="multi-tag bad" title="Induk tidak ditemukan">yatim</span>}
            {r.cycle && <span className="multi-tag bad" title="Siklus induk">siklus</span>}
            <GripVertical className="multi-grip" aria-hidden />
          </li>
        );
      })}
    </ul>
  );
}

// ---------- Strip tab ----------

export interface TabView {
  id: string;
  name: string;
  kind: NodeKind;
  locked?: boolean;
  active: boolean;
}

export interface TabWindowInfo {
  /** open = belum ada jendela OS; focus = jendela sudah ada dan akan difokuskan. */
  state: "open" | "focus";
  title: string;
}

export function MultiTabs({ tabs, onPick, onClose, onNext, onTabMenu, tabWindow, onTabWindow }: {
  tabs: TabView[];
  onPick: (id: string) => void;
  onClose: (id: string) => void;
  onNext?: (dir: 1 | -1) => void;
  /** Menu konteks tab (klik kanan / Shift+F10) diisi host; tanpa ini tidak ada menu. */
  onTabMenu?: (id: string, at: { x: number; y: number }) => void;
  /** Info aksi jendela OS untuk tab; null = tidak ditampilkan (mis. browser). */
  tabWindow?: (id: string) => TabWindowInfo | null;
  onTabWindow?: (id: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);
  // Panah kiri/kanan memindahkan tab aktif di induk; fokus keyboard harus ikut
  // (roving tabindex), bukan tertinggal di tab lama yang kini tabindex=-1.
  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    stripRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [tabs]);
  return (
    <div ref={stripRef} className="multi-tabs" id="multi-tabs" data-testid="multi-tabs">
      {/* Tablist memiliki tab lewat aria-owns; tombol tutup & jendela berada di luar widget tab. */}
      <div className="multi-tablist" role="tablist" aria-label="RAB yang dibuka" aria-owns={tabs.map((t) => `multi-tab-el-${t.id}`).join(" ")} />
      {tabs.map((t) => {
        const win = tabWindow?.(t.id) ?? null;
        return (
          <div key={t.id} className={cls("multi-tabwrap", t.active && "on")}>
            <div
              role="tab"
              aria-selected={t.active}
              id={`multi-tab-el-${t.id}`}
              tabIndex={t.active ? 0 : -1}
              className={cls("multi-tab", t.active && "on")}
              data-testid={`multi-tab-${t.id}`}
              title={`${KIND_LABEL[t.kind]}: ${t.name}${onTabMenu ? "\nKlik kanan: aksi jendela OS" : ""}`}
              onClick={() => onPick(t.id)}
              onContextMenu={(e) => {
                if (!onTabMenu) return;
                e.preventDefault();
                onTabMenu(t.id, { x: e.clientX, y: e.clientY });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onPick(t.id);
                } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && onNext) {
                  e.preventDefault();
                  wantFocus.current = true;
                  onNext(e.key === "ArrowRight" ? 1 : -1);
                } else if (e.key === "Delete") {
                  e.preventDefault();
                  onClose(t.id);
                } else if (onTabMenu && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  onTabMenu(t.id, { x: r.left + 8, y: r.bottom });
                }
              }}
            >
              <KindIcon kind={t.kind} />
              <span className="multi-tab-t">{t.name}</span>
              {t.locked && <Lock className="multi-tab-lock" aria-label="Terkunci" />}
            </div>
            {win && (
              <button
                type="button"
                className="multi-tab-win"
                data-window-state={win.state}
                aria-label={win.title}
                title={win.title}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  onTabWindow?.(t.id);
                }}
              >
                {win.state === "focus" ? <Locate /> : <ExternalLink />}
              </button>
            )}
            <button
              type="button"
              className="multi-tab-x"
              aria-label={`Tutup tab ${t.name}`}
              title={`Tutup tab ${t.name}`}
              data-testid={`multi-tab-close-${t.id}`}
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onClose(t.id);
              }}
            >
              <X />
            </button>
          </div>
        );
      })}
      {!tabs.length && <span className="multi-muted">Belum ada tab</span>}
    </div>
  );
}

// ---------- Pencarian lintas RAB ----------

export function MultiSearch({
  query,
  result,
  onQuery,
  onPick,
}: {
  query: string;
  result: SearchResult | null;
  onQuery: (q: string) => void;
  onPick: (sheetId: string, itemId: string) => void;
}) {
  return (
    <div className="multi-search" data-testid="multi-search">
      <label className="multi-search-box">
        <Search />
        <input
          id="multi-search-input"
          value={query}
          aria-label="Cari lintas RAB"
          placeholder="Cari uraian / kode / AHSP di semua RAB…"
          data-testid="multi-search-input"
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onQuery("")}
        />
        {query && (
          <button type="button" aria-label="Bersihkan pencarian" onClick={() => onQuery("")}>
            <X />
          </button>
        )}
      </label>
      {result && query.trim() && (
        <div className="multi-search-res" aria-live="polite" data-testid="multi-search-result">
          {result.total === 0 ? (
            <p className="multi-muted">Tidak ada kecocokan untuk “{query.trim()}”.</p>
          ) : (
            <>
              <p className="multi-search-sum">
                <b>{fmt(result.total, 0)}</b> kecocokan di {result.perSheet.length} RAB
                {result.truncated ? ` · menampilkan ${result.hits.length} pertama` : ""}
              </p>
              <div className="multi-search-sheets">
                {result.perSheet.slice(0, 12).map((s) => (
                  <span key={s.id} className="multi-chip">
                    {s.name} · {fmt(s.count, 0)}
                  </span>
                ))}
                {result.perSheet.length > 12 && <span className="multi-chip">+{result.perSheet.length - 12} RAB</span>}
              </div>
              <ul className="multi-search-hits">
                {result.hits.map((h) => (
                  <li key={`${h.sheetId}:${h.itemId}`}>
                    <button type="button" data-testid="multi-search-hit" onClick={() => onPick(h.sheetId, h.itemId)}>
                      <span className="multi-hit-sheet">{h.sheetName}</span>
                      {h.groupPath && <span className="multi-hit-path">{h.groupPath}</span>}
                      <span className="multi-hit-name">{h.name || "(tanpa uraian)"}</span>
                      <span className="multi-hit-meta">
                        {[h.code, h.ahsp, h.unit].filter(Boolean).join(" · ")}
                        {h.type === "group" ? " · kelompok" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- Perbandingan dua sheet ----------

const STATUS_LABEL = { same: "Sama", changed: "Berbeda", onlyA: "Hanya A", onlyB: "Hanya B" } as const;

export function MultiCompare({
  sheets,
  a,
  b,
  onA,
  onB,
  onSwap,
  result,
}: {
  sheets: { id: string; name: string }[];
  a: string;
  b: string;
  onA: (id: string) => void;
  onB: (id: string) => void;
  onSwap: () => void;
  result: CompareResult | null;
}) {
  return (
    <div className="multi-compare" data-testid="multi-compare">
      <div className="multi-compare-pick">
        <label>
          Sheet A
          <select value={a} id="multi-compare-a" data-testid="multi-compare-a" onChange={(e) => onA(e.target.value)}>
            <option value="">— pilih —</option>
            {sheets.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <button type="button" className="multi-btn" data-testid="multi-compare-swap" onClick={onSwap} title="Tukar sisi A dan B" aria-label="Tukar sisi A dan B">
          ⇄
        </button>
        <label>
          Sheet B
          <select value={b} id="multi-compare-b" data-testid="multi-compare-b" onChange={(e) => onB(e.target.value)}>
            <option value="">— pilih —</option>
            {sheets.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
      </div>
      {!result ? (
        <p className="multi-muted">Pilih dua RAB untuk dibandingkan berdampingan. Harga tiap sisi tidak pernah dicampur.</p>
      ) : (
        <>
          <div className="multi-compare-sum">
            <span data-testid="multi-compare-sum-a">
              <b>{result.a.name}</b> · {fmt(result.a.nItems, 0)} pekerjaan · jumlah baris <b>Rp {rp(result.a.total)}</b>
            </span>
            <span data-testid="multi-compare-sum-b">
              <b>{result.b.name}</b> · {fmt(result.b.nItems, 0)} pekerjaan · jumlah baris <b>Rp {rp(result.b.total)}</b>
            </span>
            <span className="multi-muted">Selisih: Rp {rp(result.b.total - result.a.total)} (B − A)</span>
          </div>
          <p className="multi-muted small">Jumlah baris sebelum PPN; bukan total resmi (lihat MultiRekap). Status: {Object.entries(result.counts).map(([k, v]) => `${STATUS_LABEL[k as keyof typeof STATUS_LABEL]} ${fmt(v, 0)}`).join(" · ")}</p>
          <div className="multi-compare-grid">
            <table>
              <caption className="multi-sr">Perbandingan item dua RAB</caption>
              <thead>
                <tr>
                  <th scope="col">Uraian</th>
                  <th scope="col">Satuan</th>
                  <th scope="col">A · volume</th>
                  <th scope="col">A · harga</th>
                  <th scope="col">A · jumlah</th>
                  <th scope="col">B · volume</th>
                  <th scope="col">B · harga</th>
                  <th scope="col">B · jumlah</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {result.lines.slice(0, 500).map((l) => (
                  <tr key={l.key} className={`st-${l.status}`} data-testid={`multi-compare-line-${l.status}`}>
                    <td className="multi-cmp-name">{l.name}</td>
                    <td>{l.unit}</td>
                    <td className="num">{l.a ? fmt(l.a.volume, 2) : "—"}</td>
                    <td className="num">{l.a ? rp(l.a.price) : "—"}</td>
                    <td className="num">{l.a ? rp(l.a.total) : "—"}</td>
                    <td className="num">{l.b ? fmt(l.b.volume, 2) : "—"}</td>
                    <td className="num">{l.b ? rp(l.b.price) : "—"}</td>
                    <td className="num">{l.b ? rp(l.b.total) : "—"}</td>
                    <td>
                      <span className={`multi-status ${l.status}`}>{STATUS_LABEL[l.status]}</span>
                      {l.changes.length > 0 && <span className="multi-muted"> · {l.changes.join(", ")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.lines.length > 500 && (
            <p className="multi-muted">Menampilkan 500 dari {fmt(result.lines.length, 0)} baris perbandingan (batas tampilan; hitungan status tetap penuh).</p>
          )}
        </>
      )}
    </div>
  );
}

// ---------- Kontrol komponen kontrak (lazy mount) ----------

export interface MultiToolDef {
  id: string;
  label: string;
  hint: string;
  testId: string;
}

export function MultiTools({ tools, openId, onOpen, children }: { tools: MultiToolDef[]; openId: string | null; onOpen: (id: string | null) => void; children?: ReactNode }) {
  return (
    <div className="multi-tools" data-testid="multi-tools">
      <div className="multi-tools-bar" role="toolbar" aria-label="Kontrol Multi RAB">
        {tools.map((t) => (
          <button
            key={t.id}
            type="button"
            className={cls("multi-btn", openId === t.id && "on")}
            id={t.testId}
            data-testid={t.testId}
            aria-pressed={openId === t.id}
            title={t.hint}
            onClick={() => onOpen(openId === t.id ? null : t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {openId && children ? <div className="multi-tool-body" data-testid={`multi-tool-body-${openId}`}>{children}</div> : null}
    </div>
  );
}

// ---------- Aktivasi, validasi, kaki ----------

export function MultiEnable({ name, onName, onEnable, error, busy }: { name: string; onName: (v: string) => void; onEnable: () => void; error?: string; busy?: boolean }) {
  return (
    <div className="multi-enable" data-testid="multi-enable">
      <div className="multi-enable-ico"><Layers /></div>
      <h3>Multi RAB</h3>
      <p>Kelola banyak RAB dalam satu proyek: lokasi, gedung, disiplin, dan biaya umum. Proyek tunggal tetap berjalan seperti biasa sampai Anda mengaktifkannya.</p>
      <label>
        Nama RAB pertama
        <input value={name} id="multi-enable-name" data-testid="multi-enable-name" onChange={(e) => onName(e.target.value)} placeholder="mis. RAB Induk" />
      </label>
      {error && <p className="multi-err" role="alert" data-testid="multi-enable-error">{error}</p>}
      <button type="button" className="multi-btn primary" id="multi-enable-go" data-testid="multi-enable-go" disabled={busy} onClick={onEnable}>
        Aktifkan Multi RAB
      </button>
      <p className="multi-muted small">Data lama tidak diubah; sheet pertama memakai isi proyek saat ini. Semua perubahan dapat diurungkan dengan Ctrl+Z.</p>
    </div>
  );
}

export function MultiIssues({ messages, onClose }: { messages: string[]; onClose?: () => void }) {
  if (!messages.length) return null;
  return (
    <div className="multi-issues" role="alert" data-testid="multi-issues">
      <TriangleAlert />
      <ul>
        {messages.slice(0, 20).map((m, i) => (
          <li key={i}>{m}</li>
        ))}
      </ul>
      {messages.length > 20 && <span className="multi-muted">+{messages.length - 20} lagi</span>}
      {onClose && (
        <button type="button" className="multi-icon" aria-label="Tutup daftar masalah" onClick={onClose}>
          <X />
        </button>
      )}
    </div>
  );
}

export function MultiFoot({ nSheets, nNodes, hint }: { nSheets: number; nNodes: number; hint?: string }) {
  return (
    <footer className="multi-foot" data-testid="multi-foot">
      <span>{fmt(nNodes, 0)} node · {fmt(nSheets, 0)} RAB</span>
      <span className="grow" />
      <span className="multi-muted">
        {hint ?? "↑↓ navigasi · →/← buka-lipat · Enter pilih · F2 ganti nama · Del hapus · Alt+↑↓ urut · Alt+→/← masukkan-keluarkan · Ctrl+Z urungkan"}
      </span>
    </footer>
  );
}

/** Pratinjau kecil: baris ringkas untuk lokasi/gedung/RAB tanpa membuka sheet. */
export function MultiSheetChip({ kind, name, area, nItems, locked }: { kind: NodeKind; name: string; area: string; nItems: number; locked: boolean }) {
  return (
    <span className="multi-sheet-chip" data-kind={kind}>
      <KindIcon kind={kind} />
      <span>{name}</span>
      {area && <i>{area}</i>}
      <em>{fmt(nItems, 0)}</em>
      {locked && <Lock />}
    </span>
  );
}

/** Tombol ikon generik dengan label aksesibel wajib. */
export function MultiIconButton({ label, testId, onClick, children, disabled }: { label: string; testId: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className="multi-icon" data-testid={testId} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** Petunjuk keyboard alternatif drag-drop ditampilkan sebagai baris bantuan kecil. */
export function MultiKeyHint({ children }: { children: ReactNode }) {
  return (
    <p className="multi-keyhint" data-testid="multi-keyhint">
      <CornerDownRight /> {children}
    </p>
  );
}

export function MultiLockButton({ locked, inherited, onToggle }: { locked: boolean; inherited: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={cls("multi-btn", locked && "warn")} id="multi-lock" data-testid="multi-lock" aria-pressed={locked} title={inherited ? "Terkunci oleh induk — buka kunci di induk" : locked ? "Buka kunci node" : "Kunci node beserta turunannya"} onClick={onToggle}>
      {locked ? <LockOpen /> : <Lock />} {locked ? "Buka kunci" : "Kunci"}
    </button>
  );
}
