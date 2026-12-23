"use client";
// R2 · Panel Lisensi: status trial/lifetime yang mudah dipahami, impor berkas
// lisensi bertanda tangan (offline), hapus lisensi, dan penjelasan batas waktu.
import { useRef, useState } from "react";
import { BadgeCheck, Clock3, FileKey2, ShieldAlert, ShieldCheck, Trash2, Upload } from "lucide-react";
import { isDesktop, pickProjectFile, readProjectFile } from "@/adapters/desktop";
import { LICENSE_PUBLIC_KEYS } from "@/domain/license/keys";
import { formatDateTime, formatDuration, statusView } from "@/domain/license/messages";
import { buildActivationRequest } from "@/domain/license/request";
import { TRIAL_DAYS } from "@/domain/license/types";
import { importLicenseText, removeLicense, useLicense } from "@/state/license";
import { openDialog, toast } from "@/state/app";
import type { PanelProps } from "./common";
import "./Lisensi.css";

export function LisensiPanel(_props: PanelProps) {
  const snap = useLicense();
  const loading = snap.checkedAt === 0;
  const view = loading
    ? { tone: "info" as const, badge: "Memuat", headline: "Memuat status lisensi…", detail: "Status dibaca dari perangkat ini; tidak ada koneksi jaringan yang dipakai." }
    : statusView(snap);
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<HTMLTextAreaElement>(null);
  const trial = snap.trial;
  const license = snap.license;
  const requestText = loading ? "" : buildActivationRequest(snap, snap.checkedAt);

  async function copyRequest() {
    const text = requestRef.current?.value ?? requestText;
    try {
      await navigator.clipboard.writeText(text);
      toast("Permintaan aktivasi disalin ke clipboard");
    } catch {
      requestRef.current?.focus();
      requestRef.current?.select();
      toast("Clipboard tidak tersedia — teks dipilih, salin manual dengan Ctrl+C");
    }
  }

  async function submitText(text: string, name: string) {
    setBusy(true);
    setLastError(null);
    try {
      const out = await importLicenseText(text, name);
      if (!out) {
        setLastError("Layanan lisensi belum siap di lingkungan ini.");
        return;
      }
      if (out.ok) {
        toast(`Lisensi ${out.license.licenseId} aktif — berlaku tanpa batas waktu`);
      } else {
        setLastError(out.message);
        toast(`Impor lisensi gagal: ${out.message}`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function pickLicense() {
    setLastError(null);
    if (!isDesktop()) {
      fileRef.current?.click();
      return;
    }
    const picked = await pickProjectFile("open");
    if (picked.status === "cancelled") return;
    if (picked.status !== "ok") {
      setLastError(picked.message);
      return;
    }
    const read = await readProjectFile(picked.path);
    if (read.status !== "ok") {
      setLastError(read.message);
      return;
    }
    await submitText(read.content, picked.path.split(/[\\/]/).pop() ?? "lisensi.trlic.json");
  }

  function confirmRemove() {
    openDialog({
      title: "Hapus Lisensi",
      message:
        "Lisensi lifetime dihapus dari pemasangan ini dan status kembali mengikuti masa uji. Data proyek, cadangan dan berkas lisensi asli di disk TIDAK dihapus. Lanjutkan?",
      danger: true,
      okLabel: "Hapus Lisensi",
      onOk: () => {
        const out = removeLicense();
        toast(out ? "Lisensi dihapus dari aplikasi ini" : "Layanan lisensi belum siap");
      },
    });
  }

  return (
    <div className="lic-panel" data-license-state={snap.state}>
      <div className={`lic-hero ${view.tone}`} data-lic="status">
        <div className="lic-hero-ico">{snap.state === "licensed" ? <ShieldCheck /> : snap.state === "trial-unknown" ? <ShieldAlert /> : <Clock3 />}</div>
        <div className="lic-hero-text">
          <div className="lic-badge">{view.badge}</div>
          <h3>{view.headline}</h3>
          <p>{view.detail}</p>
        </div>
      </div>

      {trial && (
        <section className="lic-card" data-lic="trial">
          <h4>Masa uji coba</h4>
          <dl>
            <dt>Mulai</dt>
            <dd>{formatDateTime(trial.firstRunAt)}</dd>
            <dt>Berakhir</dt>
            <dd>{formatDateTime(trial.endsAt)}</dd>
            <dt>Sisa waktu</dt>
            <dd>{trial.expired ? "Telah berakhir" : formatDuration(trial.remainingMs)}</dd>
            <dt>Hitungan peluncuran</dt>
            <dd>{trial.launches}×</dd>
          </dl>
          <p className="lic-note">
            Masa uji {TRIAL_DAYS} hari dihitung 24 jam penuh dari saat aplikasi pertama dijalankan, bukan hari kalender.
            Waktu tertinggi yang pernah terlihat disimpan agar jam yang dimundurkan tidak memperpanjang masa uji.
          </p>
        </section>
      )}

      {license && (
        <section className="lic-card" data-lic="license">
          <h4>Lisensi terpasang</h4>
          <dl>
            <dt>ID lisensi</dt>
            <dd>{license.licenseId}</dd>
            <dt>Jenis</dt>
            <dd>Lifetime (tanpa batas waktu)</dd>
            {license.seats !== null && (
              <>
                <dt>Seat</dt>
                <dd>{license.seats} (penegakan jumlah perangkat menunggu keputusan pemilik)</dd>
              </>
            )}
            {license.customer?.organization && (
              <>
                <dt>Organisasi</dt>
                <dd>{license.customer.organization}</dd>
              </>
            )}
            {license.customer?.name && (
              <>
                <dt>Nama</dt>
                <dd>{license.customer.name}</dd>
              </>
            )}
            <dt>Diterbitkan</dt>
            <dd>{formatDateTime(Date.parse(license.issuedAt))}</dd>
            <dt>Diimpor</dt>
            <dd>{formatDateTime(license.importedAt)}{license.sourceName ? ` · ${license.sourceName}` : ""}</dd>
          </dl>
          <button type="button" className="btn sm" data-lic="remove" onClick={confirmRemove}>
            <Trash2 /> Hapus lisensi dari aplikasi ini
          </button>
        </section>
      )}

      <section className="lic-card" data-lic="import">
        <h4>Aktivasi offline</h4>
        <p className="lic-note">
          Berkas lisensi (<code>*.trlic.json</code>) adalah berkas JSON bertanda tangan yang diterbitkan penerbit resmi.
          Impor dilakukan tanpa internet; tanda tangan diverifikasi secara lokal.
        </p>
        {Object.keys(LICENSE_PUBLIC_KEYS).length === 0 && (
          <p className="lic-note" data-lic="no-key">
            Build ini belum memuat kunci verifikasi lisensi produksi. Trial tetap berjalan; aktivasi lisensi asli
            memerlukan kunci publik dari penerbit resmi.
          </p>
        )}
        <div className="lic-actions">
          <button type="button" className="btn sm primary" data-lic="pick" disabled={busy} onClick={() => void pickLicense()}>
            <Upload /> {busy ? "Memeriksa…" : "Impor Berkas Lisensi…"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.trlic,application/json"
            hidden
            data-lic="file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void file.text().then((text) => submitText(text, file.name));
            }}
          />
        </div>
        {lastError && (
          <div className="lic-error" role="alert" data-lic="import-error">
            <ShieldAlert /> {lastError}
          </div>
        )}
      </section>

      {snap.problems.length > 0 && (
        <section className="lic-card" data-lic="problems">
          <h4>Catatan pemeriksaan</h4>
          <ul className="lic-problems">
            {snap.problems.map((p, i) => (
              <li key={`${p.code}-${i}`} className={p.severity} data-code={p.code}>
                {p.severity === "error" ? <ShieldAlert /> : p.severity === "warning" ? <ShieldAlert /> : <BadgeCheck />}
                <span>{p.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!loading && (
        <section className="lic-card" data-lic="request">
          <h4>Permintaan aktivasi</h4>
          <p className="lic-note">
            Kirim teks ini ke penerbit lisensi bila belum memiliki berkas lisensi. Isinya hanya identitas produk dan ID
            trial/lisensi — tanpa data proyek, nama pengguna, atau sidik jari perangkat.
          </p>
          <textarea
            ref={requestRef}
            className="lic-request"
            readOnly
            rows={9}
            value={requestText}
            aria-label="Teks permintaan aktivasi"
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="lic-actions">
            <button type="button" className="btn sm" data-lic="copy-request" onClick={() => void copyRequest()}>
              Salin Permintaan
            </button>
          </div>
        </section>
      )}

      <section className="lic-card" data-lic="limits">
        <h4>Batas jaminan waktu pada perangkat offline</h4>
        <p className="lic-note">
          Tanpa koneksi, aplikasi tidak dapat membuktikan waktu secara kriptografis. Pemeriksaan memakai jam sistem dan catatan
          waktu tertinggi yang tersimpan di perangkat ini; memundurkan jam tidak memperpanjang masa uji, tetapi menghapus data
          aplikasi atau mengubah jam ke depan dapat mengakhiri masa uji lebih cepat. Lisensi lifetime tidak bergantung waktu:
          impor ulang berkas yang sama kapan pun untuk memulihkan status.
        </p>
        <p className="lic-note">
          <FileKey2 /> Masalah lisensi tidak pernah menghapus atau mengunci proyek dan cadangan Anda. Bila status lisensi
          bermasalah, tetap simpan dan ekspor proyek seperti biasa, lalu hubungi dukungan dengan ID trial/lisensi di atas.
        </p>
      </section>
    </div>
  );
}
