/* Which creatures of the bestiary have a token of their own in your art packs, and which use a stand-in
 * (a creature of the same type and size). Fix a stand-in by adding a line to assets/overrides.json:
 *   {"strahd von zarovich": "Adversaries/Undead/Vampires/Vampire_Noble_Human_A1_Unarmed_Undead_01.png"}
 * Run: DATA_DIR=... ASSETS_DIR=... node tools/token-report.js [source,source...]   (e.g. MM,VGM,MTF) */
"use strict";
const fs = require("fs"); const path = require("path");
const A = require("../lib/assets");
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data"));
const only = process.argv[2] ? new Set(process.argv[2].split(",").map(s => s.toUpperCase())) : null;
const SZ = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};
if (!A.scan()) { console.error(`No images in ${A.DIR}: put the art packs there (or set ASSETS_DIR).`); process.exit(1); }
const dir = path.join(DATA, "bestiary"); const all = [];
for (const f of fs.readdirSync(dir).filter(f => /^bestiary-.*\.json$/.test(f))) for (const m of JSON.parse(fs.readFileSync(path.join(dir, f))).monster || []) all.push(m);
const by = new Map(all.map(m => [`${m.name}|${m.source}`, m]));
let own = 0; const stand = [];
for (const m of all) {
	if (only && !only.has(String(m.source).toUpperCase())) continue;
	let b = m; for (let i = 0; i < 4 && b._copy; i++) b = by.get(`${b._copy.name}|${b._copy.source}`) || b;
	let ty = m.type || b.type; ty = ty && typeof ty === "object" ? ty.type : ty; if (ty && typeof ty === "object") ty = ty.choose?.[0];
	const t = A.tokenFor(A.monsterNames(m.name, m.name, ty), {creatureSize: SZ[((m.size || b.size) || ["M"])[0]] || 1, type: ty});
	if (t && !t.fallback) own++; else stand.push(`${m.name} (${m.source}, ${ty || "?"}) → ${t ? t.name : "-"}`);
}
console.log(`${own} creatures with their own token, ${stand.length} with a stand-in:`);
console.log(stand.sort().join("\n"));
