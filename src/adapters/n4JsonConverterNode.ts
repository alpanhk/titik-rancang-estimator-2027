// N4 varian berkas-disk (Node saja, lot L30; dipisah L91 agar inti n4JsonConverter
// dapat dibundel browser). Konversi salinan JSON->JSON lewat berkas: hash sumber sebelum,
// tolak tujuan yang sudah ada / konflik revisi tersimulasi, tulis temp lalu verifikasi
// baca-balik SHA256 lalu rename; gagal di titik mana pun -> rollback (temp dibuang).
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import {
  buildReports,
  convertNextJsonCopy,
  sha256Bytes,
  sha256Text,
} from "./n4JsonConverter";
import type {
  ConvertOpts,
  ConvertResult,
  EquivalenceReport,
  LossReportDoc,
  RollbackInfo,
} from "./n4JsonConverter";

const sha256Of = (buf: Buffer): string => sha256Bytes(buf);
export interface ConvertFileOpts extends ConvertOpts {
  /** Hanya untuk uji: suntik kegagalan pada penulisan berkas temp. */
  faultInjectionForTest?: "write-fail" | "verify-fail";
  /** Simulasi konflik revisi sisi-TS (revisi .tre3 asli = gate L21). */
  expectedTargetRevision?: number;
  simulatedTargetRevision?: number;
}

/**
 * Konversi berkas salinan: baca sumber (hash sebelum) -> tolak bila tujuan sudah ada / revisi konflik
 * tersimulasi -> konversi memori -> tulis temp -> baca balik & verifikasi hash -> rename ke nama baru.
 * Gagal di titik mana pun: temp dibuang, tujuan tidak tercipta, hash asal tetap, laporan GAGAL.
 */
export function convertJsonCopyFile(sourcePath: string, targetPath: string, opts: ConvertFileOpts = {}): ConvertResult {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const scenarioId = opts.scenarioId ?? "N4-T01";
  const srcName = opts.sourceFileName ?? basename(sourcePath);
  const tgtName = opts.targetFileName ?? basename(targetPath);
  let sourceBuf: Buffer;
  try {
    sourceBuf = readFileSync(sourcePath);
  } catch (e) {
    const emptySha = sha256Text("");
    const rollback: RollbackInfo = { triggered: true, reason: `Sumber tidak dapat dibaca: ${e instanceof Error ? e.message : "gagal baca"}`,
      sourceSha256Before: emptySha, sourceSha256After: emptySha, sourceUnchanged: true, partialCopyDisposition: "tidak-ada" };
    const built = buildReports({
      scenarioId, generatedAt, sourceShaBefore: emptySha, sourceShaAfter: emptySha,
      sourceRef: { kind: "next-json", fileName: srcName, pathRole: "source-copy", sha256: emptySha },
      targetRef: { kind: "json-copy-tmp", fileName: tgtName, pathRole: "target-new-file", sha256: sha256Text(""), existedBefore: existsSync(targetPath) },
      pre: { losses: [], warnings: [], fieldsChecked: 0 }, rollback,
    });
    return { ok: false, error: rollback.reason, ...built, rollback };
  }
  const sourceText = sourceBuf.toString("utf8");
  const sourceShaBefore = sha256Of(sourceBuf);
  const sourceShaAfter = () => { try { return sha256Of(readFileSync(sourcePath)); } catch { return sourceShaBefore; } };

  const rebuildFailed = (base: ConvertResult, reason: string, disposition: RollbackInfo["partialCopyDisposition"]): ConvertResult => {
    const rollback: RollbackInfo = { triggered: true, reason, sourceSha256Before: sourceShaBefore,
      sourceSha256After: sourceShaAfter(), sourceUnchanged: sourceShaBefore === sourceShaAfter(), partialCopyDisposition: disposition };
    const lossReport: LossReportDoc = { ...base.lossReport, status: "GAGAL", partialReason: undefined, rollback,
      summary: base.lossReport.summary };
    const equivalenceReport: EquivalenceReport = { ...base.equivalenceReport, verdict: "GAGAL_ROLLBACK",
      sourceIntegrity: { sourceSha256Before: sourceShaBefore, sourceSha256After: rollback.sourceSha256After, sourceUnchanged: rollback.sourceUnchanged } };
    return { ok: false, error: reason, equivalenceReport, lossReport, rollback };
  };

  // (b) Tujuan sudah ada -> tolak sebelum tulis apa pun
  if (existsSync(targetPath)) {
    let tgtSha = sha256Text("");
    try { tgtSha = sha256Of(readFileSync(targetPath)); } catch { /* abaikan */ }
    const reason = "Berkas tujuan sudah ada — ditolak sebelum tulis apa pun (tujuan konversi selalu berkas baru)";
    const memo = convertNextJsonCopy(sourceText, { scenarioId, sourceFileName: srcName, targetFileName: tgtName, generatedAt });
    const withTarget: ConvertResult = {
      ...memo,
      lossReport: { ...memo.lossReport, target: { ...memo.lossReport.target, fileName: tgtName, sha256: tgtSha, existedBefore: true } },
      equivalenceReport: { ...memo.equivalenceReport, target: { ...memo.equivalenceReport.target, fileName: tgtName, sha256: tgtSha } },
    };
    return rebuildFailed(withTarget, reason, "tidak-ada");
  }

  // (c) Konflik revisi tersimulasi sisi-TS
  if (opts.expectedTargetRevision !== undefined && opts.simulatedTargetRevision !== undefined &&
      opts.expectedTargetRevision !== opts.simulatedTargetRevision) {
    const reason = `Konflik revisi tersimulasi: harapan ${opts.expectedTargetRevision}, tujuan ${opts.simulatedTargetRevision} — ditolak (revisi .tre3 asli gate L21)`;
    const memo = convertNextJsonCopy(sourceText, { scenarioId, sourceFileName: srcName, targetFileName: tgtName, generatedAt });
    return rebuildFailed(memo, reason, "tidak-ada");
  }

  const memo = convertNextJsonCopy(sourceText, { scenarioId, sourceFileName: srcName, targetFileName: tgtName, generatedAt });
  if (!memo.ok || !memo.targetText) {
    const r = rebuildFailed(memo, memo.error ?? "Konversi memori gagal — rollback", "tidak-ada");
    return r;
  }

  const tmpPath = `${targetPath}.tmp-n4`;
  if (existsSync(tmpPath)) {
    return rebuildFailed(memo, `Berkas temp sudah ada (${basename(tmpPath)}) — rollback tanpa menyentuhnya`, "tidak-ada");
  }
  try {
    if (opts.faultInjectionForTest === "write-fail") {
      writeFileSync(tmpPath, memo.targetText.slice(0, 32), "utf8");
      throw new Error("suntikan uji: kegagalan tulis tiruan pada berkas temp");
    }
    writeFileSync(tmpPath, memo.targetText, "utf8");
    const readBack = readFileSync(tmpPath);
    const expectedSha = sha256Text(memo.targetText);
    if (opts.faultInjectionForTest === "verify-fail" || sha256Of(readBack) !== expectedSha) {
      throw new Error("verifikasi baca-balik berkas temp gagal (SHA256 tidak cocok)");
    }
    renameSync(tmpPath, targetPath);
  } catch (e) {
    try { rmSync(tmpPath, { force: true }); } catch { /* abaikan */ }
    const reason = `Penulisan salinan gagal — rollback, temp dibuang: ${e instanceof Error ? e.message : "gagal tulis"}`;
    return rebuildFailed(memo, reason, "dibuang");
  }

  const after = sourceShaAfter();
  const rollback: RollbackInfo = { triggered: false, sourceSha256Before: sourceShaBefore,
    sourceSha256After: after, sourceUnchanged: after === sourceShaBefore, partialCopyDisposition: "tidak-ada" };
  return {
    ...memo,
    lossReport: { ...memo.lossReport, rollback },
    equivalenceReport: { ...memo.equivalenceReport,
      sourceIntegrity: { sourceSha256Before: sourceShaBefore, sourceSha256After: after, sourceUnchanged: rollback.sourceUnchanged } },
    rollback,
  };
}
