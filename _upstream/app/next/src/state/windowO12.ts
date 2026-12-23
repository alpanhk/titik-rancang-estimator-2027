"use client";
// Integrasi O12: sesi jendela OS O15 di atas docking O3, store layout & store proyek.
//
// Perintah nyata (detach/reattach/pindah monitor/tutup dua fase) dijalankan di sini;
// logika murni ada di adapters/windowO12.ts. Modul ini TIDAK menulis penyimpanan
// proyek sendiri: semua simpan/tutup memakai jalur O11 (saveProjectNow /
// saveProjectDesktop) yang disuntikkan lewat port.
//
// Batas: uji GUI Windows nyata (dua jendela native, monitor fisik) tetap fase desktop;
// bukti di sini adalah uji integrasi lokal dengan jembatan palsu.

import { createStore } from "@/core/store";
import type { Project } from "@/domain/types";
import { listSheets, switchSheet } from "@/domain/multiO";
import type { Area } from "@/docking/api";
import type { Layout } from "@/docking/model";
import { isDesktop } from "@/adapters/desktop";
import { windowO15, type WindowO15Bridge, type WindowO15Closed, type WindowO15Monitor, type WindowO15Record, type WindowO15Target, type WindowO15Ticket } from "@/adapters/windowO15";
import { apply, layoutStore, openPanel } from "@/state/layout";
import { getProject, mutateMulti, openProject, projectStore, saveProjectDesktop, saveProjectNowLocked } from "@/state/project";
import { getUi, pkey } from "@/state/ui";
import { toast } from "@/state/app";
import { hasUnsafeSyncO12 } from "@/state/windowO12sync";
import { PANELS } from "@/registry/meta";
import {
  bootstrapO12, detachPanelO12, pickMonitorO12, reattachPanelO12,
  reconcileMonitorsO12, stepCloseO12,
} from "@/adapters/windowO12";

export type { Area };

// ---------- store transien (tidak dipersist) ----------

export interface WindowO12Record {
  label: string;
  projectId: string;
  kind: "sheet" | "panel";
  targetId: string;
  monitorId: string | null;
  phase: "open" | "close-requested";
  token: number | null;
  reason: "close" | "return" | null;
}

export interface WindowO12Snapshot {
  projectId: string | null;
  monitors: WindowO15Monitor[];
  primary: string | null;
  records: WindowO12Record[];
  lastMessage: string | null;
  lastError: string | null;
}

export const windowO12Store = createStore<{ byProject: Record<string, WindowO12Snapshot> }>({ byProject: {} });
const publishToStore = (snap: WindowO12Snapshot): void => {
  if (!snap.projectId) return;
  const cur = windowO12Store.get().byProject;
  windowO12Store.set({ byProject: { ...cur, [snap.projectId]: snap } });
};

// ---------- hasil aksi ----------

export type O12ActionResult =
  | { ok: true; message: string; label?: string; monitorId?: string | null; fallbackMonitor?: boolean }
  | { ok: false; message: string; fallback?: "compare" | "float" | "none" };

const gagal = (message: string, fallback?: "compare" | "float" | "none"): O12ActionResult => ({ ok: false, message, ...(fallback ? { fallback } : {}) });

// ---------- port ----------

export interface WindowO12Ports {
  bridge: WindowO15Bridge;
  getLayout(): Layout;
  setLayout(next: Layout, opts?: { history?: boolean }): void;
  lookupProject(id: string): Project | null;
  getProject(): Project | null;
  /** Label jendela ini sendiri (untuk handshake tutup dari jendela anak). */
  selfLabel?: string;
  openProject?(id: string): void;
  switchSheet?(p: Project, sheetId: string): Project;
  applyProject?(p: Project, label: string): boolean;
  openPanel?(panelId: string): void;
  /** Pastikan jendela anak benar-benar MENAMPILKAN target (mis. buka panel RAB untuk sheet). */
  showTarget?(target: WindowO15Target): void;
  /**
   * True bila ada draf edit sel yang belum dikonfirmasi di jendela INI
   * (pemilik sesi). Pada tiket tutup, nilai ini hanya melindungi pemilik
   * tiket bila tiketnya untuk jendela ini sendiri; pada tiket jendela anak
   * milik sesi ini, nilai ini adalah draf induk dan hanya menghalangi
   * perpindahan sheet induk di handleClosed (bukan penutupan anak).
   */
  hasActiveDraft?(): boolean;
  panelIds(): readonly string[];
  area?(): Area;
  /** Simpan lewat jalur O11; tidak boleh menulis penyimpanan sendiri. */
  flush(): { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  /**
   * Opsional: simpan proyek TERTENTU (mis. jendela proyek lama yang sedang ditutup
   * setelah proyek aktif berganti). Tanpa ini, teardown proyek nonaktif tidak memanggil
   * flush() proyek aktif yang salah.
   */
  flushProject?(projectId: string): { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  isDirty?(): boolean;
  notify?(kind: "info" | "error", text: string): void;
  publish?(snap: WindowO12Snapshot): void;
}

export interface WindowO12Session {
  bootstrap(search: string): Promise<ReturnType<typeof bootstrapO12> & { applied?: boolean }>;
  refreshMonitors(opts?: { rebind?: boolean }): Promise<O12ActionResult & { monitors?: WindowO15Monitor[] }>;
  openSheet(sheetId: string, opts?: { monitorId?: string }): Promise<O12ActionResult>;
  openPanel(panelId: string, opts?: { monitorId?: string }): Promise<O12ActionResult>;
  splitSheets(a: string, b: string, opts?: { monitorId?: string }): Promise<O12ActionResult>;
  moveToMonitor(label: string, monitorId: string): Promise<O12ActionResult>;
  reattach(label: string): Promise<O12ActionResult>;
  focus(label: string): Promise<O12ActionResult>;
  closeWindow(label: string): Promise<O12ActionResult>;
  /** Batalkan permintaan tutup yang belum dikonfirmasi (jendela tetap hidup). */
  cancelClose(label: string): Promise<O12ActionResult>;
  closeProject(projectId?: string): Promise<O12ActionResult>;
  onClosed(closed: WindowO15Closed): void;
  onCloseRequested(ticket: WindowO15Ticket): Promise<O12ActionResult>;
  records(): WindowO12Record[];
  snapshot(): WindowO12Snapshot;
  dispose(): void;
}

// ---------- implementasi sesi ----------

export function createWindowO12(ports: WindowO12Ports): WindowO12Session {
  const records = new Map<string, WindowO12Record>();
  const preferred = new Map<string, string>();
  /** Label yang tiket tutupnya sedang diproses: satu flush/konfirmasi per jendela. */
  const closing = new Set<string>();
  let monitors: WindowO15Monitor[] = [];
  let primary: string | null = null;
  let lastMessage: string | null = null;
  let lastError: string | null = null;
  let disposed = false;

  const area = (): Area | undefined => (ports.area ? ports.area() : undefined);
  // Proyek ikut kunci: id target yang sama di proyek lain tidak mewarisi
  // preferensi monitor proyek lama.
  const targetKey = (projectId: string, kind: string, id: string) => `${projectId}:${kind}:${id}`;

  /** Satu target hanya boleh punya satu catatan jendela (cegah duplikat). */
  function findRecord(kind: "sheet" | "panel", targetId: string, projectId: string): WindowO12Record | null {
    for (const r of records.values()) {
      if (r.projectId === projectId && r.kind === kind && r.targetId === targetId) return r;
    }
    return null;
  }

  /**
   * Fokus jendela yang sudah ada untuk target ini, bukan membuka jendela kedua.
   * null = tidak ada catatan (atau catatan basi yang sudah dibersihkan) sehingga
   * pemanggil boleh membuka jendela baru.
   */
  async function focusExisting(kind: "sheet" | "panel", targetId: string): Promise<O12ActionResult | null> {
    const p = ports.getProject();
    if (!p) return null;
    const rec = findRecord(kind, targetId, p.id);
    if (!rec) return null;
    if (rec.phase === "close-requested") {
      // Catatan bisa basi bila jendela sudah hilang tanpa event (crash/kill):
      // tanya shell dulu agar target tidak terkunci selamanya. Bila jendela masih
      // ada (menutup), jangan buka jendela kedua.
      const list = await ports.bridge.list(p.id).catch(() => ({ status: "error" as const, message: "Daftar jendela gagal dibaca" }));
      const remote = list.status === "ok" ? list.value.find((r) => r.label === rec.label) : undefined;
      if (list.status === "ok" && !remote) {
        records.delete(rec.label);
        publish();
        // Catatan basi dibuang: pemanggil boleh membuka jendela baru.
        return null;
      } else {
        if (remote) {
          const alasan: "close" | "return" | null = remote.reason === "close" ? "close" : remote.reason === "return" ? "return" : null;
          rec.phase = remote.phase;
          rec.token = remote.token;
          rec.reason = alasan;
          rec.monitorId = remote.monitorId ?? rec.monitorId;
          publish();
        }
        if (rec.phase === "close-requested") {
          return gagal(`Jendela '${targetId}' sedang menunggu konfirmasi tutup; selesaikan atau batalkan dulu`);
        }
      }
    }
    const out = await ports.bridge.focus(p.id, rec.label).catch(() => ({ status: "error" as const, message: "Perintah fokus jendela gagal dijalankan" }));
    if (out.status === "unavailable") return gagal(out.message, "none");
    if (out.status !== "ok") {
      // Jendela sudah tidak ada di shell (catatan basi): buang lalu izinkan buka baru.
      records.delete(rec.label);
      publish();
      return null;
    }
    publish();
    return {
      ok: true,
      message: `Jendela '${targetId}' difokuskan ulang (tidak ada jendela kedua).`,
      label: rec.label,
      monitorId: rec.monitorId,
    };
  }

  /**
   * Gabungkan catatan lokal dengan daftar jendela nyata dari shell. Daftar shell
   * adalah otoritas fase/token saat pembacaan: jendela yang sudah dibatalkan
   * kembali "open", yang menutup membawa token terbaru, dan yang hilang dibuang.
   * Pemanggil hanya memberikan catatan yang tidak berubah selama daftar dibaca.
   */
  function mergeRecords(local: readonly WindowO12Record[], remote: readonly WindowO15Record[]): WindowO12Record[] {
    const byLabel = new Map(remote.map((r) => [r.label, r]));
    const reasonOf = (r: WindowO15Record): "close" | "return" | null => (r.reason === "close" || r.reason === "return" ? r.reason : null);
    const out: WindowO12Record[] = [];
    for (const l of local) {
      const r = byLabel.get(l.label);
      if (!r) continue;
      byLabel.delete(l.label);
      out.push({
        ...l,
        projectId: r.projectId,
        kind: r.kind,
        targetId: r.targetId,
        monitorId: r.monitorId ?? l.monitorId,
        phase: r.phase,
        token: r.token,
        reason: reasonOf(r),
      });
    }
    for (const r of byLabel.values()) {
      out.push({ label: r.label, projectId: r.projectId, kind: r.kind, targetId: r.targetId, monitorId: r.monitorId, phase: r.phase, token: r.token, reason: reasonOf(r) });
    }
    return out;
  }

  /**
   * Selaraskan catatan sesi ini dengan jendela nyata milik proyek aktif (bila
   * shell mendukung list). Catatan yang berubah selama daftar dibaca (mis. tutup
   * baru diminta) TIDAK ditimpa hasil daftar yang mungkin lebih lama.
   */
  async function reconcileRecords(projectId?: string): Promise<void> {
    const pid = projectId ?? ports.getProject()?.id ?? null;
    if (!pid) return;
    const stamp = (r: WindowO12Record) => `${r.phase}:${r.token ?? ""}:${r.reason ?? ""}`;
    const before = new Map([...records.values()].filter((r) => r.projectId === pid).map((r) => [r.label, stamp(r)]));
    const list = await ports.bridge.list(pid).catch(() => ({ status: "error" as const, message: "Daftar jendela gagal dibaca" }));
    if (list.status !== "ok") return;
    const stabil = [...records.values()].filter((r) => r.projectId === pid && before.get(r.label) === stamp(r));
    // Jendela yang selesai/ditutup atau berubah selama daftar dibaca tidak boleh
    // ditimpa hasil daftar lama.
    const berubah = new Set(
      [...records.values()]
        .filter((r) => r.projectId === pid && before.get(r.label) !== stamp(r))
        .map((r) => r.label),
    );
    const hilangSelamaBaca = new Set([...before.keys()].filter((label) => !records.has(label)));
    const remote = list.value.filter((r) => !hilangSelamaBaca.has(r.label) && !berubah.has(r.label));
    const merged = mergeRecords(stabil, remote);
    for (const r of stabil) records.delete(r.label);
    merged.forEach((r) => records.set(r.label, r));
  }

  function notify(kind: "info" | "error", text: string): void {
    if (kind === "error") lastError = text;
    else lastMessage = text;
    ports.notify?.(kind, text);
  }

  function snapshot(): WindowO12Snapshot {
    const projectId = ports.getProject()?.id ?? null;
    return {
      projectId,
      monitors: monitors.map((m) => ({ ...m })),
      primary,
      // Snapshot dipublikasikan per proyek: catatan proyek lain tidak boleh bocor
      // ke menu/UI proyek aktif (records() tetap lintas proyek untuk teardown).
      records: [...records.values()].filter((r) => projectId === null || r.projectId === projectId).map((r) => ({ ...r })),
      lastMessage,
      lastError,
    };
  }

  function publish(): void {
    ports.publish?.(snapshot());
  }

  async function refreshMonitors(opts?: { rebind?: boolean }): Promise<O12ActionResult & { monitors?: WindowO15Monitor[] }> {
    const out = await ports.bridge.monitors().catch(() => ({ status: "error" as const, message: "Daftar monitor gagal dibaca" }));
    if (out.status !== "ok") {
      return { ...gagal(out.message, "none"), monitors: monitors.map((m) => ({ ...m })) };
    }
    monitors = out.value.monitors.map((m) => ({ ...m }));
    primary = out.value.primary;
    const screens = monitors.map((m) => m.id);
    const rec = reconcileMonitorsO12(ports.getLayout(), area(), screens, typeof window !== "undefined" ? window.devicePixelRatio : undefined);
    if (rec.changed) ports.setLayout(rec.layout, { history: false });
    // Monitor yang dilepas: jendela dipindah ke fallback (bukan dibiarkan di luar layar).
    let dipindah = 0;
    let gagalPindah = 0;
    if (opts?.rebind !== false) {
      for (const r of records.values()) {
        // Jendela yang sedang menutup tidak boleh dipindah: host menolak dan
        // permintaan tutupnya bisa terganggu.
        if (r.phase === "close-requested") continue;
        // Monitor tidak diketahui (mis. catatan lama) bukan alasan memindah
        // jendela: hanya monitor yang benar-benar HILANG dari daftar.
        if (!r.monitorId || screens.includes(r.monitorId)) continue;
        const pick = pickMonitorO12(monitors, r.monitorId);
        if (!pick.id) continue;
        const moved = await ports.bridge.detach(r.projectId, r.label, pick.id).catch(() => ({ status: "error" as const, message: "Perintah pindah monitor gagal dijalankan" }));
        if (moved.status === "ok") {
          r.monitorId = moved.value.monitorId ?? pick.id;
          dipindah++;
        } else {
          gagalPindah++;
          notify("error", `Gagal memindahkan jendela '${r.label}': ${moved.message}`);
        }
      }
    }
    // Catatan lokal diselaraskan dengan jendela nyata di shell: setelah reload
    // menu kembali menawarkan fokus (bukan membuka jendela duplikat).
    await reconcileRecords();
    publish();
    return {
      ok: true,
      message: dipindah
        ? `${screens.length} monitor terbaca; ${dipindah} jendela dipindah ke monitor yang tersedia.`
        : gagalPindah
          ? `${screens.length} monitor terbaca; ${gagalPindah} jendela gagal dipindah (lihat pesan galat).`
          : `${screens.length} monitor terbaca; tidak ada jendela yang perlu dipindah.`,
      monitors: monitors.map((m) => ({ ...m })),
    };
  }

  async function ensureMonitors(): Promise<boolean> {
    if (monitors.length) return true;
    const r = await refreshMonitors({ rebind: false });
    return r.ok;
  }

  async function openNative(kind: "sheet" | "panel", targetId: string, opts?: { monitorId?: string }): Promise<O12ActionResult> {
    const p = ports.getProject();
    if (!p) return gagal("Tidak ada proyek terbuka");
    if (disposed) return gagal("Sesi jendela sudah ditutup");
    if (!ports.bridge.available()) return gagal("Jendela OS independen hanya tersedia pada aplikasi desktop", "none");
    // Fokus ulang tanpa duplikat: target yang sudah punya jendela tidak dibuka lagi.
    const existing = await focusExisting(kind, targetId);
    if (existing) return existing;
    await ensureMonitors();
    if (!monitors.length) return gagal("Tidak ada monitor yang terbaca — jendela tidak dapat ditempatkan", "none");
    const wanted = opts?.monitorId ?? preferred.get(targetKey(p.id, kind, targetId)) ?? null;
    const pick = pickMonitorO12(monitors, wanted);
    if (!pick.id) return gagal("Tidak ada monitor yang terbaca", "none");
    const title = kind === "sheet" ? listSheets(p).find((s) => s.node.id === targetId)?.node.name : undefined;
    const out = await ports.bridge
      .open({ projectId: p.id, kind, targetId, title, monitorId: pick.id })
      .catch(() => ({ status: "error" as const, message: "Perintah buka jendela gagal dijalankan" }));
    if (out.status !== "ok") return gagal(out.message, "none");
    const rec: WindowO12Record = {
      label: out.value.label,
      projectId: p.id,
      kind,
      targetId,
      monitorId: out.value.monitorId ?? pick.id,
      phase: "open",
      token: null,
      reason: null,
    };
    // Satu target satu catatan: label lama (mis. dari sesi sebelumnya) tidak ditinggalkan.
    for (const [label, r] of [...records]) {
      if (label !== rec.label && r.projectId === p.id && r.kind === kind && r.targetId === targetId) records.delete(label);
    }
    records.set(rec.label, rec);
    if (pick.id) preferred.set(targetKey(p.id, kind, targetId), pick.id);
    publish();
    return {
      ok: true,
      message: out.value.reused
        ? `Jendela '${targetId}' sudah terbuka dan difokuskan ulang.`
        : pick.fallback
          ? `Jendela '${targetId}' dibuka (${pick.reason}).`
          : `Jendela '${targetId}' dibuka di monitor '${pick.id}'.`,
      label: rec.label,
      monitorId: rec.monitorId,
      fallbackMonitor: pick.fallback,
    };
  }

  function handleClosed(closed: WindowO15Closed): void {
    const rec = records.get(closed.label);
    if (!rec) return; // event jendela lain / sudah dibersihkan
    records.delete(closed.label);
    const p = ports.getProject();
    const sameProject = !!p && p.id === rec.projectId;
    // "project-teardown" bukan ajakan kembali: proyeknya sudah ditutup/diganti.
    const kembali = closed.reason === "return" || closed.reason === "forced" || closed.reason === "destroyed";
    if (closed.reason === "project-teardown") {
      notify("info", `Jendela '${closed.label}' ditutup karena proyeknya ditutup.`);
    } else if (kembali && rec.kind === "panel") {
      if (sameProject) {
        const r = reattachPanelO12(ports.getLayout(), rec.targetId, area());
        if (r.changed) {
          ports.setLayout(r.layout, { history: false });
          notify("info", `Panel '${rec.targetId}' dikembalikan ke jendela utama.`);
        } else if ((r.reason ?? "").includes("sudah terbuka")) {
          notify("info", `Panel '${rec.targetId}' sudah berada di jendela utama.`);
        } else {
          // Jangan klaim berhasil bila docking menolak: panel bisa hilang tanpa jejak.
          notify("error", `Panel '${rec.targetId}' tidak dapat dikembalikan: ${r.reason ?? "docking menolak"}.`);
        }
      } else {
        notify("info", `Panel '${rec.targetId}' tidak dikembalikan karena proyek aktif sudah berganti.`);
      }
    } else if (kembali && rec.kind === "sheet") {
      const aktif = p ? (p.multiRab?.activeId ?? p.id) : null;
      const masihAda = !!p && listSheets(p).some((s) => s.node.id === rec.targetId);
      if (!sameProject || !p || !masihAda) {
        notify("info", `Sheet '${rec.targetId}' ditutup; tidak dipindah karena proyek/sheet tidak lagi tersedia di jendela ini.`);
      } else if (ports.hasActiveDraft?.()) {
        // Draf sel yang belum dikonfirmasi TIDAK dibuang: jangan ganti sheet di bawahnya.
        notify("info", `Sheet '${rec.targetId}' dikembalikan, tetapi draf edit di jendela utama dipertahankan; sheet aktif tidak dipindah otomatis.`);
      } else if (aktif !== rec.targetId && ports.switchSheet && ports.applyProject) {
        try {
          const next = ports.switchSheet(p, rec.targetId);
          if (next && next !== p && ports.applyProject(next, "Kembalikan sheet dari jendela")) {
            notify("info", `Sheet '${rec.targetId}' dikembalikan.`);
          } else {
            notify("error", `Sheet '${rec.targetId}' tidak diterapkan ke jendela utama.`);
          }
        } catch (e) {
          notify("error", `Sheet '${rec.targetId}' tidak dapat diaktifkan: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else if (aktif !== rec.targetId) {
        notify("error", `Sheet '${rec.targetId}' ditutup, tetapi jalur aktivasi sheet tidak tersedia di jendela ini.`);
      } else {
        notify("info", `Sheet '${rec.targetId}' dikembalikan.`);
      }
    } else {
      notify("info", `Jendela '${closed.label}' ditutup.`);
    }
    publish();
  }

  return {
    async bootstrap(search) {
      const res = bootstrapO12(search, (id) => {
        const p = ports.lookupProject(id);
        if (!p) return null;
        return {
          multi: !!p.multiRab,
          activeSheetId: p.multiRab?.activeId ?? p.id,
          sheetIds: listSheets(p).map((s) => s.node.id),
          panelIds: ports.panelIds(),
        };
      });
      if (res.mode !== "child") return res;
      if (!ports.bridge.available()) return { ...res, applied: false };
      const sebelum = ports.getProject();
      // Berpindah proyek/sheet/panel di bawah draf edit akan membuang draf:
      // tolak sebelum proyek/panel mana pun disentuh (termasuk openProject).
      const perluGanti =
        !sebelum ||
        sebelum.id !== res.target.projectId ||
        res.target.kind === "panel" ||
        !res.isActiveSheet;
      if (perluGanti && ports.hasActiveDraft?.()) {
        const apa = res.target.kind === "sheet" ? `sheet '${res.target.targetId}'` : `panel '${res.target.targetId}'`;
        return { mode: "invalid", message: `Draf edit aktif di jendela ini; simpan atau batalkan sebelum membuka ${apa}.` };
      }
      if (sebelum && sebelum.id !== res.target.projectId && !ports.openProject) {
        return { mode: "invalid", message: `Tidak dapat berpindah ke proyek '${res.target.projectId}' di jendela ini.` };
      }
      ports.openProject?.(res.target.projectId);
      if (res.target.kind === "sheet") {
        if (!res.isActiveSheet) {
          if (ports.hasActiveDraft?.()) {
            if (sebelum && sebelum.id !== res.target.projectId) ports.openProject?.(sebelum.id);
            return { mode: "invalid", message: `Draf edit aktif di jendela ini; simpan atau batalkan sebelum membuka sheet '${res.target.targetId}'.` };
          }
          const p = ports.lookupProject(res.target.projectId);
          let next: Project | null = null;
          try {
            next = p && ports.switchSheet ? ports.switchSheet(p, res.target.targetId) : null;
          } catch {
            next = null;
          }
          if (!next || !ports.applyProject?.(next, "Navigasi jendela O15")) {
            // Jangan tinggalkan proyek lain aktif bila target gagal diaktifkan.
            if (sebelum && sebelum.id !== res.target.projectId) ports.openProject?.(sebelum.id);
            return { mode: "invalid", message: `Sheet '${res.target.targetId}' tidak dapat diaktifkan di jendela ini.` };
          }
        }
        // Sheet aktif saja tidak cukup: pastikan panel RAB benar-benar tampil di jendela anak.
        ports.showTarget?.(res.target);
      } else {
        if (ports.hasActiveDraft?.()) {
          if (sebelum && sebelum.id !== res.target.projectId) ports.openProject?.(sebelum.id);
          return { mode: "invalid", message: `Draf edit aktif di jendela ini; simpan atau batalkan sebelum membuka panel '${res.target.targetId}'.` };
        }
        ports.openPanel?.(res.target.targetId);
      }
      return { ...res, applied: true };
    },

    refreshMonitors,

    async openSheet(sheetId, opts) {
      const p = ports.getProject();
      if (!p) return gagal("Tidak ada proyek terbuka");
      if (!listSheets(p).some((s) => s.node.id === sheetId)) return gagal(`Sheet '${sheetId}' tidak ada di proyek ini`);
      return openNative("sheet", sheetId, opts);
    },

    async openPanel(panelId, opts) {
      if (!ports.panelIds().includes(panelId)) return gagal(`Panel '${panelId}' tidak terdaftar`);
      // Melepas panel meng-unmount isinya: draf edit yang belum dikonfirmasi
      // tidak boleh hilang karena pindah jendela.
      if (ports.hasActiveDraft?.()) {
        return gagal(`Panel '${panelId}' tidak dilepas: ada draf edit yang belum dikonfirmasi. Simpan atau batalkan draf dulu.`);
      }
      // Sudah punya jendela OS? Fokus jendela itu; jangan buka jendela kedua dan
      // jangan biarkan salinan panel yang sama tetap di layout.
      const focused = await focusExisting("panel", panelId);
      if (focused) {
        const det = detachPanelO12(ports.getLayout(), panelId, area());
        if (det.changed) ports.setLayout(det.layout, { history: false });
        return focused;
      }
      const det = detachPanelO12(ports.getLayout(), panelId, area());
      if (!det.changed) {
        // Catatan sesi bisa hilang setelah reload; tanyakan dulu ke shell apakah
        // jendela untuk panel ini masih ada agar tidak membuka jendela duplikat.
        await reconcileRecords();
        const retry = await focusExisting("panel", panelId);
        if (retry) return retry;
        return gagal(det.reason ?? `Panel '${panelId}' tidak dapat dilepas`);
      }
      const res = await openNative("panel", panelId, opts);
      if (!res.ok) return res; // layout belum diubah: jendela gagal dibuka
      ports.setLayout(det.layout, { history: false });
      publish();
      return res;
    },

    async splitSheets(a, b, opts) {
      const p = ports.getProject();
      if (!p) return gagal("Tidak ada proyek terbuka");
      if (a === b) return gagal("Pilih dua sheet yang berbeda");
      const ids = listSheets(p).map((s) => s.node.id);
      if (!ids.includes(a) || !ids.includes(b)) return gagal("Sheet tidak ditemukan di proyek ini");
      if (!ports.bridge.available()) return gagal("Jendela OS independen tidak tersedia; gunakan perbandingan dua sheet di Navigator Proyek.", "compare");
      const active = p.multiRab?.activeId ?? p.id;
      const pindah = active !== a;
      if (pindah) {
        // Mengaktifkan sheet lain di bawah draf edit = draf hilang: tolak dulu,
        // minta pengguna menyimpan/membatalkan seperti jalur kembali jendela.
        if (ports.hasActiveDraft?.()) {
          return gagal(`Sheet '${a}' tidak diaktifkan: ada draf edit yang belum dikonfirmasi. Simpan atau batalkan draf dulu.`);
        }
        const next = ports.switchSheet?.(p, a);
        if (!next || !ports.applyProject?.(next, "Pisah sheet: aktifkan di jendela utama")) {
          return gagal(`Sheet '${a}' tidak dapat diaktifkan di jendela utama`);
        }
      }
      const res = await openNative("sheet", b, opts);
      if (res.ok) {
        publish();
        return { ...res, message: `Split: '${a}' di jendela utama, '${b}' di jendela kedua. ${res.message}` };
      }
      if (pindah) {
        // Gagal membuka jendela kedua tidak boleh meninggalkan sheet utama
        // berpindah tanpa jendela pasangannya.
        const cur = ports.getProject();
        try {
          const back = cur ? ports.switchSheet?.(cur, active) : null;
          if (back && back !== cur) ports.applyProject?.(back, "Pisah sheet gagal: kembalikan sheet utama");
        } catch (e) {
          notify("error", `Split gagal dan sheet utama tidak dapat dikembalikan: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      return res;
    },

    async moveToMonitor(label, monitorId) {
      const rec = records.get(label);
      if (!rec) return gagal(`Jendela '${label}' tidak dikenal di sesi ini`);
      const mon = await refreshMonitors({ rebind: false });
      if (!mon.ok) return mon;
      const pick = pickMonitorO12(monitors, monitorId);
      if (!pick.id) return gagal("Tidak ada monitor yang terbaca");
      const out = await ports.bridge.detach(rec.projectId, label, pick.id).catch(() => ({ status: "error" as const, message: "Perintah pindah monitor gagal dijalankan" }));
      if (out.status !== "ok") return gagal(out.message);
      rec.monitorId = out.value.monitorId ?? pick.id;
      preferred.set(targetKey(rec.projectId, rec.kind, rec.targetId), pick.id);
      publish();
      return {
        ok: true,
        message: pick.fallback ? `${pick.reason}; jendela dipindah ke '${pick.id}'.` : `Jendela dipindah ke monitor '${pick.id}'.`,
        label,
        monitorId: rec.monitorId,
        fallbackMonitor: pick.fallback,
      };
    },

    async reattach(label) {
      const rec = records.get(label);
      if (!rec) return gagal(`Jendela '${label}' tidak dikenal di sesi ini`);
      const out = await ports.bridge.requestClose(rec.projectId, label, "return").catch(() => ({ status: "error" as const, message: "Perintah kembali jendela gagal dijalankan" }));
      if (out.status !== "ok") return gagal(out.message);
      rec.phase = "close-requested";
      rec.token = out.value.token;
      rec.reason = "return";
      publish();
      return { ok: true, message: `Permintaan kembali dikirim untuk '${label}'; panel dikembalikan setelah jendela ditutup.`, label };
    },

    async focus(label) {
      const rec = records.get(label);
      if (!rec) return gagal(`Jendela '${label}' tidak dikenal di sesi ini`);
      const out = await ports.bridge.focus(rec.projectId, label).catch(() => ({ status: "error" as const, message: "Perintah fokus jendela gagal dijalankan" }));
      if (out.status === "ok") return { ok: true, message: `Jendela '${label}' difokuskan.`, label };
      // Hanya buang catatan bila shell benar-benar menyatakan jendelanya tidak ada.
      // Galat IPC sementara tidak boleh menghapus catatan (jendela bisa jadi
      // dibuka dua kali atau panel kehilangan pemiliknya).
      if (out.status === "error") {
        const list = await ports.bridge.list(rec.projectId).catch(() => null);
        if (list && list.status === "ok" && !list.value.some((r) => r.label === label)) {
          records.delete(label);
          publish();
        }
      }
      return gagal(out.message);
    },

    async closeWindow(label) {
      const rec = records.get(label);
      if (!rec) return gagal(`Jendela '${label}' tidak dikenal di sesi ini`);
      const out = await ports.bridge.requestClose(rec.projectId, label, "close").catch(() => ({ status: "error" as const, message: "Perintah tutup jendela gagal dijalankan" }));
      if (out.status !== "ok") return gagal(out.message);
      rec.phase = "close-requested";
      rec.token = out.value.token;
      rec.reason = "close";
      publish();
      return { ok: true, message: `Permintaan tutup dikirim untuk '${label}'.`, label };
    },

    async cancelClose(label) {
      if (closing.has(label)) return gagal(`Tutup jendela '${label}' sedang diproses; tunggu hasilnya`);
      const rec = records.get(label);
      if (!rec) return gagal(`Jendela '${label}' tidak dikenal di sesi ini`);
      if (rec.phase !== "close-requested" || rec.token === null) {
        return gagal(`Jendela '${label}' tidak sedang menunggu konfirmasi tutup`);
      }
      const out = await ports.bridge.cancelClose(rec.projectId, label, rec.token).catch(() => ({ status: "error" as const, message: "Perintah batal tutup gagal dijalankan" }));
      if (out.status !== "ok") {
        // Token lokal bisa basi: selaraskan dengan shell sebelum menyerah.
        await reconcileRecords(rec.projectId);
        publish();
        return gagal(out.message);
      }
      rec.phase = "open";
      rec.token = null;
      rec.reason = null;
      publish();
      return { ok: true, message: `Permintaan tutup '${label}' dibatalkan; jendela tetap terbuka.`, label };
    },

    async closeProject(projectId) {
      const pid = projectId ?? ports.getProject()?.id;
      if (!pid) return gagal("Tidak ada proyek untuk ditutup");
      // Jangan pernah membuang draf: bila proyek ini masih aktif dan kotor,
      // simpan dulu lewat jalur O11. Gagal simpan = teardown dibatalkan, bukan
      // jendela dihancurkan diam-diam.
      const aktif = ports.getProject()?.id === pid;
      const adaCatatan = [...records.values()].some((r) => r.projectId === pid);
      const menungguTutup = [...records.values()].some((r) => r.projectId === pid && r.phase === "close-requested");
      if (menungguTutup) {
        // Jendela yang sedang menyimpan/menunggu konfirmasi tidak boleh
        // dihancurkan dari bawahnya: drafnya bisa belum selesai ditulis.
        const pesan = `Ada jendela proyek '${pid}' yang sedang menutup; selesaikan atau batalkan dulu sebelum menutup proyek.`;
        notify("error", pesan);
        return gagal(pesan);
      }
      if (adaCatatan && !aktif && !ports.flushProject) {
        // Tanpa jalur simpan proyek lain, menghancurkan jendelanya = draf bisa
        // hilang tanpa pernah terverifikasi. Minta pengguna kembali dulu.
        const pesan = `Proyek '${pid}' bukan proyek aktif dan jalur simpan proyek lain tidak tersedia; jendelanya tidak ditutup agar draf tidak hilang.`;
        notify("error", pesan);
        return gagal(pesan);
      }
      if (adaCatatan && aktif && (ports.hasActiveDraft?.() ?? false)) {
        const pesan = "Ada draf edit yang belum dikonfirmasi; simpan atau batalkan draf sebelum menutup jendela proyek.";
        notify("error", pesan);
        return gagal(pesan);
      }
      let kotor = true;
      try {
        kotor = !ports.isDirty || ports.isDirty();
      } catch {
        // Status kotor yang gagal dibaca diperlakukan sebagai kotor.
        kotor = true;
      }
      const perluSimpan = ports.flushProject ? true : aktif && kotor;
      if (perluSimpan) {
        let simpan: { ok: boolean; message: string } = { ok: false, message: "Penyimpanan tidak dijalankan" };
        try {
          simpan = ports.flushProject ? await ports.flushProject(pid) : await ports.flush();
        } catch (e) {
          simpan = { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
        if (!simpan.ok) {
          const pesan = `Penyimpanan gagal: ${simpan.message}. Jendela proyek tidak ditutup agar draf tidak hilang.`;
          notify("error", pesan);
          return gagal(pesan);
        }
      }
      // Proyek bisa kembali aktif selama penyimpanan berjalan (pengguna berpindah
      // lagi): jangan hancurkan jendela barunya dari bawah.
      if (!aktif && ports.getProject()?.id === pid) {
        return gagal(`Proyek '${pid}' kembali aktif; penutupan jendela lamanya dibatalkan.`);
      }
      // Potret catatan sebelum IPC: jendela yang dibuka selama teardown berjalan
      // tidak boleh ikut terhapus dari catatan (draftnya masih hidup).
      const awal = new Map([...records].filter(([, r]) => r.projectId === pid));
      const out = await ports.bridge.closeProject(pid).catch(() => ({ status: "error" as const, message: "Perintah tutup proyek gagal dijalankan" }));
      if (out.status !== "ok") return gagal(out.message);
      for (const [label, rec] of awal) if (records.get(label) === rec) records.delete(label);
      publish();
      return { ok: true, message: `${out.value.closed} jendela proyek ditutup.` };
    },

    onClosed: handleClosed,

    async onCloseRequested(ticket) {
      let rec = records.get(ticket.label);
      // Jendela anak menangani tiket untuk dirinya sendiri (tidak punya record pembuka).
      const projectId = rec?.projectId ?? (ports.selfLabel === ticket.label ? ports.getProject()?.id ?? null : null);
      if (!projectId) return gagal(`Tiket tutup untuk jendela asing '${ticket.label}' diabaikan`);
      // Dua tiket untuk jendela yang sama (klik ganda / event ulang) tidak boleh
      // menyimpan dan mengonfirmasi dua kali.
      if (closing.has(ticket.label)) return gagal(`Tutup jendela '${ticket.label}' sedang diproses; tunggu hasilnya`);
      closing.add(ticket.label);
      try {
        if (rec && rec.token !== null && rec.token !== ticket.token) {
          // Token lokal bisa basi (tiket lebih baru dari catatan). Selaraskan dulu
          // dengan shell; jangan pernah membatalkan tiket yang mungkin justru
          // permintaan sah terbaru.
          await reconcileRecords(projectId);
          rec = records.get(ticket.label);
          if (rec && rec.token !== null && rec.token !== ticket.token) {
            const why = `Tiket tutup '${ticket.label}' (token ${ticket.token}) bukan permintaan terakhir (token ${rec.token}); diabaikan`;
            notify("error", why);
            return gagal(why);
          }
        }
        let perluSimpan = true;
        try {
          perluSimpan = !ports.isDirty || ports.isDirty();
        } catch {
          // Status kotor yang gagal dibaca diperlakukan sebagai kotor: simpan dulu.
          perluSimpan = true;
        }
        // Pemilik draf menentukan siapa yang tiket ini lindungi:
        // - Tiket untuk jendela ini sendiri (anak yang sedang menutup):
        //   draf di jendela ini belum aman -> tutup wajib dibatalkan dan
        //   jendela tetap terbuka.
        // - Tiket untuk jendela anak yang dibuka sesi ini (label ada di
        //   records dan bukan label sendiri): hasActiveDraft() adalah draf
        //   INDUK di jendela ini. Draf induk tidak boleh menghalangi
        //   penutupan anak (anak tetap disimpan lalu dikonfirmasi di
        //   bawah), dan tidak boleh hilang: ia hanya melarang penggantian
        //   sheet aktif induk, yang dijaga handleClosed setelah tutup.
        // Tanpa label sendiri, catatan records adalah satu-satunya tanda
        // bahwa tiket ini milik jendela anak dari sesi ini.
        const tiketSendiri = ports.selfLabel ? ports.selfLabel === ticket.label : !rec;
        const drafJendelaTiketTidakAman = (): boolean => {
          if (!tiketSendiri) return false;
          try {
            return ports.hasActiveDraft?.() ?? false;
          } catch {
            // Status draf yang gagal dibaca diperlakukan belum aman: lebih
            // baik membatalkan tutup daripada mengonfirmasi lalu draf hilang.
            return true;
          }
        };
        // "return" menutup jendela anak lewat jalur yang sama dengan "close":
        // draf edit di jendela pemilik tiket akan hilang bila tutup tetap
        // dikonfirmasi.
        const step = await stepCloseO12(ticket, {
          flush: () => {
            // Draf edit sel hidup di UI, bukan proyek: flush proyek tidak
            // menyimpannya. Menutup jendela di bawah draf = draf hilang.
            if (drafJendelaTiketTidakAman()) {
              return { ok: false, message: "Ada draf edit yang belum dikonfirmasi; simpan atau batalkan draf sebelum menutup jendela" };
            }
            // Tiket bisa milik jendela proyek lain setelah proyek aktif berganti:
            // simpan proyek tiket itu bila port tersedia, bukan proyek aktif.
            if (ports.flushProject) return ports.flushProject(projectId);
            const aktifId = ports.getProject()?.id ?? null;
            if (aktifId !== projectId) {
              return { ok: false, message: `Proyek tiket '${projectId}' bukan proyek aktif '${aktifId ?? "-"}'; draf tidak disimpan dari jendela ini` };
            }
            if (!perluSimpan) return { ok: true, message: "Tidak ada perubahan" };
            return ports.flush();
          },
          confirm: () => {
            // Draf bisa muncul selama flush asinkron berjalan: periksa
            // sekali lagi pada saat konfirmasi, bukan hanya potret sebelum
            // simpan. stepCloseO12 membatalkan tiket bila port ini melempar.
            if (drafJendelaTiketTidakAman()) {
              throw new Error("Ada draf edit yang belum dikonfirmasi; simpan atau batalkan draf sebelum menutup jendela");
            }
          },
          cancel: async (reason) => {
            const cur = records.get(ticket.label);
            const c = await ports.bridge.cancelClose(projectId, ticket.label, ticket.token).catch((e: unknown) => ({
              status: "error" as const,
              message: e instanceof Error ? e.message : String(e),
            }));
            // Permintaan ini benar-benar dibatalkan: jendela kembali terbuka dan
            // token lama tidak boleh menghalangi permintaan berikutnya. Bila
            // pembatalan gagal, fase lokal tetap "menunggu" agar bisa dicoba lagi.
            if (c.status === "ok" && cur && cur.token === ticket.token) {
              cur.phase = "open";
              cur.token = null;
              cur.reason = null;
              publish();
            }
            notify("error", `Tutup jendela dibatalkan. ${reason}${c.status !== "ok" ? ` (batal gagal: ${c.message})` : ""}`);
          },
        });
        if (step.kind === "cancel") return gagal(step.reason);
        const out = await ports.bridge.confirmClose(projectId, ticket.label, ticket.token).catch((e: unknown) => ({
          status: "error" as const,
          message: e instanceof Error ? e.message : String(e),
        }));
        if (out.status !== "ok") {
          notify("error", `Konfirmasi tutup gagal: ${out.message}`);
          // Selaraskan fase lokal dengan shell agar jendela tidak terkunci di
          // "menunggu konfirmasi" tanpa aksi yang tersedia.
          await reconcileRecords(projectId);
          publish();
          return gagal(out.message);
        }
        handleClosed(out.value);
        return { ok: true, message: `Jendela '${ticket.label}' ditutup dengan aman.`, label: ticket.label };
      } finally {
        closing.delete(ticket.label);
      }
    },

    records: () => [...records.values()].map((r) => ({ ...r })),
    snapshot,
    dispose() {
      disposed = true;
      records.clear();
      preferred.clear();
      closing.clear();
    },
  };
}

// ---------- sesi produksi (lazy) ----------

let singleton: WindowO12Session | null = null;

function areaDariDokumen(): Area {
  const el = typeof document !== "undefined" ? document.getElementById("dock-area") : null;
  return el ? { w: el.clientWidth, h: el.clientHeight } : { w: 1200, h: 600 };
}

/**
 * Port produksi nyata: layout store, project store, dan jalur simpan O11.
 * Modul ini tidak menulis penyimpanan proyek sendiri; flush hanya memanggil
 * saveProjectDesktop / saveProjectNow milik O11.
 */
function produksiPorts(): WindowO12Ports {
  return {
    bridge: windowO15,
    getLayout: () => {
      const s = layoutStore.get();
      return s.live[s.ws];
    },
    setLayout: (next, opts) => apply(() => next, opts?.history ?? false),
    lookupProject: (id) => projectStore.get().projects[id] ?? null,
    getProject,
    selfLabel: labelJendelaSendiri(),
    openProject,
    switchSheet,
    applyProject: (p, label) => mutateMulti(label, () => p),
    openPanel,
    showTarget: (target) => {
      // Sheet ditampilkan lewat panel RAB; panel target sudah dibuka di bootstrap.
      if (target.kind === "sheet") openPanel("doc.rab");
    },
    // Draf belum aman di jendela ini: edit sel UI yang belum dikonfirmasi,
    // atau pekerjaan sinkron O16 jendela ini yang masih pending/terparkir
    // (belum ACK / kalah konflik) untuk proyek aktifnya. Keduanya milik
    // jendela ini, sehingga hanya menghalangi operasi jendela ini sendiri.
    hasActiveDraft: () =>
      getUi(pkey("edit"), null) !== null || hasUnsafeSyncO12(getProject()?.id ?? null),
    panelIds: () => PANELS.map((p) => p.id),
    area: areaDariDokumen,
    flush: async () => {
      if (!getProject()) return { ok: true, message: "Tidak ada proyek" };
      if (isDesktop()) {
        const r = await saveProjectDesktop();
        return { ok: r.status === "ok", message: r.message };
      }
      return saveProjectNowLocked();
    },
    isDirty: () => {
      const s = projectStore.get();
      return s.activeId ? (s.dirty[s.activeId] ?? 0) > 0 : false;
    },
    notify: (_kind, text) => toast(text),
    publish: publishToStore,
  };
}

/** Label jendela WebView2 saat ini bila runtime menyediakannya (desktop). */
export function labelJendelaSendiri(): string | undefined {
  try {
    const t = (window as unknown as { __TAURI__?: { window?: { getCurrentWindow?: () => { label?: string } } } }).__TAURI__;
    return t?.window?.getCurrentWindow?.()?.label;
  } catch {
    return undefined;
  }
}

export function getWindowO12(): WindowO12Session {
  if (singleton) return singleton;
  singleton = createWindowO12(produksiPorts());
  return singleton;
}

