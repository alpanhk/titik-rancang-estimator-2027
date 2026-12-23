// QA agen 5 (fix wave) — shim fixture E2E: mengekspos mesin TS kanonis yang sama
// dengan mode Browser aplikasi agar fixture IPC harness dapat menjawab next_compute
// dengan bentuk respons yang persis sama (NextComputeSuccess). Hanya dibundel oleh
// tools/qa/e2e-panel.mjs ke dalam profil uji; tidak pernah bagian dari bundel produk.
import { computeCanonical } from "../../src/domain/n3canonical";

const g = globalThis as unknown as { __QA_COMPUTE__?: unknown };
g.__QA_COMPUTE__ = { computeCanonical };
