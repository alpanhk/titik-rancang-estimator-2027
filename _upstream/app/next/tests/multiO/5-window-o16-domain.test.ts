// Uji O16 (A5) bagian domain murni: JSON aman, ID stabil, validasi pesan,
// jurnal berantai checksum, ACK, lease, klasifikasi konflik, rencana sinkron
// dan keputusan autosave tunggal. Jalankan dari app/next:
// node tests/run-report-group.mjs tests/multiO/5-window-o16-domain.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allAcked,
  appendJournalEntry,
  classifyIntent,
  createAckTable,
  decideAutosave,
  forgetAckWindow,
  leaseClaim,
  leaseRenew,
  leaseValid,
  o16CanonicalJson,
  o16Checksum,
  o16OpId,
  o16Target,
  parseO16Message,
  parseO16OpId,
  planSync,
  recordAck,
  unackedWindows,
  verifyJournal,
  O16_LEASE_TTL_MS,
  type O16AppliedOp,
  type O16Commit,
  type O16Intent,
  type O16JournalEntry,
} from "@/domain/windowO16";

const T0 = 1_000_000;

function intent(over: Partial<O16Intent> = {}): O16Intent {
  return {
    protocol: 1,
    kind: "intent",
    projectId: "P1",
    windowId: "w1",
    opId: o16OpId("w1", T0, 1),
    baseRevision: 0,
    intent: "edit",
    label: "Ubah item a",
    targets: [o16Target("item", "a")],
    command: { type: "item/set", payload: { id: "a", price: 10 } },
    at: T0,
    ...over,
  };
}

function commit(over: Partial<O16Commit> = {}): O16Commit {
  return {
    protocol: 1,
    kind: "commit",
    projectId: "P1",
    authorityId: "w1",
    epoch: 1,
    revision: 1,
    baseRevision: 0,
    opId: o16OpId("w1", T0, 1),
    windowId: "w1",
    intent: "edit",
    label: "Ubah",
    targets:["item:a"],
    command: { type: "item/set", payload: { id: "a" } },
    at: T0,
    ...over,
  };
}

function applied(over: Partial<O16AppliedOp> = {}): O16AppliedOp {
  return { opId: o16OpId("w1", T0, 1), windowId: "w1", revision: 1, intent: "edit", targets: ["item:a"], priceClaims: {}, ...over };
}

// ---------- JSON & ID ----------

test("JSON kanonik stabil dan checksum mendeteksi perubahan", () => {
  const a = { b: 1, a: [2, { d: 3, c: 4 }] };
  const b = { a: [2, { c: 4, d: 3 }], b: 1 };
  assert.equal(o16CanonicalJson(a), '{"a":[2,{"c":4,"d":3}],"b":1}');
  assert.equal(o16CanonicalJson(a), o16CanonicalJson(b));
  assert.equal(o16Checksum(o16CanonicalJson(a)), o16Checksum(o16CanonicalJson(b)));
  assert.notEqual(o16Checksum(o16CanonicalJson(a)), o16Checksum(o16CanonicalJson({ ...b, b: 2 })));
  assert.match(o16Checksum("x"), /^[0-9a-f]{8}$/);
});

test("opId stabil: format, parse, unik per stempel/urutan", () => {
  const id = o16OpId("w-1", T0, 7);
  assert.match(id, /^O16:w-1:[0-9a-z]+:[0-9a-z]+$/);
  assert.deepEqual(parseO16OpId(id), { windowId: "w-1", stamp: T0, seq: 7 });
  assert.notEqual(o16OpId("w-1", T0, 7), o16OpId("w-1", T0, 8));
  assert.notEqual(o16OpId("w-1", T0, 7), o16OpId("w-1", T0 + 1, 7));
  assert.equal(parseO16OpId("bukan-op"), null);
  assert.equal(parseO16OpId("O16:w/1:1:1"), null);
});

// ---------- validasi pesan ----------

test("parse pesan: intent sah diterima, pesan berbahaya/dari masa depan ditolak", () => {
  const ok = parseO16Message(JSON.stringify(intent()));
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.message.kind, "intent");

  const future = parseO16Message(JSON.stringify({ ...intent(), protocol: 99 }));
  assert.equal(future.ok, false);

  const dangerous = parseO16Message(
    JSON.stringify({ ...intent(), command: { type: "item/set", payload: { constructor: 1 } } }),
  );
  assert.equal(dangerous.ok, false);
  if (!dangerous.ok) assert.match(dangerous.error, /JSON aman|payload/);

  const dupTarget = parseO16Message(JSON.stringify({ ...intent(), targets: ["item:a", "item:a"] }));
  assert.equal(dupTarget.ok, false);

  const hsdNoCommand = parseO16Message(JSON.stringify({ ...intent(), intent: "hsd", command: undefined }));
  assert.equal(hsdNoCommand.ok, false);

  assert.equal(parseO16Message('{"protocol":1}').ok, false);
  assert.equal(parseO16Message("bukan json").ok, false);
});

// ---------- jurnal ----------

function journalOf(n: number): O16JournalEntry[] {
  let list: O16JournalEntry[] = [];
  for (let r = 1; r <= n; r++) {
    list = [
      ...list,
      appendJournalEntry(list, {
        seq: r,
        revision: r,
        opId: o16OpId("w1", T0, r),
        windowId: "w1",
        at: T0 + r,
        intent: "edit",
        label: `langkah ${r}`,
        targets: [`item:${r}`],
        command: { type: "item/set", payload: { id: String(r) } },
      }),
    ];
  }
  return list;
}

test("jurnal: rantai sah, entri tengah rusak vs ekor robek dibedakan", () => {
  const list = journalOf(3);
  const ok = verifyJournal(list);
  assert.equal(ok.ok, true);
  assert.equal(ok.valid, 3);
  assert.equal(ok.tailTorn, false);

  const tampered = list.map((e, i) => (i === 1 ? { ...e, label: "diubah" } : e));
  const bad = verifyJournal(tampered);
  assert.equal(bad.ok, false);
  assert.equal(bad.valid, 1);
  assert.equal(bad.tailTorn, false);
  assert.match(bad.errors[0], /checksum/);

  const torn = verifyJournal(list.slice(0, 2).concat([{ ...list[2], checksum: "00000000" }]));
  assert.equal(torn.ok, false);
  assert.equal(torn.valid, 2);
  assert.equal(torn.tailTorn, true);

  const gap = [...list.slice(0, 1), appendJournalEntry(list.slice(0, 1), { ...list[1], revision: 5 })];
  const g = verifyJournal(gap);
  assert.equal(g.ok, false);
  assert.match(g.errors[0], /revision/);
});

// ---------- ACK ----------

test("ACK monoton: revisi lama tidak menurunkan, daftar belum-ACK benar", () => {
  let t = createAckTable(["w1", "w2"], 3);
  assert.deepEqual(unackedWindows(t, ["w1", "w2"], 3), []);
  assert.equal(allAcked(t, ["w1", "w2"], 3), true);
  t = recordAck(t, "w2", 5);
  assert.equal(t.w2, 5);
  t = recordAck(t, "w2", 2);
  assert.equal(t.w2, 5, "ACK lama tidak menurunkan");
  assert.deepEqual(unackedWindows(t, ["w1", "w2"], 5), ["w1"]);
  assert.equal(allAcked(t, ["w1", "w2"], 5), false);
  t = forgetAckWindow(t, "w2");
  assert.equal("w2" in t, false);
  assert.deepEqual(unackedWindows(t, ["w1", "w2"], 5), ["w1", "w2"]);
});

// ---------- lease ----------

test("lease: klaim menaikkan epoch, perpanjangan hanya pemegang", () => {
  let l = leaseClaim(null, "w1", T0, 1000);
  assert.deepEqual(l, { holder: "w1", epoch: 1, expiresAt: T0 + 1000 });
  assert.equal(leaseValid(l, T0 + 999), true);
  assert.equal(leaseValid(l, T0 + 1000), false);
  assert.equal(leaseRenew(l, "w2", T0, 1000), null);
  l = leaseRenew(l, "w1", T0 + 500, 1000)!;
  assert.equal(l.epoch, 1);
  assert.equal(l.expiresAt, T0 + 1500);
  const next = leaseClaim(l, "w2", T0 + 2000, O16_LEASE_TTL_MS);
  assert.equal(next.epoch, 2);
  assert.equal(next.holder, "w2");
});

// ---------- konflik ----------

test("klasifikasi intent: segar, rebase target terpisah, konflik target sama", () => {
  const fresh = classifyIntent({ intent: intent(), currentRevision: 0, currentPrices: {}, seen: new Map(), applied: [] });
  assert.deepEqual(fresh, { decision: "apply", rebased: false, overlapping: [] });

  const disjoint = classifyIntent({
    intent: intent({ baseRevision: 0, targets: ["item:b"] }),
    currentRevision: 1,
    currentPrices: {},
    seen: new Map(),
    applied: [applied()],
  });
  assert.equal(disjoint.decision, "apply");
  if (disjoint.decision === "apply") assert.equal(disjoint.rebased, true);

  const same = classifyIntent({
    intent: intent({ baseRevision: 0, targets: ["item:a"] }),
    currentRevision: 1,
    currentPrices: {},
    seen: new Map(),
    applied: [applied()],
  });
  assert.equal(same.decision, "conflict");
  if (same.decision === "conflict") {
    assert.deepEqual(same.overlapping, ["item:a"]);
    assert.equal(same.code, "CONFLICT");
  }

  const dup = classifyIntent({
    intent: intent(),
    currentRevision: 1,
    currentPrices: {},
    seen: new Map([[intent().opId, { revision: 1, outcome: "commit" as const }]]),
    applied: [],
  });
  assert.deepEqual(dup, { decision: "duplicate", revision: 1 });

  const future = classifyIntent({ intent: intent({ baseRevision: 9 }), currentRevision: 1, currentPrices: {}, seen: new Map(), applied: [] });
  assert.equal(future.decision, "conflict");
  if (future.decision === "conflict") assert.equal(future.code, "STALE");
});

test("klasifikasi konflik harga HSD dan no-change", () => {
  const hsdApplied = applied({
    intent: "hsd",
    targets: [o16Target("price", "TRDB:3374:tenaga:1")],
    priceClaims: { "TRDB:3374:tenaga:1": 500 },
  });
  const base = intent({
    intent: "hsd",
    targets: [o16Target("price", "TRDB:3374:tenaga:1")],
    priceClaims: [{ resourceId: "TRDB:3374:tenaga:1", after: 700 }],
    command: { type: "hsd/apply", payload: { text: "{}" } },
  });
  const conflict = classifyIntent({ intent: base, currentRevision: 1, currentPrices: { "TRDB:3374:tenaga:1": 500 }, seen: new Map(), applied: [hsdApplied] });
  assert.equal(conflict.decision, "conflict");
  if (conflict.decision === "conflict") {
    assert.equal(conflict.priceConflicts.length, 1);
    assert.deepEqual(conflict.priceConflicts[0], {
      resourceId: "TRDB:3374:tenaga:1",
      incoming: 700,
      current: 500,
      opId: hsdApplied.opId,
      windowId: "w1",
      revision: 1,
    });
  }

  const noChange = classifyIntent({
    intent: { ...base, priceClaims: [{ resourceId: "TRDB:3374:tenaga:1", after: 500 }] },
    currentRevision: 1,
    currentPrices: { "TRDB:3374:tenaga:1": 500 },
    seen: new Map(),
    applied: [hsdApplied],
  });
  assert.equal(noChange.decision, "no-change");
});

test("undo/redo dengan dasar basi selalu STALE (tidak membatalkan operasi salah)", () => {
  const d = classifyIntent({
    intent: intent({ intent: "undo", targets: ["@history"], command: undefined, baseRevision: 1 }),
    currentRevision: 3,
    currentPrices: {},
    seen: new Map(),
    applied: [],
  });
  assert.equal(d.decision, "conflict");
  if (d.decision === "conflict") assert.equal(d.code, "STALE");
});

// ---------- sinkron ulang ----------

test("planSync: up-to-date, delta bersambung, snapshot saat celah/epoch beda/maju", () => {
  const commits = [1, 2, 3].map((r) => commit({ revision: r, opId: o16OpId("w1", T0, r) }));
  assert.deepEqual(planSync({ clientRevision: 3, authorityEpoch: 1, authorityRevision: 3, commits }), { mode: "up-to-date" });

  const delta = planSync({ clientEpoch: 1, clientRevision: 1, authorityEpoch: 1, authorityRevision: 3, commits });
  assert.equal(delta.mode, "delta");
  if (delta.mode === "delta") {
    assert.deepEqual(delta.commits.map((c) => c.revision), [2, 3]);
    assert.equal(delta.from, 2);
    assert.equal(delta.to, 3);
  }

  const gap = planSync({ clientEpoch: 1, clientRevision: 1, authorityEpoch: 1, authorityRevision: 3, commits: [commits[2]] });
  assert.equal(gap.mode, "snapshot");
  if (gap.mode === "snapshot") assert.match(gap.reason, /tidak tersedia/);

  assert.equal(planSync({ clientEpoch: 0, clientRevision: 1, authorityEpoch: 1, authorityRevision: 3, commits }).mode, "snapshot");
  assert.equal(planSync({ clientRevision: 9, authorityEpoch: 1, authorityRevision: 3, commits }).mode, "snapshot");
  assert.equal(planSync({ clientEpoch: 1, clientRevision: 1, authorityEpoch: 1, authorityRevision: 3, commits, maxDelta: 1 }).mode, "snapshot");
});

// ---------- autosave ----------

test("keputusan autosave: hanya pemegang lease, tanpa tumpang tindih, backoff", () => {
  const base = {
    isAuthority: true,
    leaseHolder: "w1",
    self: "w1",
    now: T0,
    currentRevision: 5,
    savedRevision: 3,
    inFlight: false,
    lastAttemptAt: T0 - 5000,
    minIntervalMs: 1000,
    failures: 0,
  };
  assert.equal(decideAutosave(base).run, true);
  assert.equal(decideAutosave({ ...base, isAuthority: false }).run, false);
  assert.equal(decideAutosave({ ...base, leaseHolder: "w2" }).run, false);
  assert.equal(decideAutosave({ ...base, inFlight: true }).run, false);
  assert.equal(decideAutosave({ ...base, currentRevision: 3 }).run, false);
  assert.equal(decideAutosave({ ...base, lastAttemptAt: T0 - 100 }).run, false);
  assert.equal(decideAutosave({ ...base, lastAttemptAt: T0 - 100, force: true }).run, true);
  // 3 kegagalan → backoff 8x
  assert.equal(decideAutosave({ ...base, lastAttemptAt: T0 - 2000, failures: 3 }).run, false);
  assert.equal(decideAutosave({ ...base, lastAttemptAt: T0 - 9000, failures: 3 }).run, true);
});
