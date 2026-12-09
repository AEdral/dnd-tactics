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
	const sc = typeof id === "object" ? id : get(id);
	const st = E.newState(sc);
	st.scenarioId = sc.id || id;
	st.partySpawns = sc.partySpawns;
	st.theme = sc.theme;
	st.light = sc.light || (sc.theme === "crypt" ? "dark" : "bright");
	for (const e of sc.enemies) {
		const m = await monster(e.monster, e.source);
		const side = e.side === "neutral" ? "neutral" : "enemy";
		const u = E.addUnit(st, monsterUnit(m, {name: e.name}), {side, x: e.x, y: e.y, auto: true});
		dressMonster(st, u, m, e.name);
		// an NPC of the dungeon's folder can bring its own picture
		if (e.token) { u.token = {url: String(e.token), scale: u.size, custom: true}; }
		// the DM's own notes on an NPC of the folder (only the DM sees them)
		if (e.notes) u.dmNote = String(e.notes).slice(0, 3000);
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
	// a character made in the Characters page brings its own top-down token
	if (char.token) { u.token = {url: String(char.token), scale: u.size}; u.portrait = null; }
	u.libraryId = char.libraryId || null;
	u.desc = heroDescription(char);
	if (st.phase === "combat") { u.initiative = -1; st.order.push(u.id); }
	return u;
}

/** what the table sees of a hero: race, background, class, the appearance and the notes of the sheet */
function heroDescription (c) {
	const ap = c.appearance || {};
	const look = [["age", "age"], ["height", "height"], ["weight", "weight"], ["eyes", "eyes"], ["hair", "hair"], ["skin", "skin"], ["gender", null], ["faith", "faith"]]
		.filter(([k]) => String(ap[k] || "").trim()).map(([k, l]) => l ? `${l} ${String(ap[k]).trim()}` : String(ap[k]).trim());
	const name = x => (typeof x === "object" && x ? x.name : x) || "";
	const who = [name(c.subrace), name(c.race), name(c.background)].filter(Boolean).join(" ");
	const out = [who, look.length ? `Appearance: ${look.join(", ")}.` : "", String(c.notes || "").trim()].filter(Boolean).join("\n\n");
	return out.slice(0, 3000) || null;
}

/** the 5e stat block shown to the DM (only what the sheet needs) */
const STAT_KEYS = ["name", "source", "page", "size", "type", "alignment", "ac", "hp", "speed", "str", "dex", "con", "int", "wis", "cha", "save", "skill", "senses", "passive", "languages", "cr", "resist", "immune", "vulnerable", "conditionImmune", "trait", "action", "bonus", "reaction", "legendary", "legendaryHeader", "mythic", "spellcasting"];
const statblock = m => Object.fromEntries(STAT_KEYS.filter(k => m[k] != null).map(k => [k, m[k]]));

/** token, stat block and vision of a monster on the map */
function dressMonster (st, u, m, display) {
	const same = st.units.filter(o => o !== u && o.source === u.source && o.statName === m.name).length;
	u.statName = m.name;
	const type = String((typeof m.type === "object" ? m.type.type?.choose?.[0] || m.type.type : m.type) || "").toLowerCase() || null;
	const hints = (u.attacks || []).map(a => a.name).concat(u.spells?.length ? ["magic", "staff", "spellbook", "wand"] : []);
	u.token = A.tokenFor(A.monsterNames(display, m.name, type), {hints, pick: same, creatureSize: u.size, type});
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

/* ====================== dungeons: a series of fights on maps of the library ====================== */

const LIB = require("./library");
const DG = require("./dungeon");
/** the scenario object of fight i of a dungeon (its map comes from the library) */
function fightScenario (dungeon, i) {
	const f = dungeon.fights[i];
	if (!f) throw new Error("No such fight");
	const map = LIB.get("maps", f.mapId);
	if (!map) throw new Error(`The map of “${f.name || `fight ${i + 1}`}” was deleted`);
	const light = f.light && f.light !== "map" ? f.light : map.light || (map.theme === "crypt" ? "dark" : "bright");
	return {id: `${dungeon.id}#${i}`, name: `${dungeon.name || "Dungeon"} — ${f.name || `Fight ${i + 1}`}`, description: f.description || dungeon.description || "",
		theme: map.theme || "crypt", light, map: {w: map.w, h: map.h, tiles: map.tiles, props: map.props || [], name: map.name, ...(map.floor ? {floor: map.floor} : {})}, partySpawns: map.partySpawns?.length ? map.partySpawns : [],
		// creatures of the NPC folder take their name, stat block and picture from the folder
		enemies: (f.enemies || []).map(e => {
			const npc = e.npc && (dungeon.npcs || []).find(n => n.id === e.npc);
			return npc ? {...e, monster: npc.monster, source: npc.source, name: e.name || npc.name, token: npc.token || null, notes: npc.notes || ""} : e;
		})};
}

/** what a hero keeps from one fight to the next: hit points, spent slots and uses, hit dice… */
const CARRY = ["hp", "temp", "slots", "sorcery", "usesUsed", "secondWind", "favored", "felineAgility", "hitDice", "spells", "dead", "death", "stable",
	"owner", "auto", "token", "portrait", "tokenScale", "tokenDefault", "facing", "libraryId", "pregen", "policy", "exhaustion"];
function carryParty (from, to) {
	const heroes = from.units.filter(u => u.side === "party" && u.kind === "pc");
	for (const old of heroes) {
		const base = JSON.parse(JSON.stringify(old));
		const [x, y] = freeSpawn(to, {partySpawns: to.partySpawns || []});
		const u = E.addUnit(to, base, {side: "party", x, y, auto: old.auto, owner: old.owner});
		for (const k of CARRY) if (old[k] !== undefined) u[k] = JSON.parse(JSON.stringify(old[k]));
		// spells and effects of the last fight are over (Mage Armor lasts 8 hours)
		u.conditions = (old.conditions || []).filter(c => c.name === "mage armor").map(c => ({...c, from: u.id}));
		u.concentration = null; u.sustained = []; u.initiative = null; u.reactionUsed = false; u.hidden = false;
		u.vision = visionOf(to, u);
	}
	return heroes.length;
}

async function buildFight (dungeon, i, {from = null, party = []} = {}) {
	const st = await build(fightScenario(dungeon, i), {pregens: false});
	if (from) carryParty(from, st);
	else {
		// the heroes chosen for this fight (all the party when none is chosen), with the status saved in the dungeon
		const who = dungeon.fights[i].party?.length ? party.filter(c => dungeon.fights[i].party.includes(c.id)) : party;
		for (const c of who) {
			const u = addPc(st, {...c, libraryId: c.id}, {auto: false});
			DG.apply(u, dungeon.status?.[c.id]);
		}
	}
	const f = dungeon.fights[i]; const lv = f.level || i + 1;
	st.dungeon = {id: dungeon.id, name: dungeon.name, index: i, count: dungeon.fights.length, fight: f.name || `Fight ${i + 1}`, fightId: f.id,
		level: lv, levels: Math.max(...dungeon.fights.map(x => x.level || 1), dungeon.levels || 1), levelName: dungeon.levelNames?.[lv] || ""};
	return st;
}

/* ====================== rests (PHB ch. 8) ====================== */

/** short rest: warlock pact slots, Second Wind, Favored by the Gods come back; hit dice can then be spent one by one */
// the rests are in ./rest.js (pure: they also run on the online session server)
const {shortRest, spendHitDie, longRest} = require("./rest");

module.exports = {list, get, build, addPc, visionOf, spawn, dressMonster, fightScenario, buildFight, carryParty, shortRest, spendHitDie, longRest};
