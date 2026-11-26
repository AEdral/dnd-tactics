/* Combat engine: D&D 5e (2014) turn structure on a 5-ft grid. The server is authoritative: clients send
 * commands, the engine validates them, rolls the dice and updates the state.
 * Spells with special rules (Haste, Invisibility, Hex, Counterspell, Shield...) follow the PHB text; metamagic,
 * Font of Magic, reactions (Shield, Counterspell, opportunity attacks) and concentration are handled here. */
"use strict";
const dice = require("./dice");
/* the summons of Tasha's spells need the 5etools data and the art pack: only on the Node server. On the online session
 * server (Cloudflare Worker) these modules don't exist and the DM places the creature. Kept out of the bundler's sight. */
const nodeOnly = name => { try { const req = typeof require === "function" ? require : null; return req ? req.call(null, name) : null; } catch (e) { return null; } };

const BLOCK = new Set(["#", "p", "T", "W"]);   // walls, pillars, trees, deep water
const DIFFICULT = new Set(["r", "~", "x", "s"]); // rubble, shallow water, brush, stairs/debris
const COVER = new Set(["T", "p", "c"]);         // trees, pillars, crates/low walls give half cover
const OPAQUE = new Set(["#", "p"]);
const ABN = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = n => (n >= 0 ? `+${n}` : `${n}`);
const ord = n => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || "th"}`;
const META_COST = {careful: 1, distant: 1, empowered: 1, extended: 1, heightened: 3, quickened: 2, subtle: 1, seeking: 2, transmuted: 1};
const TRANSMUTABLE = ["acid", "cold", "fire", "lightning", "poison", "thunder"];
const FONT_COST = {1: 2, 2: 3, 3: 5, 4: 6, 5: 7};

/* ====================== geometry ====================== */

const tile = (st, x, y) => (x < 0 || y < 0 || y >= st.map.h || x >= st.map.w) ? "#" : st.map.tiles[y][x];
const cells = u => { const out = []; for (let dx = 0; dx < u.size; dx++) for (let dy = 0; dy < u.size; dy++) out.push([u.x + dx, u.y + dy]); return out; };
/** distance in feet between two units (closest squares, diagonals = 5 ft) */
function dist (a, b) {
	const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.size - 1, b.x + b.size - 1));
	const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.size - 1, b.y + b.size - 1));
	return Math.max(dx, dy) * 5;
}
const distPt = (u, p) => dist(u, {x: p.x, y: p.y, size: 1});
const center = u => [u.x + u.size / 2, u.y + u.size / 2];

function lineCells ([x0, y0], [x1, y1]) {
	const out = []; const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
	for (let i = 1; i < n; i++) { const x = Math.floor(x0 + (x1 - x0) * i / n); const y = Math.floor(y0 + (y1 - y0) * i / n); if (!out.length || out[out.length - 1][0] !== x || out[out.length - 1][1] !== y) out.push([x, y]); }
	return out;
}
function sight (st, a, b) {
	const ca = center(a); const cb = b.size ? center(b) : [b.x + 0.5, b.y + 0.5];
	let cover = 0;
	for (const [x, y] of lineCells(ca, cb)) {
		if (a.size && cells(a).some(([cx, cy]) => cx === x && cy === y)) continue;
		if (b.size && cells(b).some(([cx, cy]) => cx === x && cy === y)) continue;
		const t = tile(st, x, y);
		if (OPAQUE.has(t)) return {los: false, cover: 0};
		if (COVER.has(t)) cover = Math.max(cover, 2);
		if (st.units.some(u => u !== a && u !== b && u.hp > 0 && !u.dead && cells(u).some(([cx, cy]) => cx === x && cy === y))) cover = Math.max(cover, 2);
	}
	return {los: true, cover};
}

const alive = u => !u.dead && !(u.kind !== "pc" && u.hp <= 0);
const conscious = u => alive(u) && u.hp > 0;
const eff = (u, c) => u.conditions.find(x => x.name === c);
const has = (u, c) => u.conditions.some(x => x.name === c);
const incapacitated = u => !conscious(u) || ["paralyzed", "stunned", "unconscious", "incapacitated", "petrified"].some(c => has(u, c));
const hostile = (a, b) => a.side !== b.side;
const enemiesOf = (st, u) => st.units.filter(o => conscious(o) && hostile(u, o) && !o.hidden);
const unit = (st, id) => st.units.find(u => u.id === id);
/** can `a` see `b` (invisible creatures are unseen unless outlined by Faerie Fire) */
const sees = (st, a, b) => !(has(b, "invisible") && !has(b, "outlined")) && sight(st, a, b).los;

function acOf (u) {
	let ac = u.ac;
	if (has(u, "mage armor") && !u.armored) ac = Math.max(ac, 13 + (u.mods?.dex || 0) + (u.acItems || 0));
	if (has(u, "hasted")) ac += 2;
	if (has(u, "shielded")) ac += 5;
	if (has(u, "shield of faith")) ac += 2;
	if (has(u, "slowed")) ac -= 2;
	return ac;
}

function occupiedBy (st, x, y, except) { return st.units.find(u => u !== except && alive(u) && (u.hp > 0 || u.kind === "pc") && cells(u).some(([cx, cy]) => cx === x && cy === y)); }
function canStand (st, u, x, y) {
	for (let dx = 0; dx < u.size; dx++) for (let dy = 0; dy < u.size; dy++) {
		if (BLOCK.has(tile(st, x + dx, y + dy))) return false;
		if (occupiedBy(st, x + dx, y + dy, u)) return false;
	}
	return true;
}
function stepCost (st, u, x, y) {
	let c = 5;
	for (let dx = 0; dx < u.size; dx++) for (let dy = 0; dy < u.size; dy++) {
		const t = tile(st, x + dx, y + dy);
		if (BLOCK.has(t) && !(u.fly && t === "W")) return Infinity;
		if (DIFFICULT.has(t) && !u.fly) c = 10;
		const o = occupiedBy(st, x + dx, y + dy, u);
		if (o && conscious(o) && hostile(u, o) && Math.abs(o.size - u.size) < 2) return Infinity;
		if (o) c = Math.max(c, 10);
	}
	if (has(u, "prone")) c *= 2;
	return c;
}
function reach (st, u, maxFeet) {
	const key = (x, y) => `${x},${y}`;
	const best = new Map([[key(u.x, u.y), {cost: 0, prev: null, x: u.x, y: u.y}]]);
	const q = [[0, u.x, u.y]];
	while (q.length) {
		q.sort((a, b) => a[0] - b[0]);
		const [c, x, y] = q.shift();
		if (c > (best.get(key(x, y))?.cost ?? Infinity)) continue;
		for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
			const nx = x + dx; const ny = y + dy;
			if (dx && dy && (BLOCK.has(tile(st, x + dx, y)) && BLOCK.has(tile(st, x, y + dy)))) continue;
			const nc = c + stepCost(st, u, nx, ny);
			if (nc > maxFeet) continue;
			if (nc < (best.get(key(nx, ny))?.cost ?? Infinity)) { best.set(key(nx, ny), {cost: nc, prev: key(x, y), x: nx, y: ny}); q.push([nc, nx, ny]); }
		}
	}
	return best;
}
function pathTo (map, x, y) {
	const path = []; let k = `${x},${y}`;
	while (k && map.get(k)) { const n = map.get(k); path.unshift([n.x, n.y, n.cost]); k = n.prev; }
	return path;
}

/* ====================== game state ====================== */

function newState (scenario) {
	return {
		map: clone(scenario.map), name: scenario.name, units: [], round: 0, turn: -1, order: [], phase: "setup",
		log: [], seq: 0, budget: null, nextId: 1, rules: "2014", description: scenario.description || "", zones: [],
	};
}

function addUnit (st, base, {side, x, y, auto = side !== "party", owner = null, name}) {
	const u = {
		...clone(base), id: `u${st.nextId++}`, side, x, y, auto, owner, name: name || base.name,
		hp: base.maxHp, temp: 0, conditions: [], dead: false, death: {s: 0, f: 0}, stable: false, reactionUsed: false,
		initiative: null, concentration: null, hidden: false, usesUsed: {}, sustained: [],
		policy: base.policy || {opportunity: true, shield: true, counterspell: 1, favored: true},
	};
	for (const s of u.specials || []) s.ready = true;
	st.units.push(u);
	return u;
}

function log (st, text, extra = {}) {
	const e = {i: st.seq++, round: st.round, text, ...extra};
	if (st.ev && e.ev == null) e.ev = st.ev.id;   // a line of the action being played (see command())
	st.log.push(e);
	if (st.log.length > 500) st.log.splice(0, st.log.length - 500);
	return e;
}

const current = st => (st.phase === "combat" ? unit(st, st.order[st.turn]) : null);

function startCombat (st) {
	for (const u of st.units.filter(alive)) {
		if (u.summonedBy) continue;
		const r = dice.d20();
		u.initiative = r.natural + u.init + (u.scores.dex / 100);
		log(st, `${u.name} rolls initiative: ${r.natural} ${fmt(u.init)} = ${r.natural + u.init}`);
	}
	st.order = st.units.filter(u => alive(u) && !u.summonedBy).sort((a, b) => b.initiative - a.initiative).map(u => u.id);
	st.phase = "combat"; st.round = 1; st.turn = -1;
	log(st, "Combat begins!", {kind: "header"});
	return nextTurn(st);
}

function nextTurn (st) {
	const prev = current(st);
	if (prev) endOfTurn(st, prev);
	if (checkEnd(st)) return st;
	for (let i = 0; i < st.order.length + 1; i++) {
		st.turn++;
		if (st.turn >= st.order.length) { st.turn = 0; st.round++; log(st, `Round ${st.round}`, {kind: "header"}); }
		const u = current(st);
		if (u && alive(u)) break;
	}
	startOfTurn(st, current(st));
	return st;
}

function startOfTurn (st, u) {
	u.reactionUsed = false;
	u.dodging = false;
	removeCondition(st, u, "shielded");
	const lethargic = has(u, "lethargic");
	let speed = u.speed;
	if (has(u, "hasted")) speed *= 2;
	if (has(u, "slowed")) speed = Math.floor(speed / 2);
	st.budget = {uid: u.id, move: speed, speed, action: 1, bonus: 1, attacksLeft: 0, hasteAction: has(u, "hasted") ? 1 : 0, sneakUsed: false, genieUsed: false, disengaged: false, castLeveled: false, moved: 0};
	const b = st.budget;
	if (lethargic) { b.move = 0; b.action = 0; b.bonus = 0; b.hasteAction = 0; log(st, `${u.name} is lethargic after Haste ends and can't move or act this turn.`); removeCondition(st, u, "lethargic"); }
	if (has(u, "slowed")) { b.bonus = 0; u.reactionUsed = true; }
	if (["paralyzed", "stunned", "unconscious", "incapacitated"].some(c => has(u, c))) { b.action = 0; b.bonus = 0; b.move = 0; b.hasteAction = 0; }
	for (const c of u.conditions.filter(c => c.name === "grappled")) { const g = unit(st, c.from); if (!g || !conscious(g) || incapacitated(g) || dist(g, u) > 5) removeCondition(st, u, "grappled", c.from); }
	if (["grappled", "restrained"].some(c => has(u, c)) || has(u, "hypnotized")) b.move = 0;
	for (const s of u.specials || []) if (!s.ready && s.recharge) {
		const r = dice.rnd(6);
		if (r >= s.recharge) { s.ready = true; log(st, `${u.name}: ${s.name} recharges (rolled ${r}).`); }
	}
	log(st, `— ${u.name}'s turn —`, {kind: "turn", uid: u.id});
	if (u.kind === "pc" && u.hp <= 0 && !u.dead && !u.stable) deathSave(st, u);
	// lingering areas: Stinking Cloud, Spirit Guardians
	for (const z of st.zones || []) zoneStartTurn(st, z, u);
	if (has(u, "commanded")) { b.move = 0; b.action = 0; b.bonus = 0; b.hasteAction = 0; log(st, `${u.name} obeys the command and loses its turn.`); removeCondition(st, u, "commanded"); }
	if (has(u, "suggested")) { b.action = 0; b.bonus = 0; b.hasteAction = 0; log(st, `${u.name} follows the suggestion instead of fighting.`); }
}

function endOfTurn (st, u) {
	const b = st.budget;
	if (u.felineAgility && b && b.uid === u.id && b.moved === 0) u.felineAgility.ready = true;
	for (const c of [...u.conditions]) {
		if (c.repeatSave && conscious(u)) {
			const r = saveRoll(st, u, c.save, c.dc, {src: c.from});
			if (r.ok) { removeCondition(st, u, c.name, c.from); log(st, `${u.name} shakes off ${c.name}.`); concCleanup(st, c); }
		}
	}
}

function checkEnd (st) {
	if (st.phase !== "combat") return false;
	const foes = st.units.filter(u => u.side === "enemy" && conscious(u));
	if (!foes.length) { st.phase = "ended"; st.winner = "party"; log(st, "Victory! All enemies are defeated.", {kind: "header"}); return true; }
	if (!st.units.some(u => u.side === "party" && conscious(u))) { st.phase = "ended"; st.winner = "enemy"; log(st, "The party has fallen.", {kind: "header"}); return true; }
	return false;
}

/* ====================== rolls ====================== */

function blessBane (st, u, label) {
	let n = 0; const why = [];
	if (has(u, "blessed")) { const r = dice.roll("1d4"); n += r.total; why.push(`Bless +${r.total}`); }
	if (has(u, "baned")) { const r = dice.roll("1d4"); n -= r.total; why.push(`Bane -${r.total}`); }
	void label;
	return {n, why};
}

/** Favored by the Gods (Divine Soul): 2d4 to a failed save or missed attack, once per short rest */
function favored (st, u, total, need, what) {
	if (!u.favored || u.favored.used || !u.policy?.favored || need - total > 8 || need - total <= 0) return 0;
	const r = dice.roll("2d4");
	u.favored.used = true;
	log(st, `  ${u.name} calls on Favored by the Gods: +${r.total} to the ${what} (${r.text}).`, {kind: "spell"});
	return r.total;
}

function saveRoll (st, u, abil, dc, {adv = 0, auto = false, src = null, conc = false} = {}) {
	if (auto) { log(st, `${u.name} automatically succeeds on the ${ABN[abil]} save (Careful Spell).`, {save: abil, ok: true, to: u.id, conc: !!conc}); return {ok: true, total: dc}; }
	if (["str", "dex"].includes(abil) && ["paralyzed", "stunned", "unconscious", "petrified"].some(c => has(u, c))) {
		log(st, `${u.name} automatically fails the ${ABN[abil]} save.`, {save: abil, ok: false, to: u.id, conc: !!conc});
		return {ok: false, total: 0};
	}
	let a = adv;
	if (abil === "dex" && (u.dodging || has(u, "hasted"))) a += 1;
	if (abil === "dex" && (has(u, "restrained") || has(u, "slowed"))) a -= 1;
	const r = dice.d20(Math.sign(a));
	const bb = blessBane(st, u);
	let total = r.natural + (u.saves?.[abil] ?? 0) + bb.n - (abil === "dex" && has(u, "slowed") ? 2 : 0);
	let ok = total >= dc;
	const line = log(st, `${u.name} ${ABN[abil]} save: ${r.text} ${fmt(u.saves?.[abil] ?? 0)}${bb.why.length ? ` (${bb.why.join(", ")})` : ""} = ${total} vs DC ${dc} → ${ok ? "success" : "failure"}`, {kind: "roll", save: abil, ok, to: u.id, conc: !!conc});
	if (!ok) { const f = favored(st, u, total, dc, "save"); if (f) { total += f; ok = total >= dc; if (ok) { line.ok = true; log(st, `  … ${total}: success!`); } } }
	void src;
	return {ok, total};
}

function deathSave (st, u) {
	const r = dice.d20();
	if (r.natural === 20) { u.hp = 1; u.death = {s: 0, f: 0}; removeCondition(st, u, "unconscious"); log(st, `${u.name} rolls a natural 20 on the death save and regains 1 HP!`, {kind: "crit"}); return; }
	if (r.natural === 1) u.death.f += 2; else if (r.natural >= 10) u.death.s += 1; else u.death.f += 1;
	log(st, `${u.name} death save: ${r.natural} → ${u.death.s} successes, ${u.death.f} failures`, {kind: "roll"});
	if (u.death.f >= 3) { u.dead = true; log(st, `${u.name} dies.`, {kind: "death"}); }
	else if (u.death.s >= 3) { u.stable = true; log(st, `${u.name} is stable.`); }
}

const INCAP = ["paralyzed", "stunned", "unconscious", "incapacitated", "petrified"];
function addCondition (st, u, name, extra = {}) {
	if ((u.condImmune || []).includes(name)) { log(st, `${u.name} is immune to ${name}.`); return false; }
	u.conditions.push({name, ...extra});
	if (INCAP.includes(name) && u.concentration) dropConcentration(st, u);
	return true;
}
function removeCondition (st, u, name, from) {
	u.conditions = u.conditions.filter(c => !(c.name === name && (!from || c.from === from)));
}

/** ends a concentration spell and everything that depends on it */
function dropConcentration (st, u, why = "") {
	if (!u.concentration) return;
	const tag = `${u.id}:${u.concentration.key}`;
	log(st, `${u.name} loses concentration on ${u.concentration.name}${why ? ` (${why})` : ""}.`, {kind: "cond"});
	for (const o of st.units) {
		for (const c of o.conditions.filter(c => c.conc === tag)) {
			if (c.name === "hasted") { o.conditions.push({name: "lethargic"}); log(st, `  ${o.name}'s Haste ends: a wave of lethargy sweeps over it.`); }
			if (c.name === "dominated") { o.side = c.origSide; o.owner = c.origOwner; o.auto = c.origAuto; log(st, `  ${o.name} is no longer dominated.`); }
		}
		o.conditions = o.conditions.filter(c => c.conc !== tag);
	}
	st.zones = (st.zones || []).filter(z => z.conc !== tag);
	u.sustained = (u.sustained || []).filter(s => s.conc !== tag);
	for (const s of st.units.filter(x => x.summonedBy === u.id && x.conc === tag)) { s.dead = true; s.hp = 0; log(st, `  ${s.name} vanishes.`); }
	u.concentration = null;
}

function damage (st, u, amount, type, {crit = false, src = null} = {}) {
	if (u.dead || (u.kind !== "pc" && u.hp <= 0)) return 0;
	let n = amount;
	if (u.immune?.includes(type)) { log(st, `${u.name} is immune to ${type}.`); return 0; }
	if (u.resist?.includes(type)) n = Math.floor(n / 2);
	if (u.vuln?.includes(type)) n *= 2;
	if (n <= 0) return 0;
	const attacker = src ? unit(st, src) : null;
	// Sanctuary ends when the warded creature hurts someone; conditions that end on damage
	if (attacker) removeCondition(st, attacker, "warded");
	for (const c of [...u.conditions]) {
		if (c.endsOnDamage) { removeCondition(st, u, c.name, c.from); if (c.name === "asleep") removeCondition(st, u, "unconscious", c.from); if (c.name === "hypnotized") { removeCondition(st, u, "charmed", c.from); removeCondition(st, u, "incapacitated", c.from); } log(st, `  ${u.name} is no longer ${c.name}.`); }
		if (c.name === "suggested" && attacker && !hostile(attacker, unit(st, c.from) || attacker)) { removeCondition(st, u, "suggested"); removeCondition(st, u, "charmed", c.from); log(st, `  The suggestion on ${u.name} is broken.`); }
	}
	if (u.kind === "pc" && u.hp <= 0 && !u.dead) {
		u.death.f += crit ? 2 : 1; u.stable = false;
		log(st, `${u.name} takes damage while down: ${u.death.f} death save failures.`);
		if (u.death.f >= 3) { u.dead = true; log(st, `${u.name} dies.`, {kind: "death"}); }
		return n;
	}
	const fromTemp = Math.min(u.temp, n); u.temp -= fromTemp;
	const rest = n - fromTemp;
	const before = u.hp;
	u.hp = Math.max(0, u.hp - rest);
	if (u.hp === 0) {
		if (u.undeadFortitude && type !== "radiant" && !crit) {
			const r = saveRoll(st, u, "con", 5 + rest, {conc: true});
			if (r.ok) { u.hp = 1; log(st, `${u.name}'s Undead Fortitude keeps it standing!`, {kind: "death"}); return n; }
		}
		if (u.kind === "pc") {
			if (rest - before >= u.maxHp) { u.dead = true; log(st, `${u.name} is killed outright by massive damage.`, {kind: "death"}); }
			else { addCondition(st, u, "unconscious"); if (!has(u, "prone")) addCondition(st, u, "prone"); u.death = {s: 0, f: 0}; u.stable = false; log(st, `${u.name} falls unconscious!`, {kind: "death"}); }
		} else { u.dead = true; log(st, `${u.name} is defeated.`, {kind: "death"}); }
		dropConcentration(st, u, "dropped to 0 HP");
		return n;
	}
	const dom = eff(u, "dominated");
	if (dom) { const r = saveRoll(st, u, "wis", dom.dc); if (r.ok) { const caster = unit(st, dom.from); u.side = dom.origSide; u.owner = dom.origOwner; u.auto = dom.origAuto; removeCondition(st, u, "dominated"); removeCondition(st, u, "charmed", dom.from); log(st, `  ${u.name} breaks free of the domination!`); if (caster?.concentration?.key === dom.key) caster.concentration = null; } }
	if (u.concentration) {
		const r = saveRoll(st, u, "con", Math.max(10, Math.floor(rest / 2)), {conc: true});
		if (!r.ok) dropConcentration(st, u, "failed the concentration save");
	}
	return n;
}

function heal (st, u, n) {
	if (u.dead) return;
	if (u.hp <= 0) { removeCondition(st, u, "unconscious"); u.death = {s: 0, f: 0}; u.stable = false; }
	u.hp = Math.min(u.maxHp, u.hp + n);
}

/* ====================== attacks ====================== */

function attackAdv (st, a, t, ranged, longRange) {
	let adv = 0; let dis = 0; const why = [];
	const A = w => { adv++; why.push(w); }; const Dd = w => { dis++; why.push(w); };
	if (has(t, "prone")) { if (dist(a, t) <= 5 && !ranged) A("prone target"); else Dd("prone target at range"); }
	if (has(a, "prone")) Dd("attacker prone");
	if (t.dodging && !incapacitated(t)) Dd("Dodge");
	if (["paralyzed", "stunned", "unconscious", "restrained", "blinded", "outlined"].some(c => has(t, c))) A("target condition");
	if (["poisoned", "frightened", "blinded", "restrained"].some(c => has(a, c))) Dd("attacker condition");
	if (has(a, "invisible") && !has(a, "outlined") && !sees(st, t, a)) A("unseen attacker");
	if (has(t, "invisible") && !has(t, "outlined")) Dd("invisible target");
	if (has(t, "blurred")) Dd("Blur");
	if (ranged && enemiesOf(st, a).some(e => dist(a, e) <= 5 && !incapacitated(e))) Dd("enemy adjacent");
	if (longRange) Dd("long range");
	if (a.packTactics && st.units.some(o => o !== a && conscious(o) && !hostile(o, a) && dist(o, t) <= 5)) A("Pack Tactics");
	if (a.helpedAgainst === t.id) { A("Help"); a.helpedAgainst = null; }
	return {adv: adv && !dis ? 1 : dis && !adv ? -1 : 0, why};
}

function canAttack (st, a, atk, t) {
	const d = dist(a, t);
	if (atk.melee && d <= (atk.reach || 5)) return {ok: true, ranged: false};
	if ((atk.ranged || atk.spell) && atk.range) {
		const s = sight(st, a, t);
		if (!s.los) return {ok: false, why: "no line of sight"};
		if (d <= atk.range[1]) return {ok: true, ranged: true, long: d > atk.range[0], cover: s.cover};
	}
	return {ok: false, why: "out of range"};
}

/** Sanctuary: an enemy targeting a warded creature must succeed on a WIS save or lose the attack/spell */
function sanctuaryBlocks (st, a, t) {
	const w = eff(t, "warded");
	if (!w || !hostile(a, t)) return false;
	const r = saveRoll(st, a, "wis", w.dc);
	if (!r.ok) { log(st, `  ${a.name} can't bring itself to attack ${t.name} (Sanctuary).`); return true; }
	return false;
}

/** the Shield spell as a reaction, when it turns a hit into a miss */
function tryShield (st, t, total, crit) {
	if (crit || t.reactionUsed || incapacitated(t) || !t.policy?.shield) return false;
	const sp = (t.spells || []).find(s => s.fx === "shield");
	if (!sp || total >= acOf(t) + 5) return false;
	const slot = lowestSlot(t, 1);
	if (!slot) return false;
	useSlot(t, slot);
	t.reactionUsed = true;
	t.conditions.push({name: "shielded"});
	log(st, `${t.name} casts Shield as a reaction (+5 AC until its next turn).`, {kind: "spell", from: t.id, fx: {type: "shield", to: t.id}});
	return true;
}

function doAttack (st, a, atk, t, {spell = null, seeking = false} = {}) {
	const chk = canAttack(st, a, atk, t);
	if (!chk.ok) throw new Error(`${atk.name}: ${chk.why}`);
	if (sanctuaryBlocks(st, a, t)) return {hit: false, blocked: true};
	faceTo(a, t.x + t.size / 2, t.y + t.size / 2);
	const {adv, why} = attackAdv(st, a, t, chk.ranged, chk.long);
	const cover = chk.cover || 0;
	const roll = () => {
		const r = dice.d20(adv);
		const bb = blessBane(st, a);
		return {r, bb, total: r.natural + atk.toHit + bb.n};
	};
	let {r, bb, total} = roll();
	const autoCrit = !chk.ranged && dist(a, t) <= 5 && ["paralyzed", "unconscious"].some(c => has(t, c));
	const crit0 = () => r.natural === 20 || (autoCrit && r.natural !== 1 && total >= acOf(t) + cover);
	const hit0 = () => r.natural !== 1 && (r.natural === 20 || total >= acOf(t) + cover);
	const note = [why.length ? why.join(", ") : null, cover ? `+${cover} cover` : null, ...bb.why].filter(Boolean).join("; ");
	const fxType = spell ? (chk.ranged ? "bolt" : "touch") : chk.ranged ? "arrow" : "slash";
	const say = (res) => log(st, `${a.name} attacks ${t.name} with ${atk.name}: ${r.text} ${fmt(atk.toHit)}${bb.n ? ` ${fmt(bb.n)}` : ""} = ${total} vs AC ${acOf(t) + cover}${note ? ` (${note})` : ""} → ${res}`, {kind: res.startsWith("CRIT") ? "crit" : res === "hit" ? "hit" : "miss", from: a.id, to: t.id, fx: {type: fxType, from: a.id, to: t.id, dmg: atk.damage?.[0]?.type, hit: res !== "miss", spell: spell?.name || null}});
	let crit = crit0(); let hit = hit0();
	if (hit && !crit && tryShield(st, t, total, crit)) hit = hit0();
	if (!hit && seeking) { say("miss"); log(st, `  Seeking Spell: ${a.name} rerolls the attack.`); ({r, bb, total} = roll()); crit = crit0(); hit = hit0(); }
	if (!hit && r.natural !== 1) { const f = favored(st, a, total, acOf(t) + cover, "attack roll"); if (f) { total += f; hit = total >= acOf(t) + cover; } }
	say(crit ? "CRITICAL HIT!" : hit ? "hit" : "miss");
	// Invisibility ends when the invisible creature attacks; so does Sanctuary on the attacker (spells: after the whole spell)
	if (!spell) endOnAct(st, a);
	if (!hit) return {hit: false};
	const parts = []; const hits = [];
	for (const d of atk.damage) { const rr = dice.roll(d.dice, {crit, empower: atk.empower || 0}); hits.push([Math.max(0, rr.total), d.type]); parts.push(`${rr.text} = ${rr.total} ${d.type}`); }
	const b = st.budget;
	// Sneak Attack
	if (a.sneak && b && b.uid === a.id && !b.sneakUsed && (atk.finesse || (chk.ranged && !spell)) && !spell && atk.id !== "unarmed" && adv >= 0
		&& (adv > 0 || st.units.some(o => o !== a && conscious(o) && !hostile(o, a) && dist(o, t) <= 5 && !incapacitated(o)))) {
		const rr = dice.roll(`${a.sneak}d6`, {crit}); b.sneakUsed = true;
		hits.push([rr.total, atk.damage[0]?.type || "piercing"]); parts.push(`Sneak Attack ${rr.text} = ${rr.total}`);
	}
	// Hex / Hunter's Mark
	const hex = t.conditions.find(c => c.name === "hexed" && c.from === a.id);
	if (hex) { const rr = dice.roll("1d6", {crit}); hits.push([rr.total, hex.type || "necrotic"]); parts.push(`${hex.label || "Hex"} ${rr.text} = ${rr.total} ${hex.type || "necrotic"}`); }
	// Genie's Wrath: once per turn, extra damage equal to the proficiency bonus
	if (a.genieWrath && b && b.uid === a.id && !b.genieUsed) { b.genieUsed = true; hits.push([a.genieWrath.bonus, a.genieWrath.type]); parts.push(`Genie's Wrath ${a.genieWrath.bonus} ${a.genieWrath.type}`); }
	log(st, `  ${parts.join(" + ")}`, {kind: "dmgroll"});
	let totalDmg = 0;
	for (const [n, type] of hits) totalDmg += damage(st, t, n, type, {crit, src: a.id});
	const types = [...new Set(hits.filter(([n]) => n > 0).map(([, ty]) => ty))].join(" and ");
	log(st, `  ${t.name} takes ${totalDmg}${types ? ` ${types}` : ""} damage.`, {kind: "dmg", to: t.id});
	if (conscious(t) && atk.onHit) {
		const rr = saveRoll(st, t, atk.onHit.save, atk.onHit.dc);
		if (!rr.ok) for (const c of atk.onHit.conditions) { addCondition(st, t, c, {from: a.id, repeatSave: atk.onHit.repeat, save: atk.onHit.save, dc: atk.onHit.dc}); log(st, `  ${t.name} is ${c}.`, {kind: "cond", to: t.id}); }
	}
	if (atk.tempHpOnHit) {
		// itself or an ally it can see within 10 ft of the target: the one who needs it most (temporary HP don't stack)
		const pool = st.units.filter(o => conscious(o) && !hostile(o, a) && dist(o, t) <= 10 && (o === a || sees(st, a, o)));
		const who = pool.sort((p, q) => (p.hp + p.temp) / p.maxHp - (q.hp + q.temp) / q.maxHp)[0];
		if (who) { const r2 = dice.roll(atk.tempHpOnHit); if (r2.total > who.temp) who.temp = r2.total; log(st, `  ${who.name} gains ${r2.total} temporary hit points (${r2.text}).`, {kind: "heal", to: who.id}); }
	}
	if (conscious(t) && atk.grapple && t.size <= a.size + 1) { addCondition(st, t, "grappled", {from: a.id, escape: atk.grapple}); log(st, `  ${t.name} is grappled (escape DC ${atk.grapple}).`, {kind: "cond", to: t.id}); }
	return {hit: true, crit, dmg: totalDmg};
}

function endOnAct (st, u) {
	const inv = u.conditions.find(c => c.name === "invisible" && c.breakOnAct);
	if (inv) { u.conditions = u.conditions.filter(c => c !== inv); log(st, `  ${u.name} becomes visible.`); concCleanup(st, inv); }
	removeCondition(st, u, "warded");
}
/** a concentration spell whose last effect is gone ends */
function concCleanup (st, c) {
	if (!c?.conc) return;
	if (st.units.some(o => o.conditions.some(x => x.conc === c.conc)) || (st.zones || []).some(z => z.conc === c.conc)) return;
	const caster = unit(st, c.from);
	if (caster?.concentration && `${caster.id}:${caster.concentration.key}` === c.conc) { log(st, `  ${caster.name}'s ${caster.concentration.name} ends.`); caster.concentration = null; }
}

/** opportunity attacks when a unit leaves the reach of enemies that can see it */
function opportunity (st, mover, from, to) {
	if (st.budget?.disengaged && st.budget.uid === mover.id) return;
	for (const e of st.units) {
		if (!conscious(e) || !hostile(e, mover) || e.reactionUsed || incapacitated(e) || mover.hp <= 0 || e.policy?.opportunity === false) continue;
		if (has(mover, "invisible") && !has(mover, "outlined")) continue;
		const melee = (e.attacks || []).filter(x => x.melee).sort((p, q) => avgDmg(q) - avgDmg(p))[0];
		if (!melee) continue;
		const r = melee.reach || 5;
		const was = dist(e, {...mover, x: from[0], y: from[1]}) <= r;
		const now = dist(e, {...mover, x: to[0], y: to[1]}) <= r;
		if (was && !now) {
			e.reactionUsed = true;
			log(st, `${e.name} makes an opportunity attack!`, {kind: "react"});
			const save = {x: mover.x, y: mover.y};
			mover.x = from[0]; mover.y = from[1];
			doAttack(st, e, melee, mover);
			if (mover.hp > 0) { mover.x = save.x; mover.y = save.y; }
		}
	}
}
const avgDmg = atk => (atk.damage || []).reduce((s, d) => s + dice.avg(d.dice), 0);

/* ====================== areas and zones ====================== */

function inArea (st, caster, area, point, u) {
	return cells(u).some(([cx, cy]) => {
		const px = cx + 0.5; const py = cy + 0.5;
		const size = area.size / 5;
		if (area.shape === "sphere" || area.shape === "cylinder") {
			const c = area.self ? center(caster) : [point.x + 0.5, point.y + 0.5];
			return Math.hypot(px - c[0], py - c[1]) <= size + (area.self ? caster.size / 2 : 0) + 0.01 && sight(st, {x: Math.floor(c[0]), y: Math.floor(c[1]), size: 1}, u).los;
		}
		if (area.shape === "cube") { const ox = area.self ? caster.x - Math.floor((size - caster.size) / 2) : point.x; const oy = area.self ? caster.y - Math.floor((size - caster.size) / 2) : point.y; return cx >= ox && cx < ox + size && cy >= oy && cy < oy + size; }
		const [ox, oy] = center(caster);
		const vx = point.x + 0.5 - ox; const vy = point.y + 0.5 - oy; const vl = Math.hypot(vx, vy) || 1;
		const wx = px - ox; const wy = py - oy;
		const along = (wx * vx + wy * vy) / vl;
		const across = Math.abs(wx * vy - wy * vx) / vl;
		if (area.shape === "cone") return along > 0 && along <= size + 0.01 && across <= along / 2 + 0.35;
		if (area.shape === "line") return along > 0 && along <= size + 0.01 && across <= (area.width || 5) / 10 + 0.15;
		return false;
	});
}
function areaUnits (st, caster, area, point) {
	return st.units.filter(u => alive(u) && u !== caster && (u.hp > 0 || u.kind === "pc") && inArea(st, caster, area, point, u));
}

function zoneStartTurn (st, z, u) {
	const caster = unit(st, z.owner);
	if (!caster || !conscious(u)) return;
	if (z.kind === "stinkingCloud") {
		if (!inArea(st, caster, z.area, z.point, u) || u.immune?.includes("poison") || (u.condImmune || []).includes("poisoned")) return;
		log(st, `${u.name} starts its turn in the Stinking Cloud.`);
		const r = saveRoll(st, u, "con", z.dc);
		if (!r.ok) { st.budget.action = 0; st.budget.hasteAction = 0; log(st, `  ${u.name} spends its action retching and reeling.`, {kind: "cond", to: u.id}); }
	}
	if (z.kind === "spiritGuardians") {
		if (!hostile(caster, u) || dist(caster, u) > 15) return;
		st.budget.move = Math.floor(st.budget.move / 2);
		const r = saveRoll(st, u, "wis", z.dc);
		const rr = dice.roll(z.dice);
		const n = r.ok ? Math.floor(rr.total / 2) : rr.total;
		log(st, `  Spirit Guardians strike ${u.name}: ${rr.text} → ${n} ${z.type}.`, {fx: {type: "slash", from: caster.id, to: u.id, dmg: "radiant", hit: true}});
		damage(st, u, n, z.type, {src: caster.id});
		log(st, `  ${u.name} takes ${n} ${z.type} damage.`, {kind: "dmg", to: u.id});
	}
}

/* ====================== spells ====================== */

function slotLevel (u, k) { return k === "pact" ? u.slots.pact.level : Number(k); }
function slotsFor (u, minLevel) { return Object.entries(u.slots || {}).filter(([k, s]) => slotLevel(u, k) >= minLevel && s.used < s.max).map(([k]) => k); }
function lowestSlot (u, minLevel) { return slotsFor(u, minLevel).sort((a, b) => slotLevel(u, a) - slotLevel(u, b))[0] || null; }
function useSlot (u, k) { u.slots[k].used++; }

function spellDamageDice (u, sp, slot) {
	if (sp.damage?.scale) {
		const lvl = u.kind === "pc" ? u.charLevel : Math.max(1, Math.round(Number(u.cr) || 1));
		const keys = Object.keys(sp.damage.scale).map(Number).sort((a, b) => a - b);
		let d = sp.damage.scale[keys[0]];
		for (const k of keys) if (lvl >= k) d = sp.damage.scale[k];
		return [{dice: String(d).replace(/\s/g, ""), type: sp.damage.type}];
	}
	if (!sp.damage?.dice) return [];
	let dd = sp.damage.dice;
	if (sp.upcast && slot > sp.level) {
		const m = sp.upcast.match(/^(\d+)d(\d+)$/); const b = dd.match(/^(\d+)d(\d+)(.*)$/);
		if (m && b && m[2] === b[2]) dd = `${Number(b[1]) + Number(m[1]) * (slot - sp.level)}d${b[2]}${b[3]}`;
		else if (m) dd = `${dd}+${Number(m[1]) * (slot - sp.level)}d${m[2]}`;
	}
	return [{dice: dd, type: sp.damage.type}];
}

function payCost (st, u, time, {haste = false} = {}) {
	const b = st.budget;
	if (haste) { if (!b.hasteAction) throw new Error("No Haste action left"); b.hasteAction = 0; return; }
	if (time === "bonus") { if (!b.bonus) throw new Error("No bonus action left"); b.bonus = 0; }
	else if (time === "reaction") { if (u.reactionUsed) throw new Error("Reaction already used"); u.reactionUsed = true; }
	else if (time === "action") { if (!b.action) throw new Error("No action left"); b.action = 0; b.attacksLeft = 0; }
	else throw new Error(`This spell takes ${time === "minute" || time === "hour" ? "too long to cast in combat" : time}`);
}

/** how many creatures a spell can target at this slot level */
function maxTargets (u, sp, lvl, meta = []) {
	if (sp.darts?.beams) return 1 + (u.charLevel >= 5) + (u.charLevel >= 11) + (u.charLevel >= 17);
	if (sp.darts) return sp.darts.n + (lvl - sp.level) * (sp.darts.perLevel || 0);
	let n = sp.targets?.base || 1;
	if (sp.targets?.perLevel && lvl > sp.targets.from) n += lvl - sp.targets.from;
	if (meta.includes("twinned")) n += 1;
	return n;
}

/** Counterspell by enemies that can see the caster (not possible against Subtle Spell) */
function counterspelled (st, caster, sp, lvl, subtle) {
	if (subtle) return false;
	for (const e of st.units) {
		if (!conscious(e) || !hostile(e, caster) || e.reactionUsed || incapacitated(e)) continue;
		const cs = (e.spells || []).find(s => s.fx === "counterspell");
		const min = e.policy?.counterspell;
		if (!cs || !min || lvl < min || dist(e, caster) > 60 || !sees(st, e, caster)) continue;
		const avail = slotsFor(e, 3);
		if (!avail.length) continue;
		const k = avail.find(x => slotLevel(e, x) >= lvl) || avail.sort((a, b) => slotLevel(e, b) - slotLevel(e, a))[0];
		useSlot(e, k); e.reactionUsed = true;
		const cl = slotLevel(e, k);
		log(st, `${e.name} casts Counterspell (${ord(cl)} level) against ${sp.name}!`, {kind: "spell", from: e.id, fx: {type: "bolt", from: e.id, to: caster.id, dmg: "force", hit: true}});
		endOnAct(st, e);
		if (lvl <= cl) { log(st, `  ${caster.name}'s ${sp.name} fails.`); return true; }
		const r = dice.d20(); const mod = cs.abilMod ?? Math.max(e.mods?.int || 0, e.mods?.wis || 0, e.mods?.cha || 0);
		const tot = r.natural + mod;
		const ok = tot >= 10 + lvl;
		log(st, `  Ability check: ${r.text} ${fmt(mod)} = ${tot} vs DC ${10 + lvl} → ${ok ? `${sp.name} is countered` : "the spell goes through"}`, {kind: "roll"});
		if (ok) return true;
	}
	return false;
}

function castSpell (st, u, key, cmd) {
	const {targets = [], point = null} = cmd;
	const meta = (cmd.meta || []).map(m => String(m).toLowerCase());
	const sp = (u.spells || []).find(s => s.key === key);
	if (!sp) throw new Error("Unknown spell");
	if (incapacitated(u)) throw new Error("Can't cast now");
	if (cmd.haste) throw new Error("The Haste action can't be used to cast spells");
	// slot
	let lvl = sp.level; let slotKey = null; let free = false;
	if (sp.level > 0) {
		if (cmd.slot === "free" || (!cmd.slot && sp.free && sp.free.used < sp.free.max)) {
			if (!sp.free || sp.free.used >= sp.free.max) throw new Error("No free casting left");
			free = true;
		} else if (sp.innate && !sp.free) {
			free = true;
		} else {
			slotKey = cmd.slot ? String(cmd.slot) : lowestSlot(u, sp.level);
			if (!slotKey || !u.slots?.[slotKey] || u.slots[slotKey].used >= u.slots[slotKey].max || slotLevel(u, slotKey) < sp.level) throw new Error("No spell slot available");
			lvl = slotLevel(u, slotKey);
		}
	}
	// metamagic
	let cost = 0;
	for (const m of meta) {
		if (!(u.metamagic || []).includes(m)) throw new Error(`You don't know ${m} spell`);
		cost += m === "twinned" ? Math.max(1, lvl) : META_COST[m] || 1;
	}
	if (meta.filter(m => m !== "empowered").length > 1) throw new Error("Only one Metamagic option per spell (Empowered can be combined)");
	if (meta.length && (!u.sorcery || u.sorcery.max - u.sorcery.used < cost)) throw new Error(`Not enough sorcery points (${cost} needed)`);
	if (meta.includes("twinned") && (sp.area || sp.selfOnly || maxTargets(u, sp, lvl) > 1 || sp.darts)) throw new Error("Twinned Spell only works on spells that target a single creature");
	if (meta.includes("transmuted") && !TRANSMUTABLE.includes(sp.damage?.type)) throw new Error("Transmuted Spell needs acid, cold, fire, lightning, poison or thunder damage");
	const time = meta.includes("quickened") && sp.time === "action" ? "bonus" : sp.time;
	const range = meta.includes("distant") ? (sp.range <= 5 ? 30 : sp.range * 2) : sp.range;
	const b = st.budget;
	if (time === "bonus" && b.castLeveled === "action") throw new Error("You already cast a leveled spell with your action this turn: only a cantrip with a casting time of 1 action is allowed");
	if (time === "action" && b.castLeveled === "bonus" && sp.level > 0) throw new Error("After a bonus-action spell you can only cast a cantrip");
	if (sp.fx === "counterspell" || sp.time === "reaction") throw new Error(`${sp.name} is cast as a reaction: set it in Reactions`);
	// targets
	const tg = targets.map(id => unit(st, id)).filter(Boolean);
	const maxT = maxTargets(u, sp, lvl, meta);
	if (tg.length > maxT) throw new Error(`${sp.name} can target at most ${maxT} creature${maxT > 1 ? "s" : ""}`);
	if (!sp.darts && new Set(targets).size !== targets.length) throw new Error("Choose different creatures");
	for (const t of tg) {
		if (!alive(t) || (t.hp <= 0 && !sp.heal)) throw new Error(`${t.name} is down`);
		const d = dist(u, t);
		if (range && d > range) throw new Error(`${t.name} is out of range (${d} ft. > ${range} ft.)`);
		if (range > 5 && !sight(st, u, t).los) throw new Error(`No line of sight to ${t.name}`);
		if (sp.sight && hostile(u, t) && has(t, "invisible") && !has(t, "outlined")) throw new Error(`You can't see ${t.name}`);
	}
	if (["target", "enemy", "ally"].includes(sp.target) && !sp.area && !tg.length && sp.supported && !["mistyStep", "summon", "spiritualWeapon"].includes(sp.fx)) throw new Error("Choose a target");
	if ((sp.area && !sp.area.self || ["mistyStep", "summon"].includes(sp.fx)) && !point) throw new Error("Choose a point");
	// pay
	payCost(st, u, time);
	if (slotKey) useSlot(u, slotKey);
	if (free) { if (sp.free) sp.free.used++; }
	if (cost) u.sorcery.used += cost;
	if (sp.level > 0 && time === "bonus") b.castLeveled = "bonus";
	if (sp.level > 0 && time === "action") b.castLeveled = "action";
	const dc = sp.dc ?? u.spellDc ?? 10; const atkB = sp.atk ?? u.spellAtk ?? 0;
	const mm = meta.length ? ` [${meta.map(m => `${m[0].toUpperCase()}${m.slice(1)}`).join(", ")}${cost ? `, ${cost} SP` : ""}]` : "";
	log(st, `${u.name} casts ${sp.name}${lvl > sp.level ? ` at ${ord(lvl)} level` : ""}${free ? " (free)" : ""}${mm}.`, {kind: "spell", from: u.id, fx: {type: "cast", from: u.id, dmg: sp.damage?.type || (sp.heal ? "heal" : "magic")}});
	if (counterspelled(st, u, sp, sp.level === 0 ? 0 : lvl, meta.includes("subtle"))) return;
	if (sp.concentration) { dropConcentration(st, u, `casting ${sp.name}`); u.concentration = {key: sp.key, name: sp.name, level: lvl}; }
	const conc = sp.concentration ? `${u.id}:${sp.key}` : null;
	const ctx = {u, sp, lvl, dc, atkB, meta, conc, tg, point, range, cmd};
	const wasInvisible = has(u, "invisible");
	if (sp.fx && FX[sp.fx]) FX[sp.fx](st, ctx); else genericSpell(st, ctx);
	// casting a spell ends Invisibility (cast before this one) and Sanctuary on the caster
	if (wasInvisible) { const inv = u.conditions.find(c => c.name === "invisible" && c.breakOnAct && !(c.conc === conc)); if (inv) { u.conditions = u.conditions.filter(c => c !== inv); log(st, `  ${u.name} becomes visible.`); concCleanup(st, inv); } }
	if (sp.fx !== "sanctuary") removeCondition(st, u, "warded");
}

/** damage dice of a spell after metamagic (transmuted type, empowered rerolls) */
function rollSpellDamage (ctx) {
	const dmgs = spellDamageDice(ctx.u, ctx.sp, ctx.lvl).map(d => ({...d, type: ctx.meta.includes("transmuted") && ctx.cmd.transmute && TRANSMUTABLE.includes(ctx.cmd.transmute) ? ctx.cmd.transmute : d.type}));
	return dmgs;
}
const empowerN = ctx => (ctx.meta.includes("empowered") ? Math.max(1, ctx.u.chaMod || 1) : 0);

function genericSpell (st, ctx) {
	const {u, sp, lvl, dc, atkB, meta, tg, point} = ctx;
	// healing
	if (sp.heal) {
		const max = maxTargets(u, sp, lvl, meta);
		for (const t of tg.slice(0, max)) {
			let dd = sp.heal.dice;
			if (lvl > sp.level) { const m = dd.match(/^(\d+)d(\d+)/); if (m) dd = dd.replace(/^\d+d/, `${Number(m[1]) * (1 + lvl - sp.level)}d`); }
			const r = dice.roll(dd, {max: u.everLiving && st.units.some(f => f.familiarOf === u.id && dist(f, u) <= 100)});
			const n = Math.max(0, r.total + (sp.heal.addMod ? (sp.abilMod ?? 0) : 0));
			heal(st, t, n);
			log(st, `  ${t.name} regains ${n} HP (${r.text}${sp.heal.addMod ? ` ${fmt(sp.abilMod ?? 0)}` : ""}).`, {kind: "heal", to: t.id, fx: {type: "heal", from: u.id, to: t.id}});
		}
		return;
	}
	// darts / beams / rays: one attack (or dart) per entry of `targets`
	if (sp.darts) {
		const n = maxTargets(u, sp, lvl, meta);
		const list = tg.length ? tg : [];
		for (let i = 0; i < n; i++) {
			let t = list[i] ?? list[list.length - 1];
			if (!t || !conscious(t)) t = enemiesOf(st, u).filter(e => dist(u, e) <= (sp.range || 120) && sight(st, u, e).los).sort((p, q) => p.hp - q.hp)[0];
			if (!t) continue;
			if (sp.darts.auto) {
				if (has(t, "shielded") || tryShield(st, t, 0, false)) { log(st, `  The dart dissolves against ${t.name}'s Shield.`); continue; }
				const r = dice.roll(sp.darts.dice, {empower: empowerN(ctx)});
				log(st, `  Dart ${i + 1} → ${t.name}: ${r.text} = ${r.total} force`, {kind: "dmgroll", fx: {type: "bolt", from: u.id, to: t.id, dmg: "force", hit: true}});
				damage(st, t, r.total, "force", {src: u.id});
				log(st, `  ${t.name} takes ${r.total} force damage.`, {kind: "dmg", to: t.id});
				continue;
			}
			const dmgs = rollSpellDamage(ctx);
			const base = sp.darts.beams ? dmgs : spellDamageDice(u, {...sp, upcast: null}, sp.level).map(d => ({...d, type: dmgs[0]?.type || d.type}));
			if (sp.darts.beams && u.agonizing) base[0] = {...base[0], dice: `${base[0].dice}+${u.agonizing}`};
			doAttack(st, u, {id: "sp", name: `${sp.name}${n > 1 ? ` (${sp.darts.beams ? "beam" : "ray"} ${i + 1}/${n})` : ""}`, toHit: atkB, melee: sp.attack === "melee", ranged: sp.attack !== "melee", spell: true, reach: 5, range: [sp.range || 5, sp.range || 5], damage: base, empower: empowerN(ctx)}, t, {spell: sp, seeking: meta.includes("seeking")});
		}
		return;
	}
	let victims = tg;
	if (sp.area) {
		const p = point || {x: u.x, y: u.y};
		if (!sp.area.self && ctx.range && distPt(u, p) > ctx.range) throw new Error("Point out of range");
		victims = areaUnits(st, u, sp.area, p);
		log(st, `  The ${sp.area.size}-ft ${sp.area.shape} catches ${victims.length ? victims.map(v => v.name).join(", ") : "nobody"}.`, {fx: {type: "area", from: u.id, area: sp.area, point: p, dmg: (rollSpellDamage(ctx)[0] || {}).type || "magic"}});
	}
	const dmgs = rollSpellDamage(ctx);
	if (sp.attack) {
		for (const t of victims) doAttack(st, u, {id: "sp", name: sp.name, toHit: atkB, melee: sp.attack === "melee", ranged: sp.attack !== "melee", spell: true, reach: Math.max(5, ctx.range || 5), range: [ctx.range || 5, ctx.range || 5], damage: dmgs, empower: empowerN(ctx)}, t, {spell: sp, seeking: meta.includes("seeking")});
		return;
	}
	if (sp.save) {
		const rolled = dmgs.map(d => ({...d, r: dice.roll(d.dice, {empower: empowerN(ctx)})}));
		if (rolled.length) log(st, `  Damage roll: ${rolled.map(d => `${d.r.text} = ${d.r.total} ${d.type}`).join(", ")}`, {kind: "dmgroll"});
		const careful = meta.includes("careful") ? victims.filter(v => !hostile(u, v)).slice(0, Math.max(1, u.chaMod || 1)).map(v => v.id) : [];
		victims.forEach((t, i) => {
			if (sanctuaryBlocks(st, u, t)) return;
			const r = saveRoll(st, t, sp.save, dc, {adv: meta.includes("heightened") && i === 0 ? -1 : 0, auto: careful.includes(t.id)});
			for (const d of rolled) {
				const n = r.ok ? (sp.half ? Math.floor(d.r.total / 2) : 0) : d.r.total;
				if (n) { const done = damage(st, t, n, d.type, {src: u.id}); log(st, `  ${t.name} takes ${done} ${d.type} damage.`, {kind: "dmg", to: t.id}); }
			}
			if (!r.ok && conscious(t)) for (const c of sp.conditions || []) {
				if (addCondition(st, t, c, {from: u.id, conc: ctx.conc, repeatSave: sp.repeatSave, save: sp.save, dc})) log(st, `  ${t.name} is ${c}.`, {kind: "cond", to: t.id});
			}
		});
		return;
	}
	if (!sp.supported) log(st, `  (No automation for ${sp.name}: the DM resolves its effect.)`);
}

const one = (ctx) => { if (!ctx.tg.length) throw new Error("Choose a target"); return ctx.tg; };
const FX = {
	invisibility (st, ctx) { for (const t of one(ctx)) { t.conditions.push({name: "invisible", from: ctx.u.id, conc: ctx.conc, breakOnAct: true}); log(st, `  ${t.name} turns invisible.`, {kind: "cond", to: t.id}); } },
	greaterInvisibility (st, ctx) { for (const t of one(ctx)) { t.conditions.push({name: "invisible", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} turns invisible.`, {kind: "cond", to: t.id}); } },
	haste (st, ctx) {
		for (const t of one(ctx)) {
			t.conditions.push({name: "hasted", from: ctx.u.id, conc: ctx.conc});
			if (st.budget.uid === t.id) { st.budget.speed *= 2; st.budget.move += t.speed; st.budget.hasteAction = 1; }
			log(st, `  ${t.name} is hasted: double speed, +2 AC, advantage on Dexterity saves and an extra action each turn.`, {kind: "cond", to: t.id});
		}
	},
	hex (st, ctx) {
		const t = one(ctx)[0];
		const hunters = /hunter/i.test(ctx.sp.name);
		t.conditions.push({name: "hexed", from: ctx.u.id, conc: ctx.conc, type: hunters ? null : "necrotic", label: hunters ? "Hunter's Mark" : "Hex"});
		if (hunters) t.conditions[t.conditions.length - 1].type = "force";
		ctx.u.sustained.push({id: "move-hex", name: `Move ${ctx.sp.name}`, time: "bonus", kind: "moveHex", conc: ctx.conc, range: 90});
		log(st, `  ${t.name} is cursed: +1d6 ${hunters ? "" : "necrotic "}damage from ${ctx.u.name}'s hits.`, {kind: "cond", to: t.id});
	},
	shield (st, ctx) { ctx.u.conditions.push({name: "shielded"}); log(st, `  +5 AC until the start of ${ctx.u.name}'s next turn.`); },
	sanctuary (st, ctx) { const t = one(ctx)[0]; t.conditions.push({name: "warded", from: ctx.u.id, dc: ctx.dc}); log(st, `  ${t.name} is protected by Sanctuary (DC ${ctx.dc}).`, {kind: "cond", to: t.id}); },
	hypnotic (st, ctx) {
		const {u, sp, dc, meta} = ctx;
		const victims = areaUnits(st, u, sp.area, ctx.point);
		const careful = meta.includes("careful") ? victims.filter(v => !hostile(u, v)).slice(0, Math.max(1, u.chaMod || 1)).map(v => v.id) : [];
		log(st, `  A twisting pattern of colours fills the ${sp.area.size}-ft cube: ${victims.map(v => v.name).join(", ") || "nobody"}.`, {fx: {type: "area", from: u.id, area: sp.area, point: ctx.point, dmg: "psychic"}});
		victims.forEach((t, i) => {
			if ((t.condImmune || []).includes("charmed")) { log(st, `  ${t.name} is immune to being charmed.`); return; }
			const r = saveRoll(st, t, "wis", dc, {adv: meta.includes("heightened") && i === 0 ? -1 : 0, auto: careful.includes(t.id)});
			if (r.ok) return;
			t.conditions.push({name: "charmed", from: u.id, conc: ctx.conc}, {name: "incapacitated", from: u.id, conc: ctx.conc}, {name: "hypnotized", from: u.id, conc: ctx.conc, endsOnDamage: true});
			log(st, `  ${t.name} is charmed and incapacitated (speed 0) until it takes damage or is shaken awake.`, {kind: "cond", to: t.id});
		});
	},
	stinkingCloud (st, ctx) {
		st.zones.push({id: `z${st.seq}`, kind: "stinkingCloud", owner: ctx.u.id, conc: ctx.conc, area: ctx.sp.area, point: ctx.point, dc: ctx.dc, name: "Stinking Cloud"});
		log(st, `  A 20-ft sphere of nauseating gas spreads: creatures starting their turn inside must succeed on a DC ${ctx.dc} CON save or lose their action.`);
	},
	auraVitality (st, ctx) {
		ctx.u.sustained.push({id: "aura-vitality", name: "Aura of Vitality", time: "bonus", kind: "heal", dice: "2d6", range: 30, conc: ctx.conc});
		log(st, `  Healing energy radiates from ${ctx.u.name}: as a bonus action on each turn it can restore 2d6 HP to a creature within 30 ft.`);
	},
	dominate (st, ctx) {
		const t = one(ctx)[0];
		const r = saveRoll(st, t, "wis", ctx.dc, {adv: 1, auto: false});
		log(st, `  (${t.name} has advantage: it is in combat with ${ctx.u.name}'s side.)`);
		if (r.ok) { dropConcentration(st, ctx.u, "the target resisted"); return; }
		t.conditions.push({name: "charmed", from: ctx.u.id, conc: ctx.conc}, {name: "dominated", from: ctx.u.id, conc: ctx.conc, key: ctx.sp.key, dc: ctx.dc, origSide: t.side, origOwner: t.owner, origAuto: t.auto});
		t.side = ctx.u.side; t.owner = ctx.u.owner; t.auto = ctx.u.auto;
		log(st, `  ${t.name} is dominated and now fights for ${ctx.u.name}! (new save each time it takes damage)`, {kind: "cond", to: t.id});
	},
	suggestion (st, ctx) {
		const t = one(ctx)[0];
		if ((t.condImmune || []).includes("charmed")) { log(st, `  ${t.name} can't be charmed.`); return; }
		const r = saveRoll(st, t, "wis", ctx.dc, {adv: ctx.meta.includes("heightened") ? -1 : 0});
		if (r.ok) { dropConcentration(st, ctx.u, "the target resisted"); return; }
		t.conditions.push({name: "charmed", from: ctx.u.id, conc: ctx.conc}, {name: "suggested", from: ctx.u.id, conc: ctx.conc});
		log(st, `  ${t.name} follows the suggestion and stops fighting until ${ctx.u.name} or its companions harm it.`, {kind: "cond", to: t.id});
	},
	mistyStep (st, ctx) {
		const p = ctx.point; const u = ctx.u;
		if (!p) throw new Error("Choose a point");
		if (distPt(u, p) > 30) throw new Error("Too far: 30 ft. at most");
		if (!canStand(st, u, p.x, p.y)) throw new Error("That square is occupied");
		if (!sight(st, u, {x: p.x, y: p.y, size: 1}).los) throw new Error("You must see the destination");
		const from = {x: u.x, y: u.y};
		u.x = p.x; u.y = p.y;
		log(st, `  ${u.name} vanishes in silvery mist and reappears 30 ft. away.`, {fx: {type: "teleport", a: from, b: {x: p.x, y: p.y}, to: u.id}});
	},
	bless (st, ctx) { for (const t of one(ctx)) { t.conditions.push({name: "blessed", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} is blessed (+1d4 to attack rolls and saves).`, {kind: "cond", to: t.id}); } },
	bane (st, ctx) { for (const t of one(ctx)) { const r = saveRoll(st, t, "cha", ctx.dc); if (!r.ok) { t.conditions.push({name: "baned", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} is baned (-1d4 to attack rolls and saves).`, {kind: "cond", to: t.id}); } } },
	shieldOfFaith (st, ctx) { const t = one(ctx)[0]; t.conditions.push({name: "shield of faith", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} gains +2 AC.`, {kind: "cond", to: t.id}); },
	mageArmor (st, ctx) { const t = one(ctx)[0]; if (t.armored) log(st, `  (${t.name} is wearing armor: no effect.)`); t.conditions.push({name: "mage armor", from: ctx.u.id}); log(st, `  ${t.name}'s AC becomes ${acOf(t)}.`); },
	blur (st, ctx) { ctx.u.conditions.push({name: "blurred", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${ctx.u.name}'s body becomes blurred: attacks against it have disadvantage.`); },
	massHeal (st, ctx) { return genericSpell(st, {...ctx, sp: {...ctx.sp, heal: ctx.sp.heal || {dice: "1d4", addMod: true}}}); },
	spiritualWeapon (st, ctx) {
		const {u, lvl} = ctx;
		const dd = `${1 + Math.floor((lvl - 2) / 2)}d8+${ctx.sp.abilMod ?? 0}`;
		const sw = {id: "spiritual-weapon", name: "Spiritual Weapon", time: "bonus", kind: "attack", range: 60, attack: {id: "sw", name: "Spiritual Weapon", toHit: ctx.atkB, melee: false, ranged: true, spell: true, range: [60, 60], damage: [{dice: dd, type: "force"}]}};
		u.sustained = u.sustained.filter(s => s.id !== "spiritual-weapon").concat(sw);
		log(st, `  A spectral weapon appears: ${u.name} can attack with it as a bonus action (${dd} force).`);
		const t = ctx.tg[0];
		if (t) doAttack(st, u, sw.attack, t);
	},
	spiritGuardians (st, ctx) {
		st.zones.push({id: `z${st.seq}`, kind: "spiritGuardians", owner: ctx.u.id, conc: ctx.conc, dc: ctx.dc, dice: `${3 + (ctx.lvl - 3)}d8`, type: "radiant", name: "Spirit Guardians"});
		log(st, `  Spirits flit around ${ctx.u.name} (15 ft.): enemies starting their turn there take ${3 + ctx.lvl - 3}d8 radiant (WIS save for half) and move at half speed.`);
	},
	slow (st, ctx) {
		const victims = areaUnits(st, ctx.u, ctx.sp.area, ctx.point).filter(v => hostile(ctx.u, v)).slice(0, 6);
		for (const t of victims) { const r = saveRoll(st, t, "wis", ctx.dc); if (!r.ok) { t.conditions.push({name: "slowed", from: ctx.u.id, conc: ctx.conc, repeatSave: true, save: "wis", dc: ctx.dc}); log(st, `  ${t.name} is slowed (half speed, -2 AC and DEX saves, no reactions, no bonus action).`, {kind: "cond", to: t.id}); } }
	},
	faerieFire (st, ctx) {
		const victims = areaUnits(st, ctx.u, ctx.sp.area, ctx.point);
		for (const t of victims) { const r = saveRoll(st, t, "dex", ctx.dc); if (!r.ok) { t.conditions.push({name: "outlined", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} is outlined in light (attacks against it have advantage, it can't be invisible).`, {kind: "cond", to: t.id}); } }
	},
	sleep (st, ctx) {
		let pool = dice.roll(`${5 + 2 * (ctx.lvl - 1)}d8`).total;
		log(st, `  Sleep affects ${pool} hit points of creatures.`);
		const victims = areaUnits(st, ctx.u, ctx.sp.area, ctx.point).filter(v => conscious(v) && v.type !== "undead" && !(v.condImmune || []).includes("charmed")).sort((a, b) => a.hp - b.hp);
		for (const t of victims) { if (t.hp > pool) break; pool -= t.hp; t.conditions.push({name: "unconscious", from: ctx.u.id}, {name: "asleep", from: ctx.u.id, endsOnDamage: true}); log(st, `  ${t.name} falls asleep.`, {kind: "cond", to: t.id}); }
	},
	command (st, ctx) { for (const t of one(ctx)) { const r = saveRoll(st, t, "wis", ctx.dc); if (!r.ok) { t.conditions.push({name: "commanded", from: ctx.u.id}); log(st, `  ${t.name} must obey (“Halt!”): it loses its next turn.`, {kind: "cond", to: t.id}); } } },
	summon (st, ctx) {
		const make = nodeOnly("./units")?.summonUnit;
		const base = make ? make(ctx.sp, ctx.lvl, ctx.u, ctx.cmd.variant) : null;
		if (!base) { log(st, `  (No stat block found for ${ctx.sp.name}: the DM places the creature.)`); return; }
		const p = ctx.point || {x: ctx.u.x + 1, y: ctx.u.y};
		if (distPt(ctx.u, p) > (ctx.range || 90)) throw new Error("Too far");
		if (!canStand(st, {...base, size: base.size}, p.x, p.y)) throw new Error("No room for the creature there");
		const s = addUnit(st, base, {side: ctx.u.side, x: p.x, y: p.y, auto: ctx.u.auto, owner: ctx.u.owner});
		s.summonedBy = ctx.u.id; s.conc = ctx.conc;
		const A = nodeOnly("./assets"); const bn = base.baseName || base.name.replace(/ \(.*$/, "");
		const ty = String(base.type || "").toLowerCase() || null;
		if (A) s.token = A.tokenFor(A.monsterNames(bn, bn, ty), {creatureSize: s.size, type: ty});
		s.statName = bn;
		log(st, "", {fx: {type: "summon", to: s.id}});
		s.initiative = ctx.u.initiative - 0.001;
		const i = st.order.indexOf(ctx.u.id);
		st.order.splice(i + 1, 0, s.id);
		log(st, `  ${s.name} appears (AC ${s.ac}, ${s.hp} HP) and acts right after ${ctx.u.name}.`);
	},
};

function summonVariants (sp) {
	const cachedMonsters = nodeOnly("./data")?.cachedMonsters;
	if (!cachedMonsters) return null;
	const m = [...(cachedMonsters("TCE") || [])].find(x => String(x.summonedBySpell || "").toLowerCase() === `${sp.name}|${sp.source}`.toLowerCase());
	return m?._versions ? m._versions.map(v => (v.name.match(/\(([^)]+)\)/) || [])[1] || v.name) : null;
}

/* ====================== special actions ====================== */

function useSpecial (st, u, id, {targets = [], point = null}) {
	const s = (u.specials || []).find(x => x.id === id);
	if (!s) throw new Error("Unknown ability");
	if (!s.ready) throw new Error(`${s.name} is not recharged`);
	if (s.perDay && (u.usesUsed[id] || 0) >= s.perDay) throw new Error(`${s.name}: no uses left`);
	payCost(st, u, "action");
	if (s.recharge) s.ready = false;
	if (s.perDay) u.usesUsed[id] = (u.usesUsed[id] || 0) + 1;
	log(st, `${u.name} uses ${s.name}!`, {kind: "spell", from: u.id, fx: s.area && point ? {type: "area", from: u.id, area: s.area, point, dmg: s.damage[0]?.type || "magic"} : {type: "cast", from: u.id, dmg: s.damage[0]?.type || "magic"}});
	if (s.heal) { const t = unit(st, targets[0]); if (t) { const r = dice.roll(s.heal); heal(st, t, r.total); log(st, `  ${t.name} regains ${r.total} HP.`, {kind: "heal", to: t.id}); } return; }
	let victims = targets.map(i => unit(st, i)).filter(Boolean);
	if (s.area) { if (!point) throw new Error("Choose a point"); victims = areaUnits(st, u, s.area, point); }
	const rolled = s.damage.map(d => ({...d, r: dice.roll(d.dice)}));
	if (rolled.length) log(st, `  Damage roll: ${rolled.map(d => `${d.r.text} = ${d.r.total} ${d.type}`).join(", ")}`);
	for (const t of victims) {
		const r = saveRoll(st, t, s.save, s.dc);
		for (const d of rolled) { const n = r.ok ? (s.half ? Math.floor(d.r.total / 2) : 0) : d.r.total; if (n) log(st, `  ${t.name} takes ${damage(st, t, n, d.type, {src: u.id})} ${d.type} damage.`, {kind: "dmg", to: t.id}); }
		if (!r.ok) for (const c of s.conditions) { addCondition(st, t, c, {from: u.id}); log(st, `  ${t.name} is ${c}.`, {kind: "cond", to: t.id}); }
	}
}

function sustain (st, u, id, {targets = []}) {
	const s = (u.sustained || []).find(x => x.id === id);
	if (!s) throw new Error("Not available");
	const t = unit(st, targets[0]);
	if (!t) throw new Error("Choose a creature");
	if (s.range && dist(u, t) > s.range) throw new Error("Out of range");
	payCost(st, u, s.time);
	if (s.kind === "heal") { const r = dice.roll(s.dice, {max: false}); heal(st, t, r.total); log(st, `${u.name} uses ${s.name}: ${t.name} regains ${r.total} HP (${r.text}).`, {kind: "heal", to: t.id, fx: {type: "heal", from: u.id, to: t.id}}); return; }
	if (s.kind === "attack") { log(st, `${u.name} strikes with the ${s.name}.`); doAttack(st, u, s.attack, t); return; }
	if (s.kind === "moveHex") {
		const old = st.units.find(o => o.conditions.some(c => c.name === "hexed" && c.from === u.id && c.conc === s.conc));
		if (old && conscious(old)) throw new Error("You can move the curse only after the current target drops to 0 HP");
		const c = old?.conditions.find(x => x.name === "hexed" && x.from === u.id) || {name: "hexed", from: u.id, conc: s.conc, type: "necrotic", label: "Hex"};
		if (old) removeCondition(st, old, "hexed", u.id);
		t.conditions.push({...c});
		log(st, `${u.name} moves the curse to ${t.name}.`, {kind: "cond", to: t.id});
	}
}

/** the way a creature looks (degrees; 0 = towards the bottom of the map, as the token art is drawn) */
const faceTo = (u, x, y) => { const dx = x - (u.x + u.size / 2); const dy = y - (u.y + u.size / 2); if (dx || dy) u.facing = Math.round(((Math.atan2(dy, dx) * 180 / Math.PI - 90) % 360 + 360) % 360); };

/* ====================== commands ====================== */

function move (st, u, x, y) {
	const b = st.budget;
	if (has(u, "prone")) throw new Error("Stand up first");
	const map = reach(st, u, b.move);
	const node = map.get(`${x},${y}`);
	if (!node) throw new Error("Can't reach that square");
	if (!canStand(st, u, x, y)) throw new Error("Occupied");
	const path = pathTo(map, x, y);
	let prev = [u.x, u.y]; let last = 0;
	// the walk is logged as "move" animations, split where something (an opportunity attack) happens on the way
	let seg = [[u.x, u.y]];
	const flush = (beforeSeq = null) => {
		if (seg.length < 2) return;
		const e = {i: 0, round: st.round, text: "", fx: {type: "move", to: u.id, path: seg}, ...(st.ev ? {ev: st.ev.id} : {})};
		if (beforeSeq == null) { e.i = st.seq++; st.log.push(e); }
		else {
			const k = st.log.findIndex(l => l.i >= beforeSeq);
			st.log.splice(k, 0, e);
			for (let j = k; j < st.log.length; j++) st.log[j].i = beforeSeq + (j - k);
			st.seq++;
		}
		seg = [seg[seg.length - 1]];
	};
	for (const [px, py, cost] of path.slice(1)) {
		const seq0 = st.seq;
		opportunity(st, u, prev, [px, py]);
		if (st.seq > seq0) flush(seq0);
		if (u.hp <= 0 || incapacitated(u)) { flush(); log(st, `${u.name}'s movement is stopped.`); b.move = 0; return {path}; }
		u.x = px; u.y = py; b.move -= cost - last; b.moved += cost - last; last = cost;
		u.facing = Math.round(((Math.atan2(py - prev[1], px - prev[0]) * 180 / Math.PI - 90) % 360 + 360) % 360);
		prev = [px, py]; seg.push([px, py]);
	}
	flush();
	return {path};
}

/** run one command (rolled back entirely if it fails). An action of a creature (attack, spell, move…) is an "event":
 *  its log lines carry its id, and when it is done a summary line in plain words is added (kind "sum"). */
function command (st, cmd, who) {
	const snap = JSON.stringify(st);
	const tracked = cmd && !["dm", "policy", "end"].includes(cmd.t) && st.phase === "combat";
	if (tracked) { st.evSeq = (st.evSeq || 0) + 1; st.ev = {id: st.evSeq, uid: cmd.uid, t: cmd.t}; }
	try {
		const r = command0(st, cmd, who);
		if (tracked && st.ev) {
			const ev = st.ev;
			const text = summarize(st, ev, st.log.filter(l => l.ev === ev.id));
			if (text) log(st, text, {kind: "sum", from: ev.uid});
		}
		delete st.ev;
		return r;
	} catch (e) {
		const old = JSON.parse(snap);
		for (const k of Object.keys(st)) delete st[k];
		Object.assign(st, old);
		throw e;
	}
}

/** what an action did, told in a few words: "Goblin 1 shoots Lyra Swiftarrow! Miss.",
 *  "The Bone Priest casts Hold Person! Wren Tumblefoot fails the save. Wren Tumblefoot is paralyzed." */
const ACTION_WORDS = {dash: "dashes!", disengage: "disengages.", dodge: "takes the Dodge action.", help: "helps an ally.", hide: "hides.",
	stand: "stands up.", secondWind: "uses Second Wind!", escape: "tries to break free.", shake: "shakes an ally awake.", feline: "uses Feline Agility!",
	font: "uses Font of Magic.", haste: "uses the Haste action."};
const clause = t => String(t || "").trim().split(/ \(|: | until | — /)[0].replace(/[.!]+$/, "");
const sentence = t => t ? t[0].toUpperCase() + t.slice(1) : t;
function summarize (st, ev, lines) {
	const nm = id => unit(st, id)?.name || "someone";
	const an = nm(ev.uid);
	let lead = null; const out = []; let last = null; let react = false;
	let pend = []; // "falls unconscious", "is defeated": the engine logs them before the damage that causes them
	const flush = () => { out.push(...pend); pend = []; };
	const feet = lines.filter(l => l.fx?.type === "move" && l.fx.to === ev.uid).reduce((n, l) => n + (l.fx.path.length - 1) * 5, 0);
	for (const l of lines) {
		const t = l.text || "";
		if (!t) continue;
		if (l.kind === "spell" && l.from === ev.uid && !lead) {
			const cast = t.match(/\bcasts (.+?)(?: at \d| \(|[.!]?$)/); const use = t.match(/\buses (.+?)[.!]?$/);
			if (cast || use) { lead = `${an} ${cast ? `casts ${cast[1]}` : `uses ${use[1]}`}!`; last = null; continue; }
		}
		if (l.kind === "spell") { out.push(`${clause(t)}!`); last = null; continue; }      // reactions of others: Shield, Counterspell
		if (l.kind === "react") { react = true; continue; }                                 // an opportunity attack follows
		if (["hit", "miss", "crit"].includes(l.kind) && l.from && l.to) {
			const res = l.kind === "crit" ? "Critical hit!" : l.kind === "hit" ? "Hit!" : "Miss.";
			if (react) out.push(`${nm(l.from)} makes an opportunity attack. ${res}`);
			else if (l.from === ev.uid && !lead && ev.t === "attack") { lead = `${an} ${l.fx?.type === "arrow" ? "shoots" : "strikes"} ${nm(l.to)}!`; out.push(res); }
			else if (l.from === ev.uid) out.push(l.kind === "miss" ? `Misses ${nm(l.to)}.` : `${l.kind === "crit" ? "Critical hit on" : "Hits"} ${nm(l.to)}!`);
			else out.push(`${nm(l.from)} attacks ${nm(l.to)}. ${res}`);
			last = l.kind === "miss" ? null : {to: l.to, idx: out.length - 1}; react = false;
			continue;
		}
		if (l.kind === "dmg") {
			const m = t.match(/^\s*(.+?) takes (\d+) ?([a-z ]*?) ?damage/);
			if (m && Number(m[2]) > 0) {
				const d = `${m[2]}${m[3] ? ` ${m[3]}` : ""} damage`;
				if (last && last.to === l.to && !/damage/.test(out[last.idx])) out[last.idx] += ` ${d}.`;
				else out.push(`${m[1]} takes ${d}.`);
			}
			flush();
			continue;
		}
		if (l.save) {
			if (l.conc) continue;              // saves inside the damage (concentration, Undead Fortitude): their outcome has its own line
			out.push(l.ok ? `${nm(l.to)} resists.` : `${nm(l.to)} fails the save.`); last = null;
			continue;
		}
		if (l.kind === "death") { const c = clause(t); if (c) pend.push(`${c}${/unconscious|dies/.test(c) ? "!" : "."}`); continue; }
		if (l.kind === "cond" && /loses concentration/.test(t)) { pend.push(`${clause(t)}.`); continue; }
		if (l.kind === "cond" || l.kind === "heal") { flush(); const c = clause(t); if (c) out.push(`${c.replace(/^(.+?) regains (\d+) HP.*$/, "$1 regains $2 HP")}.`); last = null; continue; }
	}
	flush();
	if (!lead) {
		if (ACTION_WORDS[ev.t]) lead = `${an} ${ACTION_WORDS[ev.t]}`;
		else if (ev.t === "move" && feet) lead = `${an} moves ${feet} ft.`;
		else { const first = lines.find(l => l.text && !["roll", "dmgroll"].includes(l.kind)); if (first) { const c = clause(first.text); const k = out.indexOf(`${c}.`); if (k >= 0) out.splice(k, 1); lead = `${c}.`; } }
	}
	if (!lead && !out.length) return null;
	return [lead || `${an}:`, ...out.filter(Boolean)].map(sentence).join(" ");
}

function command0 (st, cmd, who) {
	const isDm = who.role === "dm";
	if (cmd.t === "dm") return dmCommand(st, cmd, isDm);
	if (cmd.t === "policy") {
		const u = unit(st, cmd.uid);
		if (!u || (!isDm && u.owner !== who.id)) throw new Error("You don't control this creature");
		u.policy = {...u.policy, ...cmd.policy};
		return st;
	}
	if (st.phase !== "combat") throw new Error("Combat hasn't started");
	const u = current(st);
	if (!u || u.id !== cmd.uid) throw new Error("It's not this creature's turn");
	if (!isDm && u.owner !== who.id) throw new Error("You don't control this creature");
	const b = st.budget;
	switch (cmd.t) {
		case "move": move(st, u, cmd.x, cmd.y); break;
		case "attack": {
			const atk = u.attacks.find(a => a.id === cmd.attack); const t = unit(st, cmd.target);
			if (!atk || !t) throw new Error("Bad attack");
			if (cmd.haste) { payCost(st, u, "action", {haste: true}); doAttack(st, u, atk, t); break; }
			if (!b.attacksLeft) { payCost(st, u, "action"); b.attacksLeft = u.multi ? u.multi.count : 1 + (u.extraAttacks || 0); }
			doAttack(st, u, atk, t);
			b.attacksLeft--;
			break;
		}
		case "cast": castSpell(st, u, cmd.key, cmd); break;
		case "special": useSpecial(st, u, cmd.id, cmd); break;
		case "sustain": sustain(st, u, cmd.id, cmd); break;
		case "dash": payCost(st, u, cmd.bonus ? "bonus" : "action", {haste: cmd.haste}); b.move += b.speed; log(st, `${u.name} dashes${cmd.bonus ? " (bonus action)" : cmd.haste ? " (Haste action)" : ""}.`); break;
		case "disengage": payCost(st, u, cmd.bonus ? "bonus" : "action", {haste: cmd.haste}); b.disengaged = true; log(st, `${u.name} disengages${cmd.bonus ? " (bonus action)" : cmd.haste ? " (Haste action)" : ""}.`); break;
		case "dodge": payCost(st, u, "action"); u.dodging = true; log(st, `${u.name} takes the Dodge action.`); break;
		case "help": { const t = unit(st, cmd.target); payCost(st, u, "action"); const ally = unit(st, cmd.ally); if (ally && t) ally.helpedAgainst = t.id; log(st, `${u.name} helps ${ally?.name || "an ally"} against ${t?.name}.`); break; }
		case "shake": { const t = unit(st, cmd.target); if (!t || dist(u, t) > 5) throw new Error("Choose an adjacent creature"); payCost(st, u, "action"); for (const c of t.conditions.filter(c => c.name === "hypnotized")) { removeCondition(st, t, "hypnotized", c.from); removeCondition(st, t, "charmed", c.from); removeCondition(st, t, "incapacitated", c.from); } removeCondition(st, t, "asleep"); removeCondition(st, t, "unconscious"); log(st, `${u.name} shakes ${t.name} awake.`); break; }
		case "stand": if (!has(u, "prone")) throw new Error("Not prone"); if (b.move < Math.ceil(b.speed / 2)) throw new Error("Not enough movement"); b.move -= Math.ceil(b.speed / 2); removeCondition(st, u, "prone"); log(st, `${u.name} stands up.`); break;
		case "secondWind": { if (!u.secondWind || u.secondWind.used) throw new Error("Second Wind used"); payCost(st, u, "bonus"); const r = dice.roll(u.secondWind.dice); u.secondWind.used = true; heal(st, u, r.total); log(st, `${u.name} uses Second Wind: +${r.total} HP (${r.text}).`, {kind: "heal", to: u.id}); break; }
		case "feline": { if (!u.felineAgility?.ready) throw new Error("Feline Agility needs a turn without moving to recharge"); u.felineAgility.ready = false; b.move += b.speed; log(st, `${u.name} uses Feline Agility: speed doubled this turn.`); break; }
		case "font": {
			if (!u.sorcery) throw new Error("No sorcery points");
			payCost(st, u, "bonus");
			if (cmd.mode === "toPoints") {
				const k = String(cmd.slot); const s = u.slots[k];
				if (!s || s.used >= s.max || k === "pact" && false) throw new Error("No slot of that level");
				const gain = slotLevel(u, k);
				s.used++; u.sorcery.used = Math.max(0, u.sorcery.used - gain);
				log(st, `${u.name} converts a ${ord(gain)}-level slot into ${gain} sorcery points (Font of Magic).`);
			} else {
				const lvl = Number(cmd.level); const c = FONT_COST[lvl];
				if (!c) throw new Error("Slots of 1st to 5th level only");
				if (u.sorcery.max - u.sorcery.used < c) throw new Error(`${c} sorcery points needed`);
				u.sorcery.used += c;
				const s = u.slots[lvl] || (u.slots[lvl] = {max: 0, used: 0});
				if (s.used > 0) s.used--; else s.max++;
				log(st, `${u.name} creates a ${ord(lvl)}-level spell slot with ${c} sorcery points (Font of Magic).`);
			}
			break;
		}
		case "escape": {
			const g = u.conditions.find(c => c.name === "grappled"); if (!g) throw new Error("Not grappled");
			payCost(st, u, "action");
			const sk = Math.max(u.mods.str, u.mods.dex);
			const r = dice.d20(); const tot = r.natural + sk;
			log(st, `${u.name} tries to escape the grapple: ${r.text} ${fmt(sk)} = ${tot} vs DC ${g.escape || 10}`, {kind: "roll"});
			if (tot >= (g.escape || 10)) { removeCondition(st, u, "grappled", g.from); b.move = b.speed - b.moved; log(st, `${u.name} breaks free!`); }
			break;
		}
		case "end": nextTurn(st); break;
		default: throw new Error("Unknown command");
	}
	if (cmd.t !== "end") checkEnd(st);
	return st;
}

function dmCommand (st, cmd, isDm) {
	if (!isDm) throw new Error("DM only");
	const u = cmd.uid ? unit(st, cmd.uid) : null;
	switch (cmd.op) {
		case "start": if (st.phase !== "setup") throw new Error("Already started"); startCombat(st); break;
		case "auto": u.auto = !!cmd.value; log(st, `${u.name} is now ${u.auto ? "automatic" : "controlled by the DM"}.`); break;
		case "hp": u.hp = Math.max(0, Math.min(u.maxHp, Number(cmd.value))); if (u.hp > 0) { u.dead = false; removeCondition(st, u, "unconscious"); } log(st, `DM sets ${u.name}'s HP to ${u.hp}.`); break;
		case "cond": if (cmd.on) addCondition(st, u, cmd.name, {from: "dm"}); else removeCondition(st, u, cmd.name); log(st, `DM: ${u.name} ${cmd.on ? "is" : "is no longer"} ${cmd.name}.`); break;
		case "place": if (!canStand(st, u, cmd.x, cmd.y)) throw new Error("Can't place there"); u.x = cmd.x; u.y = cmd.y; break;
		case "hide": u.hidden = !!cmd.value; break;
		// the DM's description of this creature for the players (replaces the bestiary text); empty = back to the bestiary
		case "desc": u.desc = String(cmd.value || "").trim().slice(0, 3000) || null; u.descByDm = !!u.desc; break;
		case "owner": u.owner = cmd.value || null; break;
		case "remove": st.units = st.units.filter(x => x !== u); st.order = st.order.filter(id => id !== u.id); break;
		case "endTurn": nextTurn(st); break;
		case "token":
			// the first change keeps the default (auto-matched token or imported portrait) so the DM can go back to it
			if (!u.tokenDefault) u.tokenDefault = {token: u.token || null, portrait: u.portrait || null};
			u.token = cmd.value ? {url: String(cmd.value).slice(0, 500), scale: u.size, custom: !!cmd.custom} : null; u.tokenScale = 1;
			if (cmd.value) u.portrait = null;
			break;
		case "tokenReset":
			if (u.tokenDefault) { u.token = u.tokenDefault.token; u.portrait = u.tokenDefault.portrait; delete u.tokenDefault; u.tokenScale = 1; }
			break;
		case "tokenScale": u.tokenScale = Math.max(0.25, Math.min(4, Number(cmd.value) || 1)); break;
		case "size": {
			const n = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4}[cmd.value];
			if (!n) throw new Error("Bad size");
			const old = u.size; u.size = n;
			if (!canStand(st, u, u.x, u.y)) { u.size = old; throw new Error("No room for that size here: move it first"); }
			if (u.token) u.token = {...u.token, scale: (u.token.scale || old) * n / old};
			u.sizeCat = cmd.value;
			log(st, `DM: ${u.name} is now ${({T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan"})[cmd.value]}.`);
			break;
		}
		case "rest": for (const x of st.units.filter(v => v.side === "party")) { if (x.favored) x.favored.used = false; if (x.secondWind) x.secondWind.used = false; if (x.slots?.pact) x.slots.pact.used = 0; if (cmd.long) { for (const s of Object.values(x.slots || {})) s.used = 0; if (x.sorcery) x.sorcery.used = 0; for (const sp of x.spells || []) if (sp.free) sp.free.used = 0; x.hp = x.maxHp; } } log(st, `The party takes a ${cmd.long ? "long" : "short"} rest.`); break;
		default: throw new Error("Unknown DM command");
	}
	checkEnd(st);
	return st;
}

/** what the current unit can do (moves, valid targets of each attack and spell) */
function options (st) {
	const u = current(st);
	if (!u) return null;
	const b = st.budget;
	const m = reach(st, u, has(u, "prone") ? 0 : b.move);
	const canAct = !!b.action || b.attacksLeft > 0;
	const others = st.units.filter(o => o !== u && alive(o) && !o.hidden);
	const fmtD = d => (d || []).map(x => `${x.dice} ${x.type}`).join(" + ");
	const visible = o => !(hostile(u, o) && has(o, "invisible") && !has(o, "outlined"));
	return {
		uid: u.id,
		move: [...m.values()].filter(n => canStand(st, u, n.x, n.y) && n.cost > 0).map(n => [n.x, n.y, n.cost]),
		attacks: (u.attacks || []).map(a => ({id: a.id, name: a.name, toHit: a.toHit, damage: fmtD(a.damage), reach: a.reach, range: a.range, enabled: canAct,
			targets: others.filter(o => hostile(u, o) && (o.hp > 0 || o.kind === "pc")).filter(o => canAttack(st, u, a, o).ok).map(o => o.id)})),
		spells: (u.spells || []).map(sp => {
			const bonusOk = !!b.bonus && b.castLeveled !== "action";
			const actionOk = !!b.action && !(sp.level > 0 && b.castLeveled === "bonus");
			const timeOk = sp.time === "bonus" ? bonusOk : sp.time === "action" ? actionOk : false;
			const quickOk = sp.time === "action" && (u.metamagic || []).includes("quickened") && bonusOk && (u.sorcery?.max - u.sorcery?.used >= 2);
			const slots = sp.level > 0 && !(sp.innate && !sp.free) ? slotsFor(u, sp.level).map(k => ({key: k, level: slotLevel(u, k), left: u.slots[k].max - u.slots[k].used})) : [];
			const castable = sp.level === 0 || (sp.innate && !sp.free) || slots.length || (sp.free && sp.free.used < sp.free.max);
			const rng = Math.max(5, sp.range);
			return {
				key: sp.key, name: sp.name, source: sp.source, level: sp.level, time: sp.time, range: sp.range, area: sp.area, supported: sp.supported, fx: sp.fx || null,
				enabled: (timeOk || quickOk) && castable && sp.time !== "reaction", quickOnly: !timeOk && quickOk, concentration: sp.concentration, slots,
				free: sp.free ? sp.free.max - sp.free.used : null, innate: !!sp.innate, target: sp.target, dmgType: sp.damage?.type || null, attack: !!sp.attack, save: !!sp.save,
				maxTargets: maxTargets(u, sp, sp.level), beams: !!sp.darts, perLevel: sp.targets?.perLevel ? {from: sp.targets.from} : null,
				single: !sp.area && !sp.darts && !sp.selfOnly && (sp.targets?.base || 1) === 1 && !["mistyStep", "summon", "spiritualWeapon", "auraVitality", "spiritGuardians", "shield", "counterspell", "blur"].includes(sp.fx),
				variants: sp.fx === "summon" ? summonVariants(sp) : null,
				targets: sp.area || sp.target === "self" ? [] : others.concat(sp.target === "ally" || sp.heal ? [u] : [])
					.filter(o => (sp.target === "ally" ? !hostile(u, o) : sp.target === "enemy" && !sp.heal ? hostile(u, o) || has(o, "dominated") : true) && dist(u, o) <= rng && (rng <= 5 || sight(st, u, o).los) && (!sp.sight || visible(o)) && (o.hp > 0 || o.kind === "pc" || sp.heal)).map(o => o.id),
				farTargets: sp.area || sp.target === "self" ? [] : others.filter(o => dist(u, o) <= rng * 2 && sight(st, u, o).los).map(o => o.id),
			};
		}),
		specials: (u.specials || []).map(sp => ({id: sp.id, name: sp.name, area: sp.area, range: sp.range, ready: sp.ready && (!sp.perDay || (u.usesUsed[sp.id] || 0) < sp.perDay), enabled: !!b.action && sp.ready, dc: sp.dc, save: sp.save, damage: fmtD(sp.damage), recharge: sp.recharge,
			targets: sp.area ? [] : others.filter(o => dist(u, o) <= (sp.range || 5)).map(o => o.id)})),
		sustained: (u.sustained || []).map(s => ({id: s.id, name: s.name, time: s.time, enabled: !!b.bonus, kind: s.kind,
			targets: others.concat([u]).filter(o => dist(u, o) <= (s.range || 5) && (s.kind === "heal" ? !hostile(u, o) : hostile(u, o)) && (s.kind !== "attack" || sight(st, u, o).los)).map(o => o.id)})),
		metamagic: u.sorcery ? (u.metamagic || []).map(mg => ({id: mg, cost: mg === "twinned" ? "spell level" : META_COST[mg] || 1})) : [],
		sorcery: u.sorcery ? {left: u.sorcery.max - u.sorcery.used, max: u.sorcery.max} : null,
		basic: {
			dash: !!b.action, disengage: !!b.action, dodge: !!b.action, help: !!b.action,
			bonusDash: !!b.bonus && !!(u.cunning || u.aggressive), bonusDisengage: !!b.bonus && !!(u.cunning || u.nimbleEscape),
			secondWind: !!b.bonus && !!u.secondWind && !u.secondWind.used, stand: has(u, "prone"), escape: has(u, "grappled") && !!b.action,
			feline: !!u.felineAgility?.ready, font: !!u.sorcery && !!b.bonus, haste: !!b.hasteAction, shake: !!b.action && others.some(o => !hostile(u, o) && dist(u, o) <= 5 && (has(o, "hypnotized") || has(o, "asleep"))),
		},
		policy: u.policy,
	};
}

module.exports = {
	newState, addUnit, command, options, current, startCombat, nextTurn, dist, sight, reach, pathTo, canStand, canAttack, acOf, sees,
	conscious, alive, hostile, enemiesOf, incapacitated, has, unit, areaUnits, spellDamageDice, avgDmg, clone, log, BLOCK, maxTargets, slotsFor,
};
