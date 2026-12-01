// Developer tool (not part of the backend or the runtime bundle).
// Downloads CC0 assets listed in manifest.json from Poly Haven (no login), optimises them,
// writes frontend/public/assets/**, assets.lock.json and frontend/ASSET_CREDITS.md.
// Usage: node scripts/assets/fetch-assets.mjs
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const outDir = path.join(root, "public", "assets");
const manifest = JSON.parse(fs.readFileSync(path.join(here, "manifest.json"), "utf8"));
const cli = path.join(root, "node_modules", "@gltf-transform", "cli", "bin", "cli.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "heytype-assets-"));
const API = manifest.source.api;
const MAX_TEX = 1024;

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const getJson = async (u) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`${u} -> ${r.status}`);
  return r.json();
};
const getBuf = async (u) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`${u} -> ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const authorsOf = (info) => Object.keys(info.authors ?? {}).join(", ") || "Poly Haven";

// Poly Haven's license page states CC0 for all assets; fail if that is no longer true.
const licenseHtml = await (await fetch(manifest.license.polyhavenLicensePage)).text();
if (!/CC0/.test(licenseHtml)) throw new Error("Poly Haven license page no longer mentions CC0");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "models"), { recursive: true });
fs.mkdirSync(path.join(outDir, "textures"), { recursive: true });

const files = [];

for (const m of manifest.models) {
  const info = await getJson(`${API}/info/${m.id}`);
  if (info.type !== 2) throw new Error(`${m.id} is not a model`);
  const f = await getJson(`${API}/files/${m.id}`);
  const g = f.gltf?.["1k"]?.gltf;
  if (!g) throw new Error(`${m.id}: no 1k gltf`);
  const dir = path.join(tmp, m.id);
  fs.mkdirSync(dir, { recursive: true });
  const gltfPath = path.join(dir, `${m.id}.gltf`);
  fs.writeFileSync(gltfPath, await getBuf(g.url));
  for (const [rel, meta] of Object.entries(g.include)) {
    const dest = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, await getBuf(meta.url));
  }
  const out = path.join(outDir, "models", `${m.id}.glb`);
  // Keep the node hierarchy and names (scenes look up named objects): no flatten/join/palette/simplify.
  execFileSync(
    process.execPath,
    [cli, "optimize", gltfPath, out, "--compress", "meshopt", "--texture-compress", "webp",
      "--texture-size", String(MAX_TEX), "--flatten", "false", "--join", "false",
      "--palette", "false", "--simplify", "false", "--instance", "false"],
    { stdio: "inherit" },
  );
  const buf = fs.readFileSync(out);
  files.push({
    path: `models/${m.id}.glb`, kind: "model", assetId: m.id, name: info.name, author: authorsOf(info),
    sourceUrl: `https://polyhaven.com/a/${m.id}`, license: "CC0-1.0", scenes: m.scenes, use: m.use,
    bytes: buf.length, sha256: sha256(buf),
  });
  console.log(`model ${m.id}: ${buf.length} bytes`);
}

const maps = [["Diffuse", "diff"], ["nor_gl", "nor"], ["arm", "arm"]];
for (const t of manifest.textures) {
  const info = await getJson(`${API}/info/${t.id}`);
  if (info.type !== 1) throw new Error(`${t.id} is not a texture`);
  const f = await getJson(`${API}/files/${t.id}`);
  for (const [key, suffix] of maps) {
    const src = f[key]?.["1k"]?.jpg?.url;
    if (!src) throw new Error(`${t.id}: no 1k jpg for ${key}`);
    const raw = await getBuf(src);
    const webp = await sharp(raw)
      .resize(MAX_TEX, MAX_TEX, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    const rel = `textures/${t.id}_${suffix}.webp`;
    fs.writeFileSync(path.join(outDir, rel), webp);
    files.push({
      path: rel, kind: "texture", assetId: t.id, name: `${info.name} (${suffix})`, author: authorsOf(info),
      sourceUrl: `https://polyhaven.com/a/${t.id}`, license: "CC0-1.0", scenes: t.scenes, use: t.use,
      bytes: webp.length, sha256: sha256(webp),
    });
  }
  console.log(`texture ${t.id}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

// Per-scene totals (an asset shared by several scenes counts toward each).
const perScene = {};
for (const f of files) for (const s of f.scenes) perScene[s] = (perScene[s] ?? 0) + f.bytes;
const total = files.reduce((n, f) => n + f.bytes, 0);
const SCENE_BUDGET = 6 * 1024 * 1024;
const TOTAL_BUDGET = 25 * 1024 * 1024;
for (const [s, n] of Object.entries(perScene)) if (n > SCENE_BUDGET) console.warn(`BUDGET: scene ${s} ${n} > 6 MB`);
if (total > TOTAL_BUDGET) console.warn(`BUDGET: total ${total} > 25 MB`);

fs.writeFileSync(
  path.join(here, "assets.lock.json"),
  JSON.stringify({ license: manifest.license.id, totalBytes: total, perSceneBytes: perScene, files }, null, 2) + "\n",
);

const mb = (n) => (n / 1048576).toFixed(2);
const lines = [];
lines.push("# Asset credits", "");
lines.push("Every file under `frontend/public/assets/` is listed here. All assets are licensed CC0 1.0 Universal");
lines.push(`(${manifest.license.url}), were downloaded without login from Poly Haven (https://polyhaven.com, license page ${manifest.license.polyhavenLicensePage}),`);
lines.push("and are served from `/assets/` only (no runtime third-party requests). Generated by `node scripts/assets/fetch-assets.mjs`.", "");
lines.push("| File | Asset | Author | Source URL | License | SHA-256 | Bytes |", "|---|---|---|---|---|---|---|");
for (const f of files) {
  lines.push(`| \`${f.path}\` | ${f.name} (\`${f.assetId}\`) | ${f.author} | ${f.sourceUrl} | CC0-1.0 | \`${f.sha256}\` | ${f.bytes} |`);
}
lines.push("", "## Size budget (design: at most 6 MB per Scene, 25 MB total)", "", "| Scene | MB |", "|---|---|");
for (const [s, n] of Object.entries(perScene).sort()) lines.push(`| ${s} | ${mb(n)} |`);
lines.push(`| **total** | **${mb(total)}** |`, "");
lines.push("## Procedural props (no downloaded file; built from geometry in task 23.5)", "");
for (const p of manifest.procedural) lines.push(`- ${p.id}: ${p.note} (${p.scenes.join(", ")})`);
lines.push("", "## Not used", "");
for (const s of manifest.skipped) lines.push(`- ${s.id}: ${s.reason}`);
lines.push("");
fs.writeFileSync(path.join(root, "ASSET_CREDITS.md"), lines.join("\n"));
console.log(`total ${mb(total)} MB`, perScene);
