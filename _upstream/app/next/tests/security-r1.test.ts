// Uji regresi keamanan R1 (MC4): batas jalur impor proyek, bentuk path IPC,
// konfigurasi shell Tauri minimal (CSP/capability/plugin), gerbang loopback
// endpoint audit, dan ketiadaan API jaringan/SDK telemetri di sumber NEXT.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/security-r1.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { hasValidPathShape } from "../src/adapters/desktop";

/** Runner membundel tes ke folder sementara; app/next dicari dari cwd. */
function findNextRoot(): string {
  for (const c of [process.cwd(), resolve(process.cwd(), "app/next")]) {
    const pkg = join(c, "package.json");
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).name === "nextjs-postgresql-template") return c;
  }
  throw new Error(`app/next tidak ditemukan dari cwd ${process.cwd()}`);
}
const nextRoot = findNextRoot();
const appRoot = resolve(nextRoot, "..");
const repoRoot = resolve(appRoot, "..");

function readJson(...parts: string[]): Record<string, unknown> {
  return JSON.parse(readFileSync(join(nextRoot, ...parts), "utf8")) as Record<string, unknown>;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Buang komentar baris/blok secara naif (cukup untuk pemindaian pola kunci). */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

test("R1: jalur impor proyek menolak berkas raksasa, JSON rusak, skema masa depan, dan kunci berbahaya", async () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  });
  const originalInterval = globalThis.setInterval;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  try {
    const s = await import("../src/state/project");
    globalThis.setInterval = originalInterval;

    // Batas 64 MiB diperiksa dari ukuran teks sebelum parse.
    const tooBig = await s.importProjectText("x".repeat(s.IMPORT_MAX_PROJECT_BYTES + 1));
    assert.equal(tooBig.ok, false);
    assert.match(tooBig.message, /64 MiB/);

    const broken = await s.importProjectText("{bukan json");
    assert.equal(broken.ok, false);
    assert.match(broken.message, /JSON yang valid/);

    const future = await s.importProjectText(JSON.stringify({ schema: 9, project: { items: [] } }));
    assert.equal(future.ok, false);
    assert.match(future.message, /lebih baru/);

    const proto = await s.importProjectText('{"schema":6,"project":{"items":[],"__proto__":{"polluted":1}}}');
    assert.equal(proto.ok, false);
    assert.match(proto.message, /berbahaya|__proto__/);
    assert.equal(({} as Record<string, unknown>).polluted, undefined, "prototipe global tidak boleh tercemar");

    const rows = Array.from({ length: s.IMPORT_MAX_COLLECTION_ENTRIES + 1 }, (_, i) => `{"id":"i${i}","level":1,"type":"item","name":"A"}`).join(",");
    const oversized = await s.importProjectText(`{"schema":6,"project":{"items":[${rows}]}}`);
    assert.equal(oversized.ok, false);
    assert.match(oversized.message, /60000/);

    // Jalur sah tetap diterima dan tersimpan terverifikasi.
    s.createProject("Audit keamanan", "", false);
    const p = s.getProject();
    assert.ok(p);
    const roundtrip = await s.importProjectText(s.serializeProjectPayload(p));
    assert.equal(roundtrip.ok, true, roundtrip.message);
    s.projectStore.flush();
  } finally {
    globalThis.setInterval = originalInterval;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("R1: hasValidPathShape menolak path relatif, traversal, kontrol, dan ekstensi asing", () => {
  for (const ok of ["C:\\QA\\Proyek.trnext.json", "/tmp/Proyek.trnext.json", "\\\\server\\share\\a.json"]) {
    assert.equal(hasValidPathShape(ok), true, ok);
  }
  for (const bad of [
    "",
    "Proyek.trnext.json",
    "C:proyek.json",
    "C:\\QA\\jahat.exe",
    "C:\\QA\\Proyek.tre3",
    "C:\\QA\\a\0.json",
    " C:\\QA\\a.json",
    "C:\\QA\\a.json ",
    "C:\\QA\\..\\a.json",
  ]) {
    assert.equal(hasValidPathShape(bad), false, JSON.stringify(bad));
  }
});

test("R1: konfigurasi shell Tauri tetap minimal (CSP ketat, capability event saja, tanpa plugin jaringan/updater)", () => {
  const tauriDir = join(appRoot, "studio", "src-tauri");
  const conf = JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8")) as {
    app: { security: { csp: string }; withGlobalTauri: boolean };
    build: { devUrl?: string };
    bundle: { active: boolean };
  };
  const csp = conf.app.security.csp;
  assert.match(csp, /default-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.match(csp, /connect-src ipc: http:\/\/ipc\.localhost(;|$)/);
  assert.doesNotMatch(csp.replaceAll("http://ipc.localhost", ""), /https?:\/\//, "CSP tidak boleh mengizinkan origin eksternal");
  assert.equal(conf.bundle.active, false);
  assert.equal(conf.app.withGlobalTauri, true);
  assert.equal(conf.build.devUrl, undefined, "tidak boleh ada devUrl jaringan");

  const cargo = readFileSync(join(tauriDir, "Cargo.toml"), "utf8");
  assert.doesNotMatch(cargo, /tauri-plugin/, "plugin Tauri (fs/shell/http/updater/...) tidak boleh ditambahkan diam-diam");

  const allowed = new Set(["core:event:allow-listen", "core:event:allow-unlisten"]);
  const capDir = join(tauriDir, "capabilities");
  const caps = readdirSync(capDir).filter((f) => f.endsWith(".json"));
  assert.ok(caps.length > 0);
  for (const f of caps) {
    const cap = JSON.parse(readFileSync(join(capDir, f), "utf8")) as { permissions?: unknown[]; windows?: string[] };
    for (const perm of cap.permissions ?? []) {
      const name = typeof perm === "string" ? perm : (perm as { identifier?: string }).identifier;
      assert.ok(name && allowed.has(name), `${f}: izin ${name} di luar daftar minimum`);
    }
    for (const w of cap.windows ?? []) assert.ok(w === "main" || w.startsWith("o15-"), `${f}: jendela ${w}`);
  }
});

test("R1: endpoint audit hanya melayani host loopback", async () => {
  const route = await import("../src/app/api/audit/route");
  const okRes = route.GET(new Request("http://localhost/api/audit"));
  assert.equal(okRes.status, 200);
  const denied = route.GET(new Request("http://evil.example/api/audit", { headers: { host: "evil.example" } }));
  assert.equal(denied.status, 403);
  const body = (await denied.json()) as { ok: boolean };
  assert.equal(body.ok, false);
});

test("R1: sumber NEXT tidak memuat API jaringan, sink HTML mentah, atau SDK telemetri", () => {
  const srcDir = join(nextRoot, "src");
  const code = walk(srcDir).filter((f) => /\.(ts|tsx|mjs|js)$/.test(f));
  assert.ok(code.length > 50, `hanya ${code.length} berkas kode ditemukan`);
  const network = [
    { re: /\bfetch\s*\(/, label: "fetch(" },
    { re: /XMLHttpRequest/, label: "XMLHttpRequest" },
    { re: /new\s+WebSocket/, label: "WebSocket" },
    { re: /new\s+EventSource/, label: "EventSource" },
    { re: /sendBeacon/, label: "sendBeacon" },
  ];
  const hits: string[] = [];
  for (const f of code) {
    const text = stripComments(readFileSync(f, "utf8"));
    for (const { re, label } of network) {
      if (re.test(text)) hits.push(`${f.slice(srcDir.length + 1)}: ${label}`);
    }
    assert.doesNotMatch(text, /dangerouslySetInnerHTML/, `${f}: sink HTML mentah butuh tinjauan keamanan`);
  }
  assert.deepEqual(hits, [], "panggilan jaringan tidak boleh ditambahkan tanpa tugas keamanan eksplisit");

  const pkg = readJson("package.json");
  const deps = Object.keys({ ...(pkg.dependencies as object), ...(pkg.devDependencies as object) }).join("\n");
  for (const bad of ["@sentry/", "posthog", "mixpanel", "@segment/", "amplitude", "datadog", "newrelic", "logrocket", "fullstory", "hotjar", "@tauri-apps/plugin-"]) {
    assert.ok(!deps.includes(bad), `dependensi telemetri/plugin terlarang: ${bad}`);
  }
});
