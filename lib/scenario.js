/* Loads a scenario: map, monsters from the 5etools bestiary, pre-generated heroes. */
"use strict";
const fs = require("fs");
const path = require("path");
const {load, monster} = require("./data");
const {monsterUnit, pcUnit} = require("./units");
const E = require("./engine");
const A = require("./assets");

/** how far a creature sees: scenario light, darkvision, or a torch (40 ft) in the dark */
const visionOf = (st, u) => (st.light === "dark" ? Math.max(u.darkvision || 0, 40) : 120);

const DIR = path.join(__dirname, "..", "scenarios");
const list = () => fs.readdirSync(DIR).filter(f => f.endsWith(".json")).map(f => { const s = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); return {id: s.id, name: s.name, description: s.description, level: s.level}; });
const get = id => JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), "utf8"));

function freeSpawn (st, sc) {
	for (const [x, y] of sc.partySpawns) if (!st.units.some(u => E.alive(u) && u.x === x && u.y === y)) return [x, y];
	for (let y = 0; y < st.map.h; y++) for (let x = 0; x < st.map.w; x++) if (E.canStand(st, {size: 1, x, y}, x, y)) return [x, y];
	return [0, 0];
}

async function build (id, {pregens = true} = {}) {
	await load();
	const sc = get(id);
	const st = E.newState(sc);
	st.scenarioId = id;
	st.partySpawns = sc.partySpawns;
	st.theme = sc.theme;
	st.light = sc.light || (sc.theme === "crypt" ? "dark" : "bright");
	for (const e of sc.enemies) {
		const m = await monster(e.monster, e.source);
		const u = E.addUnit(st, monsterUnit(m, {name: e.name}), {side: "enemy", x: e.x, y: e.y, auto: true});
		dressMonster(st, u, m, e.name);
	}
	// number enemies with the same name
	const count = {};
	for (const u of st.units) count[u.name] = (count[u.name] || 0) + 1;
	const seen = {};
	for (const u of st.units) if (count[u.name] > 1) { seen[u.name] = (seen[u.name] || 0) + 1; u.name = `${u.name} ${seen[u.name]}`; }
	if (pregens) for (const f of sc.pregens || []) addPc(st, JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")), {auto: true, pregen: true});
	return st;
}

function addPc (st, char, {owner = null, auto = false, pregen = false} = {}) {
	const [x, y] = freeSpawn(st, {partySpawns: st.partySpawns || []});
	const u = E.addUnit(st, pcUnit(char), {side: "party", x, y, auto, owner});
	u.pregen = pregen;
	u.vision = visionOf(st, u);
	// pre-generated heroes use art-pack tokens; imported characters keep their own portrait (token only as a fallback)
	u.token = A.tokenFor(A.heroNames(u.race, u.mainClass), {hints: (u.attacks || []).map(a => a.name), creatureSize: u.size});
	if (pregen) u.portrait = null;
	if (st.phase === "combat") { u.initiative = -1; st.order.push(u.id); }
	return u;
}

/** the 5e stat block shown to the DM (only what the sheet needs) */
const STAT_KEYS = ["name", "source", "page", "size", "type", "alignment", "ac", "hp", "speed", "str", "dex", "con", "int", "wis", "cha", "save", "skill", "senses", "passive", "languages", "cr", "resist", "immune", "vulnerable", "conditionImmune", "trait", "action", "bonus", "reaction", "legendary", "legendaryHeader", "mythic", "spellcasting"];
const statblock = m => Object.fromEntries(STAT_KEYS.filter(k => m[k] != null).map(k => [k, m[k]]));

/** token, stat block and vision of a monster on the map */
function dressMonster (st, u, m, display) {
	const same = st.units.filter(o => o !== u && o.source === u.source && o.statName === m.name).length;
	u.statName = m.name;
	const type = String((typeof m.type === "object" ? m.type.type?.choose?.[0] || m.type.type : m.type) || "").toLowerCase() || null;
	u.token = A.tokenFor(A.monsterNames(display, m.name, type), {hints: (u.attacks || []).map(a => a.name), pick: same, creatureSize: u.size, type});
	u.statblock = statblock(m);
	u.vision = visionOf(st, u);
	return u;
}

/** a creature from the bestiary added by the DM */
async function spawn (st, name, source, {side = "enemy", x = null, y = null} = {}) {
	const {monster} = require("./data");
	const m = await monster(name, source);
	let pos = x != null ? [x, y] : null;
	const probe = {size: SIZE[(m.size || ["M"])[0]] || 1};
	if (!pos || !E.canStand(st, {...probe, x: pos[0], y: pos[1]}, pos[0], pos[1])) {
		const cx = Math.floor(st.map.w / 2); const cy = Math.floor(st.map.h / 2);
		let best = null;
		for (let yy = 0; yy < st.map.h; yy++) for (let xx = 0; xx < st.map.w; xx++) if (E.canStand(st, {...probe, x: xx, y: yy}, xx, yy)) { const d = Math.hypot(xx - (pos?.[0] ?? cx), yy - (pos?.[1] ?? cy)); if (!best || d < best.d) best = {d, xx, yy}; }
		if (!best) throw new Error("No free space on the map");
		pos = [best.xx, best.yy];
	}
	const u = E.addUnit(st, monsterUnit(m), {side, x: pos[0], y: pos[1], auto: side !== "party"});
	const n = st.units.filter(o => o.statName === m.name).length;
	if (n) u.name = `${m.name} ${n + 1}`;
	dressMonster(st, u, m, m.name);
	if (st.phase === "combat") {
		u.initiative = require("./dice").d20().natural + u.init + u.scores.dex / 100;
		const order = st.order.map(id => E.unit(st, id));
		let i = order.findIndex(o => o && o.initiative < u.initiative);
		if (i < 0) i = order.length;
		st.order.splice(i, 0, u.id);
		if (i <= st.turn) st.turn++;
		E.log(st, `${u.name} joins the fight (initiative ${Math.floor(u.initiative)}).`);
	} else E.log(st, `${u.name} is added to the map.`);
	return u;
}
const SIZE = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};

module.exports = {list, get, build, addPc, visionOf, spawn, dressMonster};
