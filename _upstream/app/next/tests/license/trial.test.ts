// R2 · Uji mesin trial 14 hari: batas awal/akhir, restart, jam mundur/maju,
// validasi rekaman rusak.
import test from "node:test";
import assert from "node:assert/strict";
import { advanceTrial, newTrialRecord, observeTrial, parseTrialRecord, trialInfo } from "../../src/domain/license/trial";
import { CLOCK_TOLERANCE_MS, TRIAL_MS } from "../../src/domain/license/types";
import { DAY, T0 } from "./helper";

test("pemasangan baru: trial penuh 14 hari", () => {
  const rec = newTrialRecord(T0, "trial-0001");
  const info = trialInfo(rec, T0);
  assert.equal(info.expired, false);
  assert.equal(info.endsAt, T0 + TRIAL_MS);
  assert.equal(info.daysLeft, 14);
  assert.equal(info.hoursLeft, 0);
  assert.equal(info.remainingMs, TRIAL_MS);
});

test("batas awal: tepat sebelum 14 hari masih aktif, tepat 14 hari kedaluwarsa", () => {
  const rec = newTrialRecord(T0, "trial-0001");
  const justBefore = trialInfo(rec, T0 + TRIAL_MS - 1);
  assert.equal(justBefore.expired, false);
  assert.equal(justBefore.remainingMs, 1);
  const exact = trialInfo(rec, T0 + TRIAL_MS);
  assert.equal(exact.expired, true);
  assert.equal(exact.remainingMs, 0);
  const after = trialInfo(rec, T0 + TRIAL_MS + DAY);
  assert.equal(after.expired, true);
});

test("hari dihitung 24 jam penuh, bukan hari kalender lokal", () => {
  const rec = newTrialRecord(T0, "trial-0001");
  // +13 hari 23 jam 59 menit: masih aktif, sisa < 1 jam.
  const info = trialInfo(rec, T0 + 13 * DAY + 23 * 60 * 60 * 1000 + 59 * 60 * 1000);
  assert.equal(info.expired, false);
  assert.equal(info.daysLeft, 0);
  assert.equal(info.hoursLeft, 0);
});

test("restart biasa menaikkan high-water dan hitungan peluncuran", () => {
  let rec = newTrialRecord(T0, "trial-0001");
  rec = advanceTrial(rec, T0 + DAY);
  assert.equal(rec.lastSeenAt, T0 + DAY);
  assert.equal(rec.launches, 2);
  rec = advanceTrial(rec, T0 + 2 * DAY);
  assert.equal(rec.lastSeenAt, T0 + 2 * DAY);
  assert.equal(rec.launches, 3);
});

test("jam mundur tidak memperpanjang trial (high-water dipertahankan)", () => {
  let rec = newTrialRecord(T0, "trial-0001");
  rec = advanceTrial(rec, T0 + 5 * DAY);
  const beforeRemaining = trialInfo(rec, T0 + 5 * DAY).remainingMs;
  rec = advanceTrial(rec, T0 + DAY); // jam dimundurkan 4 hari
  assert.equal(rec.lastSeenAt, T0 + 5 * DAY);
  assert.equal(trialInfo(rec, T0 + DAY).remainingMs, beforeRemaining);
  assert.equal(rec.lastClockAnomaly?.kind, "mundur");
  assert.equal(rec.lastClockAnomaly?.highWaterAt, T0 + 5 * DAY);
});

test("mundur kecil di bawah toleransi: tanpa anomali, tetap tidak memperpanjang", () => {
  let rec = newTrialRecord(T0, "trial-0001");
  rec = advanceTrial(rec, T0 + 5 * DAY);
  rec = advanceTrial(rec, T0 + 5 * DAY - CLOCK_TOLERANCE_MS / 2);
  assert.equal(rec.lastSeenAt, T0 + 5 * DAY);
  assert.equal(rec.lastClockAnomaly, null);
});

test("jam maju melewati akhir lalu dimundurkan: tetap kedaluwarsa", () => {
  let rec = newTrialRecord(T0, "trial-0001");
  rec = advanceTrial(rec, T0 + 20 * DAY);
  assert.equal(trialInfo(rec, T0 + 20 * DAY).expired, true);
  rec = advanceTrial(rec, T0 + DAY);
  assert.equal(trialInfo(rec, T0 + DAY).expired, true, "tidak boleh hidup lagi setelah jam dimundurkan");
  assert.equal(trialInfo(rec, T0 + DAY).remainingMs, 0);
});

test("observeTrial tidak menambah hitungan peluncuran", () => {
  let rec = newTrialRecord(T0, "trial-0001");
  rec = observeTrial(rec, T0 + DAY);
  assert.equal(rec.launches, 1);
  assert.equal(rec.lastSeenAt, T0 + DAY);
});

test("rekaman trial rusak ditolak (tidak dianggap trial baru)", () => {
  const good = newTrialRecord(T0, "trial-0001");
  assert.equal(parseTrialRecord(JSON.parse(JSON.stringify(good)))?.trialId, "trial-0001");
  for (const bad of [
    null,
    {},
    { ...good, v: 99 },
    { ...good, trialId: "" },
    { ...good, firstRunAt: -1 },
    { ...good, lastSeenAt: T0 - 1 },
    { ...good, launches: 0 },
    { ...good, launches: 1.5 },
    { ...good, lastClockAnomaly: { kind: "maju" } },
  ]) {
    assert.equal(parseTrialRecord(bad), null, JSON.stringify(bad));
  }
});

test("anomali valid bertahan saat dibaca ulang", () => {
  let rec = newTrialRecord(T0, "trial-0001");
  rec = advanceTrial(rec, T0 + 5 * DAY);
  rec = advanceTrial(rec, T0 + DAY);
  const parsed = parseTrialRecord(JSON.parse(JSON.stringify(rec)));
  assert.equal(parsed?.lastClockAnomaly?.observedAt, T0 + DAY);
});
