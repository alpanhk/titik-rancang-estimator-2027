// Hash penyimpanan: paritas SHA-256 TS ↔ node:crypto, checksum jurnal O16 yang
// dapat dihitung ulang independen, deteksi isi/rantai/urutan/ekor rusak, dan
// stabilitas hash payload proyek pada siklus simpan→muat.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { sha256Hex } from "../../src/adapters/desktop";
import type { Project } from "../../src/domain/types";
import {
  appendJournalEntry,
  o16CanonicalJson,
  o16Checksum,
  o16OpId,
  verifyJournal,
  type O16JournalEntry,
} from "../../src/domain/windowO16";
import { serializeProjectPayload, validateImported } from "../../src/state/project";
import { simpleProject, volumeProject } from "./fixtures/projects";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function journalOf(n: number): O16JournalEntry[] {
  let list: O16JournalEntry[] = [];
  for (let r = 1; r <= n; r++) {
    list = [
      ...list,
      appendJournalEntry(list, {
        seq: r,
        revision: r,
        opId: o16OpId("w1", 1_000_000, r),
        windowId: "w1",
        at: 1_000_000 + r,
        intent: "edit",
        label: `langkah ${r}`,
        targets: [`item:${r}`],
        command: { type: "item/set", payload: { id: String(r) } },
      }),
    ];
  }
  return list;
}

/** Isi yang dicakup checksum, ditulis ulang independen dari kontrak jurnal. */
function checksumBody(e: O16JournalEntry): Record<string, unknown> {
  return {
    protocol: e.protocol,
    seq: e.seq,
    revision: e.revision,
    opId: e.opId,
    windowId: e.windowId,
    at: e.at,
    intent: e.intent,
    label: e.label,
    targets: e.targets,
    command: e.command ?? null,
    priceClaims: e.priceClaims ?? null,
    undoTarget: e.undoTarget ?? null,
    prevChecksum: e.prevChecksum,
  };
}

test("SHA-256 penyimpanan: implementasi TS sama dengan node:crypto", async () => {
  for (const s of ["", "abc", "é漢字🚀", "x".repeat(10000), JSON.stringify({ b: 2, a: [1, 3] })]) {
    assert.equal(await sha256Hex(s), sha256(s));
    assert.match(await sha256Hex(s), /^[0-9a-f]{64}$/);
  }
  assert.equal(await sha256Hex("abc"), await sha256Hex("abc"), "deterministik");
  assert.notEqual(await sha256Hex("abc"), await sha256Hex("abd"));
});

test("jurnal O16: checksum dapat dihitung ulang, JSON roundtrip, ekor robek dibedakan", () => {
  const list = journalOf(5);
  assert.equal(verifyJournal(list).ok, true);
  for (const e of list) {
    assert.equal(e.checksum, o16Checksum(o16CanonicalJson(checksumBody(e))), `checksum entri ${e.seq} independen`);
  }
  const roundtrip = JSON.parse(JSON.stringify(list)) as O16JournalEntry[];
  assert.equal(verifyJournal(roundtrip).ok, true);
  // Awalan sah tetap sah (pemulihan crash memotong ekor).
  assert.equal(verifyJournal(list.slice(0, -1)).ok, true);
  // Rusak di tengah: bukan ekor robek.
  const middle = list.map((e, i) => (i === 2 ? { ...e, label: "diubah" } : e));
  const mid = verifyJournal(middle);
  assert.equal(mid.ok, false);
  assert.equal(mid.tailTorn, false);
  assert.equal(mid.valid, 2);
  // Entri terakhir rusak: diklasifikasikan ekor robek.
  const tail = verifyJournal(list.map((e, i) => (i === list.length - 1 ? { ...e, checksum: "00000000" } : e)));
  assert.equal(tail.ok, false);
  assert.equal(tail.tailTorn, true);
  // Rantai dan urutan diubah: ditolak.
  const chain = list.map((e, i) => (i === 3 ? { ...e, prevChecksum: list[1].checksum } : e));
  assert.match(verifyJournal(chain).errors[0], /checksum|rantai/);
  const reordered = [list[0], list[2], list[1], ...list.slice(3)];
  assert.match(verifyJournal(reordered).errors[0], /seq|revision/);
});

test("JSON kanonik: urutan kunci tidak mengubah hash", () => {
  const a = { b: 1, a: [2, { d: 3, c: 4 }] };
  const b = { a: [2, { c: 4, d: 3 }], b: 1 };
  assert.equal(o16CanonicalJson(a), o16CanonicalJson(b));
  assert.equal(o16Checksum(o16CanonicalJson(a)), o16Checksum(o16CanonicalJson(b)));
  assert.equal(sha256(o16CanonicalJson(a)), sha256(o16CanonicalJson(b)));
});

test("payload proyek: hash inti stabil pada siklus simpan→muat", () => {
  // ID proyek selalu baru saat impor (by design, agar tidak menimpa proyek lain)
  // dan info.schema adalah penanda amplop; hash membandingkan isi di luar keduanya.
  const kanonik = (p: Project, skema: number) => ({ ...p, id: "", info: { ...p.info, schema: skema } });
  const kasus: [string, Project, number][] = [
    ["tunggal", simpleProject(), 6],
    ["volume", volumeProject(), 8],
  ];
  for (const [label, p, skema] of kasus) {
    const amplop1 = JSON.parse(serializeProjectPayload(p)) as { schema: number; project: Project };
    assert.equal(amplop1.schema, skema, label);
    const v1 = validateImported(amplop1);
    assert.notEqual(typeof v1, "string", typeof v1 === "string" ? v1 : "");
    if (typeof v1 === "string") continue;
    const amplop2 = JSON.parse(serializeProjectPayload(v1.project)) as { schema: number; project: Project };
    assert.equal(amplop2.schema, skema, label);
    assert.equal(sha256(JSON.stringify(kanonik(amplop2.project, skema))), sha256(JSON.stringify(kanonik(v1.project, skema))), `${label}: muat→simpan tidak mengubah proyek`);
    const v2 = validateImported(amplop2);
    assert.notEqual(typeof v2, "string");
    if (typeof v2 === "string") continue;
    assert.equal(sha256(JSON.stringify(kanonik(v2.project, skema))), sha256(JSON.stringify(kanonik(v1.project, skema))), `${label}: titik tetap`);
    assert.deepEqual(v2.project.items.map((i) => i.id), p.items.map((i) => i.id));
    assert.deepEqual(v2.project.notes, p.notes);
  }
});

test("jurnal tersimpan: hash teks utuh dan satu byte rusak terdeteksi", () => {
  const list = journalOf(4);
  const teks = list.map((e) => JSON.stringify(e)).join("\n");
  const baris = teks.split("\n").map((x) => JSON.parse(x) as O16JournalEntry);
  assert.equal(verifyJournal(baris).ok, true);
  assert.equal(sha256(teks), sha256(list.map((e) => JSON.stringify(e)).join("\n")), "serialisasi deterministik");
  const rusak = teks.replace('"label":"langkah 3"', '"label":"langkah X"');
  assert.notEqual(rusak, teks);
  assert.equal(verifyJournal(rusak.split("\n").map((x) => JSON.parse(x))).ok, false);
});
