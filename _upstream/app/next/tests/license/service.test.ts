// R2 · Uji layanan lisensi end-to-end pada level domain: pemasangan baru offline,
// restart, batas trial, aktivasi lifetime, berkas rusak, produk lain, instalasi
// ulang, pembaruan versi rekaman, perubahan jam, pemulihan cadangan, dan
// perlindungan data proyek pengguna.
import test from "node:test";
import assert from "node:assert/strict";
import { LICENSE_STORAGE_KEY, LicenseService, TRIAL_STORAGE_KEY, parseStoredLicense } from "../../src/domain/license/service";
import { backupKeyFor } from "../../src/domain/license/storage";
import { statusView } from "../../src/domain/license/messages";
import { buildActivationRequest, canonicalActivationRequest, parseActivationRequest } from "../../src/domain/license/request";
import { TRIAL_MS } from "../../src/domain/license/types";
import { bytesToBase64Url, utf8Bytes } from "../../src/domain/license/base64";
import { DAY, T0, fakeClock, licenseText, makeTestKey, memoryStorage, registryFor, testVerifier, trialIds, type MemoryStorage } from "./helper";

const key = makeTestKey();
const keys = registryFor(key);
const verifier = testVerifier(key);

function makeService(storage: MemoryStorage, clock: { now: () => number }, opts: { withVerifier?: boolean } = {}) {
  return new LicenseService({
    storage,
    now: clock.now,
    keys,
    verifier: opts.withVerifier === false ? null : verifier,
    trialId: trialIds(),
  });
}

async function boot(storage: MemoryStorage, clock: { now: () => number }, opts: { withVerifier?: boolean } = {}) {
  const svc = makeService(storage, clock, opts);
  const snap = await svc.init();
  return { svc, snap };
}

test("pemasangan baru tanpa jaringan: trial 14 hari dimulai dan disimpan", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.equal(snap.trial?.daysLeft, 14);
  assert.equal(snap.trial?.expired, false);
  assert.equal(snap.license, null);
  assert.equal(snap.problems.length, 0);
  assert.ok(storage.map.has(TRIAL_STORAGE_KEY), "rekaman trial harus tersimpan");
  assert.equal(storage.map.has(LICENSE_STORAGE_KEY), false, "belum ada lisensi");
});

test("restart: trial berlanjut dengan hitungan peluncuran bertambah", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.advance(DAY);
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.equal(snap.trial?.daysLeft, 13);
  assert.equal(snap.trial?.launches, 2);
});

test("batas akhir trial: tepat 14 hari kedaluwarsa, sekejap sebelumnya masih aktif", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.set(T0 + TRIAL_MS - 1);
  const before = await boot(storage, clock);
  assert.equal(before.snap.state, "trial");
  clock.set(T0 + TRIAL_MS);
  const exact = await boot(storage, clock);
  assert.equal(exact.snap.state, "trial-expired");
  assert.equal(exact.snap.trial?.remainingMs, 0);
});

test("aplikasi berjalan lama: refresh() mengakhiri trial tepat waktu tanpa menambah peluncuran, dan jam mundur tidak menghidupkannya", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  const launches = svc.snapshot().trial?.launches;
  clock.set(T0 + TRIAL_MS - 1);
  assert.equal(svc.refresh().state, "trial");
  clock.set(T0 + TRIAL_MS);
  const expired = svc.refresh();
  assert.equal(expired.state, "trial-expired");
  assert.equal(expired.trial?.launches, launches, "refresh tidak boleh menambah hitungan peluncuran");
  // High-water tersimpan: restart dengan jam dimundurkan tetap kedaluwarsa.
  clock.set(T0 + DAY);
  const restart = await boot(storage, clock);
  assert.equal(restart.snap.state, "trial-expired");
});

test("impor lisensi yang sama berulang idempoten: status tetap licensed", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  const first = await svc.importText(licenseText(key));
  const second = await svc.importText(licenseText(key));
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (second.ok) {
    assert.equal(second.snapshot.state, "licensed");
    assert.equal(second.license.licenseId, "TR-UJI-0001");
  }
});

test("aktivasi lifetime: berlaku sekarang, setelah restart, dan setelah trial berakhir", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  const out = await svc.importText(licenseText(key), "TR-UJI-0001.trlic.json");
  assert.equal(out.ok, true, out.ok ? "" : `${out.code}: ${out.message}`);
  if (!out.ok) return;
  assert.equal(out.snapshot.state, "licensed");
  assert.equal(out.license.kind, "lifetime");
  assert.equal(out.license.licenseId, "TR-UJI-0001");
  assert.equal(out.license.sourceName, "TR-UJI-0001.trlic.json");

  clock.advance(TRIAL_MS + 100 * DAY);
  const restart = await boot(storage, clock);
  assert.equal(restart.snap.state, "licensed");
  assert.equal(restart.snap.license?.licenseId, "TR-UJI-0001");
});

test("impor berkas rusak tidak mengubah lisensi yang sudah aktif", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  assert.equal((await svc.importText(licenseText(key))).ok, true);
  const storedBefore = storage.map.get(LICENSE_STORAGE_KEY);

  const gagal = await svc.importText("{bukan json");
  assert.equal(gagal.ok, false);
  if (!gagal.ok) assert.equal(gagal.code, "ENVELOPE_JSON");
  assert.equal(gagal.snapshot.state, "licensed");
  assert.equal(storage.map.get(LICENSE_STORAGE_KEY), storedBefore, "rekaman lama tidak boleh ditimpa");
});

test("lisensi produk lain ditolak dan tidak mengubah status", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  assert.equal((await svc.importText(licenseText(key))).ok, true);
  const out = await svc.importText(licenseText(key, { product: "produk-lain" }));
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.code, "WRONG_PRODUCT");
  assert.equal(out.snapshot.state, "licensed");
  assert.equal(out.snapshot.license?.licenseId, "TR-UJI-0001");
});

test("tanda tangan palsu / kunci asing / verifier tidak tersedia ditolak", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock, { withVerifier: false });
  const noVerifier = await svc.importText(licenseText(key));
  assert.equal(noVerifier.ok, false);
  if (!noVerifier.ok) assert.equal(noVerifier.code, "VERIFIER_UNAVAILABLE");

  const { svc: svc2 } = await boot(storage, clock);
  const unknown = await svc2.importText(licenseText(makeTestKey("tr-asing-9")));
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.code, "UNKNOWN_KEY");
});

test("pemulihan cadangan: rekaman lisensi utama rusak → cadangan dipakai dan utama diperbaiki", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  assert.equal((await svc.importText(licenseText(key, { licenseId: "TR-A" }))).ok, true);
  assert.equal((await svc.importText(licenseText(key, { licenseId: "TR-B" }))).ok, true);
  // Cadangan menyimpan lisensi sebelumnya (TR-A); rusakkan yang utama.
  storage.map.set(LICENSE_STORAGE_KEY, "{rusak");
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "licensed");
  assert.equal(snap.license?.licenseId, "TR-A");
  assert.ok(snap.problems.some((p) => p.code === "STORAGE_READ"));
  assert.equal(parseStoredLicense(storage.map.get(LICENSE_STORAGE_KEY)!)?.envelope.keyId, key.id, "utama harus diperbaiki dari cadangan");
});

test("kedua salinan lisensi rusak: trial tetap berjalan, aplikasi tidak terkunci", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  assert.equal((await svc.importText(licenseText(key))).ok, true);
  storage.map.set(LICENSE_STORAGE_KEY, "{rusak");
  storage.map.set(backupKeyFor(LICENSE_STORAGE_KEY), "{rusak juga");
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.ok(snap.problems.some((p) => p.code === "STORAGE_READ"));
});

test("lisensi tersimpan dengan tanda tangan tidak sah: dilaporkan, trial tetap berlaku", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const base = JSON.parse(licenseText(key));
  const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base.payload.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  const tampered = { ...base, payload: bytesToBase64Url(utf8Bytes(JSON.stringify({ ...payload, licenseId: "TR-PALSU" }))) };
  const record = JSON.stringify({ v: 1, envelope: tampered, importedAt: T0 });
  storage.map.set(LICENSE_STORAGE_KEY, record);
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.ok(snap.problems.some((p) => p.code === "LICENSE_STORED_INVALID" && /Tanda tangan/.test(p.message)));
  assert.equal(storage.map.get(LICENSE_STORAGE_KEY), record, "rekaman bermasalah tidak dihapus diam-diam");
});

test("jam mundur lintas restart tidak memperpanjang trial", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.set(T0 + 5 * DAY);
  await boot(storage, clock);
  clock.set(T0 + DAY); // jam dimundurkan
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.equal(snap.trial?.remainingMs, TRIAL_MS - 5 * DAY);
  assert.ok(snap.problems.some((p) => p.code === "CLOCK_ROLLBACK"));
  assert.equal(snap.trial?.clockAnomaly?.kind, "mundur");
});

test("jam maju melewati trial lalu dimundurkan: tetap kedaluwarsa", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.set(T0 + 20 * DAY);
  await boot(storage, clock);
  clock.set(T0 + 2 * DAY);
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial-expired");
});

test("instalasi ulang (penyimpanan hilang) memulai trial baru, lisensi lifetime dipulihkan dengan impor ulang", async () => {
  let storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.set(T0 + 10 * DAY);
  await boot(storage, clock);
  // Instalasi ulang / data webview dibersihkan: batas offline yang jujur.
  storage = memoryStorage();
  const fresh = await boot(storage, clock);
  assert.equal(fresh.snap.state, "trial");
  assert.equal(fresh.snap.trial?.daysLeft, 14);
  // Lisensi lifetime tidak bergantung waktu: impor ulang berkas yang sama memulihkan.
  const out = await fresh.svc.importText(licenseText(key));
  assert.equal(out.ok, true);
  if (out.ok) assert.equal(out.snapshot.state, "licensed");
});

test("pembaruan aplikasi mempertahankan status; versi rekaman masa depan tidak direset diam-diam", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.advance(3 * DAY);
  const update = await boot(storage, clock); // versi aplikasi baru, penyimpanan sama
  assert.equal(update.snap.state, "trial");
  assert.equal(update.snap.trial?.daysLeft, 11);

  const trial = JSON.parse(storage.map.get(TRIAL_STORAGE_KEY)!);
  storage.map.set(TRIAL_STORAGE_KEY, JSON.stringify({ ...trial, v: 99 }));
  storage.map.delete(backupKeyFor(TRIAL_STORAGE_KEY));
  const future = await boot(storage, clock);
  assert.equal(future.snap.state, "trial-unknown", "versi rekaman asing tidak boleh memulai trial baru");
  assert.ok(future.snap.problems.some((p) => p.code === "TRIAL_CORRUPT"));
});

test("rekaman trial utama rusak tetapi cadangan sah: dipulihkan", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  await boot(storage, clock);
  clock.advance(DAY);
  await boot(storage, clock);
  const backup = storage.map.get(backupKeyFor(TRIAL_STORAGE_KEY));
  assert.ok(backup, "cadangan harus ada setelah tulisan kedua");
  storage.map.set(TRIAL_STORAGE_KEY, "{rusak");
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.ok(snap.problems.some((p) => p.code === "STORAGE_READ"));
  assert.equal(snap.trial?.launches, 2, "nilai dari cadangan (generasi sebelumnya)");
});

test("hapus lisensi kembali ke trial dan tidak menyentuh data proyek", async () => {
  const storage = memoryStorage({ "tr.project.v1": "DATA-PROYEK-PENGGUNA" });
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  assert.equal((await svc.importText(licenseText(key))).ok, true);
  const snap = svc.removeLicense();
  assert.equal(snap.state, "trial");
  assert.equal(snap.license, null);
  assert.equal(storage.map.get("tr.project.v1"), "DATA-PROYEK-PENGGUNA");
  assert.equal(storage.map.has(LICENSE_STORAGE_KEY), false);
  assert.ok(storage.map.has(TRIAL_STORAGE_KEY), "trial tidak ikut dihapus");
});

test("kegagalan penyimpanan lisensi: impor dilaporkan gagal, status lama dipertahankan", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc } = await boot(storage, clock);
  storage.failKeys.add(LICENSE_STORAGE_KEY);
  const out = await svc.importText(licenseText(key));
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.code, "STORAGE_WRITE");
  assert.equal(out.snapshot.state, "trial");
});

test("kegagalan penyimpanan trial: aplikasi tetap jalan dan melaporkan, data proyek utuh", async () => {
  const storage = memoryStorage({ "tr.project.v1": "PROYEK" });
  const clock = fakeClock(T0);
  storage.failKeys.add(TRIAL_STORAGE_KEY);
  const { snap } = await boot(storage, clock);
  assert.equal(snap.state, "trial");
  assert.ok(snap.problems.some((p) => p.code === "STORAGE_WRITE"));
  assert.equal(storage.map.get("tr.project.v1"), "PROYEK");
});

test("tidak ada kunci proyek yang dihapus pada skenario lisensi bermasalah", async () => {
  const projectKeys = { "tr.project.v1": "A", "tr.project.v1.draft": "B", "tr.layout.v1": "C" };
  const storage = memoryStorage({ ...projectKeys });
  const clock = fakeClock(T0);
  await boot(storage, clock);
  const { svc } = await boot(storage, clock);
  await svc.importText(licenseText(key));
  await svc.importText("{rusak");
  svc.removeLicense();
  storage.map.set(TRIAL_STORAGE_KEY, "{rusak");
  storage.map.set(backupKeyFor(TRIAL_STORAGE_KEY), "{rusak");
  await boot(storage, clock);
  for (const [k, v] of Object.entries(projectKeys)) assert.equal(storage.map.get(k), v, k);
});

test("permintaan aktivasi lokal: hanya identitas produk/ID, tanpa data proyek atau pribadi", async () => {
  const storage = memoryStorage({ "tr.project.v1": "RAHASIA-PROYEK-PENGGUNA" });
  const clock = fakeClock(T0);
  const { snap } = await boot(storage, clock);
  const text = buildActivationRequest(snap, T0);
  const req = parseActivationRequest(text);
  assert.ok(req, "permintaan harus dapat diurai");
  assert.equal(req!.product, "titik-rancang-estimator");
  assert.equal(req!.trialId, snap.trial?.trialId);
  assert.equal(req!.licenseId, null);
  assert.equal(text.includes("RAHASIA-PROYEK-PENGGUNA"), false, "data proyek tidak boleh ikut");
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ["format", "generatedAt", "licenseId", "note", "product", "trialId"]);
  assert.equal(parseActivationRequest('{"format":"tr-activation-request/1","product":"lain"}'), null);
  assert.equal(canonicalActivationRequest(req!), canonicalActivationRequest(parseActivationRequest(JSON.stringify(req))!));
});

test("status yang mudah dipahami: trial, aktif, berakhir", async () => {
  const storage = memoryStorage();
  const clock = fakeClock(T0);
  const { svc, snap } = await boot(storage, clock);
  assert.match(statusView(snap).badge, /^Trial · 14 hari$/);
  assert.match(statusView(snap).detail, /Sisa 14 hari 0 jam/);
  await svc.importText(licenseText(key));
  const active = statusView(svc.snapshot());
  assert.equal(active.tone, "ok");
  assert.match(active.headline, /lifetime aktif/);
  assert.match(active.detail, /PT Uji Sintetis/);

  // Pada penyimpanan terpisah, trial berakhir lalu lisensi diimpor.
  const storage2 = memoryStorage();
  const clock2 = fakeClock(T0);
  await boot(storage2, clock2);
  clock2.set(T0 + TRIAL_MS);
  const ended = await boot(storage2, clock2);
  assert.equal(ended.snap.state, "trial-expired");
  const endedView = statusView(ended.snap);
  assert.equal(endedView.tone, "warn");
  assert.match(endedView.headline, /telah berakhir/);
  const imported = await ended.svc.importText(licenseText(key));
  assert.equal(imported.ok, true);
  if (imported.ok) assert.equal(imported.snapshot.state, "licensed");
});
