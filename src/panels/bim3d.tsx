"use client";
// Penampil BIM 3D asli: berkas IFC (dari Revit/Tekla/ArchiCAD) dibaca web-ifc,
// jaringnya digambar three.js, dan elemennya dapat dipasang sebagai model
// proyek (ModelElement) agar QTO/rules panel BIM lama langsung bekerja.
// Berkas .rvt asli belum didukung — modul WASM RVT sesi lama belum tersedia;
// ekspor IFC dari Revit terlebih dahulu.
import { useEffect, useRef, useState } from "react";
import { Box, Check, FileUp, TriangleAlert } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt } from "@/core/format";
import type { HasilIfc } from "@/bim/ifc";
import type { PanelProps } from "./common";
import { mutate, useProject } from "@/state/project";
import { toast } from "@/state/app";
import type * as THREE from "three";

type MeshTerpeta = THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;

export function Bim3dPanel(_: PanelProps) {
  const p = useProject();
  const wadahRef = useRef<HTMLDivElement>(null);
  const bersihRef = useRef<(() => void) | null>(null);
  const meshRef = useRef<Map<number, MeshTerpeta>>(new Map());
  const [hasil, setHasil] = useState<HasilIfc | null>(null);
  const [namaBerkas, setNamaBerkas] = useState("");
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [dipilih, setDipilih] = useState<number | null>(null);

  useEffect(() => () => { bersihRef.current?.(); }, []);

  useEffect(() => {
    meshRef.current.forEach((m, id) => m.material.emissive.setHex(id === dipilih ? 0x8a4a00 : 0x000000));
  }, [dipilih, hasil]);

  const gambar = async (h: HasilIfc) => {
    const wadah = wadahRef.current;
    if (!wadah || !h.jaring) return;
    bersihRef.current?.();
    meshRef.current.clear();
    const THREE = await import("three");
    const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
    const lebar = wadah.clientWidth || 640;
    const tinggi = wadah.clientHeight || 420;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(lebar, tinggi);
    wadah.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x11161d);
    const kamera = new THREE.PerspectiveCamera(45, lebar / tinggi, 0.05, 5000);
    const pusat = new THREE.Vector3();
    const kotak = new THREE.Box3();
    const grup = new THREE.Group();
    for (const [idStr, jaring] of Object.entries(h.jaring)) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(jaring.vertices, 3));
      geo.setIndex(jaring.indices);
      geo.computeVertexNormals();
      const [r, g, b, a] = jaring.warna;
      const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(r, g, b),
        side: THREE.DoubleSide,
        transparent: a < 1,
        opacity: a,
      });
      const mesh = new THREE.Mesh(geo, mat) as MeshTerpeta;
      mesh.userData.id = Number(idStr);
      grup.add(mesh);
      meshRef.current.set(Number(idStr), mesh);
      geo.computeBoundingBox();
      if (geo.boundingBox) kotak.union(geo.boundingBox);
    }
    scene.add(grup);
    if (!kotak.isEmpty()) {
      kotak.getCenter(pusat);
      const bola = kotak.getBoundingSphere(new THREE.Sphere());
      const jarak = Math.max(bola.radius * 2.4, 1);
      kamera.position.set(pusat.x + jarak * 0.7, pusat.y + jarak * 0.55, pusat.z + jarak * 0.7);
      kamera.lookAt(pusat);
      const grid = new THREE.GridHelper(Math.max(bola.radius * 4, 10), 20, 0x3a4656, 0x232c38);
      grid.position.y = kotak.min.y;
      scene.add(grid);
    }
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const arah = new THREE.DirectionalLight(0xffffff, 1.6);
    arah.position.set(pusat.x + 20, pusat.y + 30, pusat.z + 12);
    scene.add(arah);
    const kontrol = new OrbitControls(kamera, renderer.domElement);
    kontrol.target.copy(pusat);
    kontrol.update();

    const ray = new THREE.Raycaster();
    const klik = (ev: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1,
      );
      ray.setFromCamera(ndc, kamera);
      const kena = ray.intersectObjects(grup.children, false)[0];
      setDipilih(kena ? (kena.object.userData.id as number) : null);
    };
    renderer.domElement.addEventListener("click", klik);

    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); kontrol.update(); renderer.render(scene, kamera); };
    loop();
    const resize = () => {
      const w = wadah.clientWidth || lebar;
      const hgt = wadah.clientHeight || tinggi;
      kamera.aspect = w / hgt;
      kamera.updateProjectionMatrix();
      renderer.setSize(w, hgt);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wadah);
    bersihRef.current = () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("click", klik);
      kontrol.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = (m as MeshTerpeta).material;
        if (mat) mat.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  };

  const bukaBerkas = async (file: File) => {
    setMemuat(true);
    setGalat(null);
    setNamaBerkas(file.name);
    try {
      const { muatIfc } = await import("@/bim/ifc");
      const data = new Uint8Array(await file.arrayBuffer());
      const h = await muatIfc(data, { wasmPath: "/bim/ifc/", sertakanJaring: true });
      setHasil(h);
      setDipilih(null);
      toast(`IFC ${h.skema}: ${h.elemen.length} elemen struktural terbaca`);
      requestAnimationFrame(() => { void gambar(h); });
    } catch (e) {
      setHasil(null);
      setGalat(e instanceof Error ? e.message : String(e));
    } finally {
      setMemuat(false);
    }
  };

  const pakaiSebagaiModel = () => {
    if (!p || !hasil) return;
    mutate("Impor IFC asli (web-ifc)", (pp) => ({
      ...pp,
      bim: {
        source: "ifc-step",
        revision: (pp.bim?.revision ?? 1) + 1,
        ...(pp.bim ?? {}),
        fileName: namaBerkas,
        elements: hasil.elemen,
        ifcEntities: hasil.entitas,
      },
      hasModel: true,
    }));
    toast(`${hasil.elemen.length} elemen IFC terpasang sebagai model proyek — QTO panel BIM kini memakai geometri asli`);
  };

  const elemenDipilih = hasil?.elemen.find((e) => e.id === dipilih);
  const perKategori = hasil
    ? [...new Set(hasil.elemen.map((e) => e.cat))].map((c) => [c, hasil.elemen.filter((e) => e.cat === c).length] as const)
    : [];

  return (
    <div className="pan">
      <div className="ptool wrap">
        <Box /><b>BIM 3D — IFC Asli (web-ifc + three.js)</b>
        {hasil && <span className="chip">{hasil.skema} · {hasil.elemen.length} elemen</span>}
        {perKategori.map(([c, n]) => <span key={c} className="chip">{c} {n}</span>)}
        <span className="grow" />
        <label className="btn sm">
          <FileUp /> Buka .ifc
          <input
            hidden type="file" accept=".ifc"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void bukaBerkas(f); e.target.value = ""; }}
          />
        </label>
        <button className="btn sm primary" disabled={!hasil || !p} onClick={pakaiSebagaiModel}>
          <Check /> Pakai sebagai model proyek
        </button>
      </div>
      {memuat && <div className="notice">Membaca IFC dengan web-ifc (WASM)…</div>}
      {galat && <div className="notice bad" role="alert"><TriangleAlert /> {galat}</div>}
      <div
        ref={wadahRef}
        className="bim3d-stage"
        style={{ height: 420, background: "#11161d", position: "relative" }}
      >
        {!hasil && !memuat && (
          <div className="empty" style={{ position: "absolute", inset: 0 }}>
            Buka berkas .ifc (ekspor dari Revit/Tekla/ArchiCAD) untuk melihat model 3D asli.
            Berkas .rvt belum didukung — modul WASM RVT sesi sebelumnya belum tersedia di sini.
          </div>
        )}
      </div>
      {hasil && (
        <>
          {hasil.peringatan.map((w) => <div key={w} className="notice"><TriangleAlert /> {w}</div>)}
          {elemenDipilih && (
            <div className="notice">
              <b>{elemenDipilih.mark}</b> · {elemenDipilih.cat} · {elemenDipilih.level} ·
              b×h×L {fmt(elemenDipilih.b, 2)}×{fmt(elemenDipilih.h, 2)}×{fmt(elemenDipilih.len, 2)} m
              {elemenDipilih.material ? ` · ${elemenDipilih.material}` : ""}
              {hasil.kuantitas[elemenDipilih.id]?.volume !== undefined
                ? ` · Qto volume ${fmt(hasil.kuantitas[elemenDipilih.id]!.volume!, 3)} m³` : ""}
            </div>
          )}
          <div className="pan-body" style={{ overflow: "auto", maxHeight: 320 }}>
            <table className="tbl hover">
              <thead><tr><th>ID</th><th>Mark</th><th>Kategori</th><th>Tipe</th><th>Level</th><th className="num">b×h×L (m)</th><th className="num">Qto volume (m³)</th><th>Material</th></tr></thead>
              <tbody>
                {hasil.elemen.map((e) => (
                  <tr key={e.id} className={cls(e.id === dipilih && "sel")} onClick={() => setDipilih(e.id)}>
                    <td className="code">{e.id}</td><td>{e.mark}</td><td>{e.cat}</td><td>{e.type}</td><td>{e.level}</td>
                    <td className="num">{fmt(e.b, 2)}×{fmt(e.h, 2)}×{fmt(e.len, 2)}</td>
                    <td className="num">{hasil.kuantitas[e.id]?.volume !== undefined ? fmt(hasil.kuantitas[e.id]!.volume!, 3) : "—"}</td>
                    <td>{e.material ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
