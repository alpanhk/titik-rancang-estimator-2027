// R2 · Uji wiring: panel lisensi terdaftar di registry, perintah membuka panel,
// dan komponen dapat dirender tanpa proyek/jaringan (status awal "memuat").
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server.edge";
import { PANEL_MAP } from "../../src/registry/meta";
import { PANEL_COMPONENTS } from "../../src/registry/panels";
import { CMD } from "../../src/registry/commands";
import { LisensiPanel } from "../../src/panels/Lisensi";

test("panel Lisensi terdaftar di manifest dan dipetakan ke komponennya", () => {
  const meta = PANEL_MAP.get("tool.lisensi");
  assert.ok(meta, "tool.lisensi harus ada di PANEL_MAP");
  assert.equal(meta?.kind, "tool");
  assert.equal(meta?.cat, "Proyek");
  assert.equal(PANEL_COMPONENTS["tool.lisensi"], LisensiPanel);
});

test("perintah Lisensi & Aktivasi Offline tersedia dan membuka panel", () => {
  const cmd = CMD.get("lisensi.buka");
  assert.ok(cmd, "perintah lisensi.buka harus terdaftar");
  assert.match(cmd!.title, /Lisensi/);
  assert.equal(typeof cmd!.run, "function");
});

test("panel dirender tanpa proyek: status awal memuat, tanpa sumber jaringan", () => {
  const html = renderToStaticMarkup(createElement(LisensiPanel, { panelId: "tool.lisensi" }));
  assert.match(html, /Memuat status lisensi/);
  assert.match(html, /data-license-state="trial-unknown"/);
  // Ikon SVG memakai xmlns standar; yang dilarang adalah sumber daya jaringan nyata.
  assert.equal(/<img\b|<script\b|<link\b|\bsrc=/.test(html), false, "panel tidak boleh memuat sumber daya jaringan");
});
