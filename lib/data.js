/* 5etools data on the server: the rules libraries of the "5etools Characters" extension (lib/cs5e) run here too,
 * so imported characters get exactly the same stats as on the sheet. Data comes from 5e.tools (or a local mirror,
 * DATA_DIR=path/to/5etools-src/data) and is cached in ./cache. */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const BASE = process.env.DATA_URL || "https://5e.tools/data/";
const LOCAL = process.env.DATA_DIR || null;
const CACHE = path.resolve(process.env.CACHE_DIR || path.join(__dirname, "..", "cache"));

globalThis.document = globalThis.document || {addEventListener () {}, createElement: () => ({})};
for (const f of ["util.js", "render.js", "data.js", "rules.js", "actions.js"]) vm.runInThisContext(fs.readFileSync(path.join(__dirname, "cs5e", f), "utf8"), {filename: f});
const CS = globalThis.CS5E;
const D = CS.data;

/** a file of the 5etools data folder, as text: local mirror, ./cache, or downloaded once from 5e.tools */
async function fetchRaw (p) {
	if (LOCAL) return fs.readFileSync(path.join(LOCAL, p), "utf8");
	const file = path.join(CACHE, p.replace(/[\\/]/g, "__"));
	if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
	const r = await fetch(BASE + p, {headers: {"user-agent": "dnd-tactics"}});
	if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
	const txt = await r.text();
	fs.mkdirSync(CACHE, {recursive: true});
	fs.writeFileSync(file, txt);
	return txt;
}
async function fetchJson (p) { return JSON.parse(await fetchRaw(p)); }

/** a file of the 5etools site itself (css, fonts, images) for the character builder: local mirror or 5e.tools, cached */
const SITE = process.env.SITE_DIR || (LOCAL ? path.join(LOCAL, "..") : null);
async function siteFile (p) {
	if (SITE) { const f = path.join(SITE, p); return fs.existsSync(f) ? fs.readFileSync(f) : null; }
	const file = path.join(CACHE, "site", p.replace(/[\\/]/g, "__"));
	if (fs.existsSync(file)) return fs.readFileSync(file);
	let r = null;
	try { r = await fetch("https://5e.tools/" + p, {headers: {"user-agent": "dnd-tactics"}}); } catch (e) { return null; }
	if (!r.ok) return null;
	const buf = Buffer.from(await r.arrayBuffer());
	fs.mkdirSync(path.dirname(file), {recursive: true});
	fs.writeFileSync(file, buf);
	return buf;
}
D.fetchJson = fetchJson;

let ready = null;
const bestiary = new Map(); // source -> monsters
let bIndex = null;

async function load () {
	if (!ready) ready = (async () => { await D.load(); bIndex = await fetchJson("bestiary/index.json"); for (const src of ["TCE", "MM"]) await monsters0(src).catch(() => null); })();
	return ready;
}

async function monsters (source) { await load(); return monsters0(source); }
async function monsters0 (source) {
	if (bestiary.has(source)) return bestiary.get(source);
	const file = bIndex[source];
	if (!file) throw new Error(`No bestiary for source ${source}`);
	const list = (await fetchJson(`bestiary/${file}`)).monster || [];
	bestiary.set(source, list);
	return list;
}

/** monster by name/source, with _copy resolved (simple merge) */
async function monster (name, source = "MM") {
	const list = await monsters(source);
	let m = list.find(x => x.name.toLowerCase() === name.toLowerCase());
	if (!m) throw new Error(`Monster not found: ${name} (${source})`);
	if (m._copy) {
		const base = await monster(m._copy.name, m._copy.source);
		m = {...base, ...m, _copy: undefined};
	}
	return m;
}

const spell = (name, source) => D.spells.find(s => s.name.toLowerCase() === String(name).toLowerCase() && (!source || s.source.toLowerCase() === source.toLowerCase()))
	|| D.spells.find(s => s.name.toLowerCase() === String(name).toLowerCase() && ["PHB", "XGE", "TCE"].includes(s.source))
	|| D.spells.find(s => s.name.toLowerCase() === String(name).toLowerCase());

const cachedMonsters = source => bestiary.get(source) || null;

/** the bestiary for the DM ("Add creature"): the 2014 books, one entry per name (the first book wins) */
const SEARCH_SOURCES = ["MM", "VGM", "MTF", "TCE", "XGE", "FTD", "BGG", "MPMM", "ERLW", "MOT", "GGR", "EGW", "SCC", "BAM", "CoS", "ToA", "OotA", "SKT", "PotA", "TftYP", "WDH", "WDMM", "BGDIA", "IDRotF", "WBtW", "CRCotN", "PaBTSO", "PHB", "DMG"];
let allMonsters = null;
const crNum = cr => { const c = typeof cr === "object" ? cr?.cr : cr; if (c == null || c === "Unknown") return 99; return String(c).includes("/") ? Number(String(c).split("/")[0]) / Number(String(c).split("/")[1]) : Number(c); };
async function searchMonsters (q = "") {
	await load();
	if (!allMonsters) {
		const seen = new Map(); const raw = new Map();
		for (const src of SEARCH_SOURCES) {
			if (!bIndex[src]) continue;
			for (const m of await monsters0(src).catch(() => [])) raw.set(`${m.name}|${m.source}`.toLowerCase(), m);
		}
		// "_copy" entries (a variant of another monster) take what they don't say from the original
		const full = (m, depth = 0) => {
			if (!m._copy || depth > 4) return m;
			const base = raw.get(`${m._copy.name}|${m._copy.source}`.toLowerCase());
			return base ? {...full(base, depth + 1), ...m} : m;
		};
		for (const src of SEARCH_SOURCES) {
			if (!bIndex[src]) continue;
			for (const m0 of await monsters0(src).catch(() => [])) {
				const m = full(m0);
				if (seen.has(m.name.toLowerCase()) || m.summonedBySpell || m.summonedByClass || !m.hp || !m.type) continue;
				const t = typeof m.type === "object" ? m.type.type : m.type;
				const type = String(t?.choose ? t.choose[0] : t).toLowerCase();
				seen.set(m.name.toLowerCase(), {name: m.name, source: m.source, cr: typeof m.cr === "object" ? m.cr.cr : m.cr, crn: crNum(m.cr), size: (m.size || [])[0], type});
			}
		}
		allMonsters = [...seen.values()].sort((a, b) => a.type.localeCompare(b.type) || a.crn - b.crn || a.name.localeCompare(b.name));
	}
	q = q.toLowerCase();
	return q ? allMonsters.filter(m => m.name.toLowerCase().includes(q)) : allMonsters;
}
module.exports = {CS, D, load, monster, spell, fetchJson, fetchRaw, siteFile, cachedMonsters, searchMonsters};
