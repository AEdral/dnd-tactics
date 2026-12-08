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
const cfOf = u => u.cf || {};
const pol = (u, k, def) => (u.policy?.[k] ?? def);
const resLeft = (u, k) => (u.res?.[k] ? u.res[k].max - u.res[k].used : 0);
const useRes = (u, k, n = 1) => { if (resLeft(u, k) < n) throw new Error(`No ${u.res?.[k]?.name || k} left`); u.res[k].used += n; };
const LOW_PLANES = ["aberration", "celestial", "elemental", "fey", "fiend", "undead"];
const incapacitated = u => !conscious(u) || ["paralyzed", "stunned", "unconscious", "incapacitated", "petrified"].some(c => has(u, c));
const hostile = (a, b) => a.side !== b.side;
const enemiesOf = (st, u) => st.units.filter(o => conscious(o) && hostile(u, o) && !o.hidden && !o.conditions.some(c => c.name === "banished"));
const unit = (st, id) => st.units.find(u => u.id === id);
/** can `a` see `b` (invisible creatures are unseen unless outlined by Faerie Fire) */
const sees = (st, a, b) => !(has(b, "invisible") && !has(b, "outlined") && !has(b, "branded") && !has(a, "see invisibility")) && sight(st, a, b).los;
const unseen = (a, t) => has(t, "invisible") && !has(t, "outlined") && !has(t, "branded") && !(a && has(a, "see invisibility"));

function acOf (u) {
	let ac = u.ac;
	if (has(u, "mage armor") && !u.armored) ac = Math.max(ac, 13 + (u.mods?.dex || 0) + (u.acItems || 0));
	if (has(u, "hasted")) ac += 2;
	if (has(u, "shielded")) ac += 5;
	if (has(u, "shield of faith")) ac += 2;
	if (has(u, "slowed")) ac -= 2;
	if (has(u, "barkskin")) ac = Math.max(ac, 16);
	if (u.conditions.some(c => c.name === "warding bond")) ac += 1;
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
	if (c === 5 && (st.zones || []).some(z => z.difficult && z.point && inZone(st, z, {...u, x, y}))) c = 10;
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
	// effects that last "until the start of X's next turn", and the ones that run out (Rage: 1 minute)
	for (const o of st.units) o.conditions = o.conditions.filter(c => c.startOfTurnOf !== u.id);
	for (const c of u.conditions.filter(c => c.expires && st.round >= c.expires)) { removeCondition(st, u, c.name, c.from); log(st, `${u.name}'s ${c.label || c.name} ends.`); }
	u.attacks = (u.attacks || []).filter(a => !a.expires || st.round < a.expires);
	if (u.cf?.wildShapeEnds && st.round >= u.cf.wildShapeEnds) revertShape(st, u, "the time runs out");
	const hero = u.conditions.find(c => c.name === "heroic");
	if (hero && hero.temp > u.temp) { u.temp = hero.temp; log(st, `  Heroism: ${u.name} has ${hero.temp} temporary hit points.`); }
	for (const c of u.conditions.filter(c => c.dot)) {
		if (!conscious(u)) break;
		if (c.dotSave) { const r = saveRoll(st, u, c.dotSave, c.dc, {src: c.from}); if (r.ok) { removeCondition(st, u, c.name, c.from); log(st, `  ${u.name} is no longer ${c.name}.`); concCleanup(st, c); continue; } }
		const rr = dice.roll(c.dot); const n = damage(st, u, rr.total, c.type, {src: c.from});
		log(st, `  ${u.name} takes ${n} ${c.type} damage (${c.label || c.name}: ${rr.text}).`, {kind: "dmg", to: u.id});
	}
	if (u.kind === "pc" && u.hp <= 0 && !u.dead && !u.stable) deathSave(st, u);
	// lingering areas: Stinking Cloud, Spirit Guardians
	for (const z of st.zones || []) zoneStartTurn(st, z, u);
	if (has(u, "commanded")) { b.move = 0; b.action = 0; b.bonus = 0; b.hasteAction = 0; log(st, `${u.name} obeys the command and loses its turn.`); removeCondition(st, u, "commanded"); }
	if (has(u, "suggested")) { b.action = 0; b.bonus = 0; b.hasteAction = 0; log(st, `${u.name} follows the suggestion instead of fighting.`); }
}

function endOfTurn (st, u) {
	const b = st.budget;
	for (const o of st.units) for (const c of [...o.conditions].filter(c => c.endOfTurnOf === u.id)) {
		if (c.skip > 0) { c.skip--; continue; }
		o.conditions = o.conditions.filter(x => x !== c);
		if (c.endsWith) for (const n of c.endsWith) removeCondition(st, o, n, c.from);
		if (c.dmgAtEnd && conscious(o)) { const rr = dice.roll(c.dmgAtEnd.dice); const n = damage(st, o, rr.total, c.dmgAtEnd.type, {src: c.from}); log(st, `  ${o.name} takes ${n} ${c.dmgAtEnd.type} damage (${c.label || c.name}: ${rr.text}).`, {kind: "dmg", to: o.id}); }
	}
	for (const z of st.zones || []) zoneEndTurn(st, z, u);
	if (u.felineAgility && b && b.uid === u.id && b.moved === 0) u.felineAgility.ready = true;
	for (const c of [...u.conditions]) {
		if (c.repeatSave && conscious(u)) {
			const r = saveRoll(st, u, c.save, c.dc, {src: c.from});
			if (r.ok) { removeCondition(st, u, c.name, c.from); if (c.endsWith) for (const n of c.endsWith) removeCondition(st, u, n, c.from); log(st, `${u.name} shakes off ${c.label || c.name}.`); concCleanup(st, c); }
			else if (c.failDmg) { const rr = dice.roll(c.failDmg.dice); const n = damage(st, u, rr.total, c.failDmg.type, {src: c.from}); log(st, `  ${u.name} takes ${n} ${c.failDmg.type} damage (${c.label || c.name}: ${rr.text}).`, {kind: "dmg", to: u.id}); }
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

/** Bardic Inspiration: the creature adds the die to a failed save or a missed attack (when it can change the result) */
function inspiration (st, u, total, need, what) {
	const c = u.conditions.find(x => x.name === "inspired");
	if (!c || need - total > c.die || need - total <= 0) return 0;
	const r = dice.roll(`1d${c.die}`);
	u.conditions = u.conditions.filter(x => x !== c);
	log(st, `  ${u.name} uses Bardic Inspiration: +${r.total} to the ${what} (${r.text}).`, {kind: "spell"});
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
	if (abil === "str" && has(u, "raging")) a += 1;
	if (abil === "dex" && cfOf(u).dangerSense && !["blinded", "deafened", "incapacitated"].some(c => has(u, c))) a += 1;
	if (abil === "wis" && has(u, "beacon of hope")) a += 1;
	if (abil === "dex" && (has(u, "restrained") || has(u, "slowed"))) a -= 1;
	const r = dice.d20(Math.sign(a));
	const bb = blessBane(st, u);
	let total = r.natural + (u.saves?.[abil] ?? 0) + bb.n - (abil === "dex" && has(u, "slowed") ? 2 : 0);
	const extras = [];
	if (u.conditions.some(c => c.name === "warding bond")) { total += 1; extras.push("Warding Bond +1"); }
	const resi = u.conditions.find(c => c.name === "resistance");
	if (resi && total < dc) { const rr = dice.roll("1d4"); total += rr.total; extras.push(`Resistance +${rr.total}`); removeCondition(st, u, "resistance"); concCleanup(st, resi); }
	if (extras.length) bb.why.push(...extras);
	let ok = total >= dc;
	const line = log(st, `${u.name} ${ABN[abil]} save: ${r.text} ${fmt(u.saves?.[abil] ?? 0)}${bb.why.length ? ` (${bb.why.join(", ")})` : ""} = ${total} vs DC ${dc} → ${ok ? "success" : "failure"}`, {kind: "roll", save: abil, ok, to: u.id, conc: !!conc});
	if (!ok) { const f = favored(st, u, total, dc, "save"); if (f) { total += f; ok = total >= dc; if (ok) { line.ok = true; log(st, `  … ${total}: success!`); } } }
	if (!ok) { const f = inspiration(st, u, total, dc, "save"); if (f) { total += f; ok = total >= dc; if (ok) { line.ok = true; log(st, `  … ${total}: success!`); } } }
	void src;
	return {ok, total};
}

function deathSave (st, u) {
	const r = dice.d20(has(u, "beacon of hope") ? 1 : 0);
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

function damage (st, u, amount, type, {crit = false, src = null, bond = true} = {}) {
	if (u.dead || (u.kind !== "pc" && u.hp <= 0)) return 0;
	let n = amount;
	if (u.immune?.includes(type)) { log(st, `${u.name} is immune to ${type}.`); return 0; }
	const fxResist = u.conditions.some(c => c.resist && (c.resist === "all" || c.resist.includes(type))) || (has(u, "raging") && ["bludgeoning", "piercing", "slashing"].includes(type));
	if (u.resist?.includes(type) || fxResist) n = Math.floor(n / 2);
	if (u.vuln?.includes(type)) n *= 2;
	if (n <= 0) return 0;
	const attacker = src ? unit(st, src) : null;
	// Sanctuary ends when the warded creature hurts someone; conditions that end on damage
	if (attacker) removeCondition(st, attacker, "warded");
	for (const c of [...u.conditions]) {
		if (c.endsOnDamage) { removeCondition(st, u, c.name, c.from); if (c.endsWith) for (const x of c.endsWith) removeCondition(st, u, x, c.from); if (c.name === "asleep") removeCondition(st, u, "unconscious", c.from); if (c.name === "hypnotized") { removeCondition(st, u, "charmed", c.from); removeCondition(st, u, "incapacitated", c.from); } log(st, `  ${u.name} is no longer ${c.name}.`); }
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
	// Warding Bond: the caster takes the same damage
	const bondC = bond && u.conditions.find(c => c.name === "warding bond");
	const bonder = bondC && unit(st, bondC.from);
	if (bonder && bonder !== u && conscious(bonder) && n > 0) { log(st, `  Warding Bond: ${bonder.name} takes ${n} ${type} damage too.`); damage(st, bonder, n, type, {src, bond: false}); }
	// Wild Shape: at 0 HP the druid returns to its form, and the rest of the damage carries over
	if (u.form && rest >= u.hp) {
		const over = rest - u.hp;
		revertShape(st, u, "drops to 0 hit points in beast form");
		if (over > 0) { log(st, `  ${over} damage carries over.`); return n - over + damage(st, u, over, type, {crit, src, bond: false}); }
		return n;
	}
	u.hp = Math.max(0, u.hp - rest);
	if (u.hp === 0) {
		if (u.undeadFortitude && type !== "radiant" && !crit) {
			const r = saveRoll(st, u, "con", 5 + rest, {conc: true});
			if (r.ok) { u.hp = 1; log(st, `${u.name}'s Undead Fortitude keeps it standing!`, {kind: "death"}); return n; }
		}
		if (u.kind === "pc") {
			if (rest - before >= u.maxHp) { u.dead = true; log(st, `${u.name} is killed outright by massive damage.`, {kind: "death"}); }
			else { addCondition(st, u, "unconscious"); if (!has(u, "prone")) addCondition(st, u, "prone"); removeCondition(st, u, "raging"); u.death = {s: 0, f: 0}; u.stable = false; log(st, `${u.name} falls unconscious!`, {kind: "death"}); }
		} else {
			u.dead = true; log(st, `${u.name} is defeated.`, {kind: "death"});
			// Dark One's Blessing (Fiend warlock): temporary hit points when the warlock drops a hostile creature to 0
			if (attacker && cfOf(attacker).darkOne && hostile(attacker, u) && conscious(attacker) && cfOf(attacker).darkOne > attacker.temp) { attacker.temp = cfOf(attacker).darkOne; log(st, `  Dark One's Blessing: ${attacker.name} gains ${attacker.temp} temporary hit points.`, {kind: "heal", to: attacker.id}); }
		}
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

function attackAdv (st, a, t, ranged, longRange, atk = null) {
	let adv = 0; let dis = 0; const why = [];
	const A = w => { adv++; why.push(w); }; const Dd = w => { dis++; why.push(w); };
	if (has(t, "prone")) { if (dist(a, t) <= 5 && !ranged) A("prone target"); else Dd("prone target at range"); }
	if (has(a, "prone")) Dd("attacker prone");
	if (t.dodging && !incapacitated(t)) Dd("Dodge");
	if (["paralyzed", "stunned", "unconscious", "restrained", "blinded", "outlined"].some(c => has(t, c))) A("target condition");
	if (["poisoned", "frightened", "blinded", "restrained"].some(c => has(a, c))) Dd("attacker condition");
	if (has(a, "invisible") && !has(a, "outlined") && !sees(st, t, a)) A("unseen attacker");
	if (unseen(a, t)) Dd("invisible target");
	const weapon = atk && !atk.spell;
	if (weapon && !ranged && atk.abil === "str" && st.budget?.uid === a.id && st.budget.reckless) A("Reckless Attack");
	if (has(t, "reckless")) A("target attacked recklessly");
	if (has(a, "steady aim")) A("Steady Aim");
	if (a.conditions.some(c => c.name === "true strike" && c.target === t.id)) A("True Strike");
	if (has(t, "guided")) A("Guiding Bolt");
	const duel = a.conditions.find(c => c.name === "dueled");
	if (duel && duel.from !== t.id) Dd("Compelled Duel");
	if (has(a, "staggered")) Dd("Staggering Smite");
	if (t.conditions.some(c => c.name === "protected from evil") && LOW_PLANES.includes(String(a.type || "").toLowerCase())) Dd("Protection from Evil and Good");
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

function doAttack (st, a, atk, t, {spell = null, seeking = false, smite = null, stun = null, flurry = false} = {}) {
	const chk = canAttack(st, a, atk, t);
	if (!chk.ok) throw new Error(`${atk.name}: ${chk.why}`);
	if (sanctuaryBlocks(st, a, t)) return {hit: false, blocked: true};
	faceTo(a, t.x + t.size / 2, t.y + t.size / 2);
	const weapon = !spell && !atk.spell;
	const {adv, why} = attackAdv(st, a, t, chk.ranged, chk.long, atk);
	const cover = chk.cover || 0;
	// bonuses to hit from spells and features on the weapon
	let hitB = 0; const hitWhy = [];
	if (weapon) {
		const mw = a.conditions.find(c => c.name === "magic weapon" || c.name === "elemental weapon");
		if (mw && atk.id !== "unarmed") { hitB += mw.bonus; hitWhy.push(`${mw.label} +${mw.bonus}`); }
		const sw = a.conditions.find(c => c.name === "sacred weapon");
		if (sw && atk.id !== "unarmed") { hitB += sw.bonus; hitWhy.push(`Sacred Weapon +${sw.bonus}`); }
	}
	const toHit = atk.toHit + hitB;
	const critMin = weapon ? (cfOf(a).critRange || 20) : 20;
	const roll = () => {
		const r = dice.d20(adv);
		const bb = blessBane(st, a);
		return {r, bb, total: r.natural + toHit + bb.n};
	};
	let {r, bb, total} = roll();
	// one-shot advantages are spent by the attack
	removeCondition(st, a, "steady aim"); removeCondition(st, t, "guided");
	a.conditions = a.conditions.filter(c => !(c.name === "true strike" && c.target === t.id));
	const ac = () => acOf(t) + cover;
	const autoCrit = !chk.ranged && dist(a, t) <= 5 && ["paralyzed", "unconscious"].some(c => has(t, c));
	const crit0 = () => r.natural >= critMin && r.natural !== 1 && (r.natural === 20 || total >= ac()) || (autoCrit && r.natural !== 1 && total >= ac());
	const hit0 = () => r.natural !== 1 && (r.natural === 20 || total >= ac());
	const note = [why.length ? why.join(", ") : null, cover ? `+${cover} cover` : null, ...hitWhy, ...bb.why].filter(Boolean).join("; ");
	const fxType = spell ? (chk.ranged ? "bolt" : "touch") : chk.ranged ? "arrow" : "slash";
	const say = (res) => log(st, `${a.name} attacks ${t.name} with ${atk.name}: ${r.text} ${fmt(toHit)}${bb.n ? ` ${fmt(bb.n)}` : ""} = ${total} vs AC ${ac()}${note ? ` (${note})` : ""} → ${res}`, {kind: res.startsWith("CRIT") ? "crit" : res === "hit" ? "hit" : "miss", from: a.id, to: t.id, fx: {type: fxType, from: a.id, to: t.id, dmg: atk.damage?.[0]?.type, hit: res !== "miss", spell: spell?.name || null}});
	// Mirror Image: a duplicate may take the attack
	const mi = t.conditions.find(c => c.name === "mirror image" && c.images > 0);
	if (mi && sees(st, a, t) && !has(a, "blinded")) {
		const need = mi.images >= 3 ? 6 : mi.images === 2 ? 8 : 11; const d = dice.rnd(20);
		if (d >= need) {
			const dupAc = 10 + (t.mods?.dex || 0);
			log(st, `${a.name} attacks ${t.name}, but targets a duplicate (d20 ${d} ≥ ${need}): ${r.text} ${fmt(toHit)} = ${total} vs AC ${dupAc} → ${total >= dupAc ? "the duplicate is destroyed" : "miss"}`, {kind: total >= dupAc ? "hit" : "miss", from: a.id, to: t.id, fx: {type: fxType, from: a.id, to: t.id, hit: false}});
			if (total >= dupAc) { mi.images--; if (!mi.images) removeCondition(st, t, "mirror image"); }
			return {hit: false};
		}
	}
	let crit = crit0(); let hit = hit0();
	if (hit && !crit && tryShield(st, t, total, crit)) hit = hit0();
	if (hit && r.natural !== 20) { const cw = cuttingWords(st, a, t, total, ac()); if (cw) { total -= cw; hit = hit0(); crit = crit && hit; } }
	if (!hit && seeking) { say("miss"); log(st, `  Seeking Spell: ${a.name} rerolls the attack.`); ({r, bb, total} = roll()); crit = crit0(); hit = hit0(); }
	if (!hit && r.natural !== 1) { const f = favored(st, a, total, ac(), "attack roll"); if (f) { total += f; hit = total >= ac(); } }
	if (!hit && r.natural !== 1) { const f = inspiration(st, a, total, ac(), "attack roll"); if (f) { total += f; hit = total >= ac(); } }
	say(crit ? "CRITICAL HIT!" : hit ? "hit" : "miss");
	// Invisibility ends when the invisible creature attacks; so does Sanctuary on the attacker (spells: after the whole spell)
	if (!spell) endOnAct(st, a);
	const b = st.budget;
	const myTurn = b && b.uid === a.id;
	// "your next hit" spells (smites, Hail of Thorns, Lightning Arrow)
	const nh = weapon ? a.conditions.find(c => c.name === "smiting" && (c.smite.melee ? !chk.ranged : c.smite.ranged ? chk.ranged : true) && atk.id !== "unarmed") : null;
	if (!hit) {
		if (nh?.smite.replace) smiteMiss(st, a, t, nh);
		return {hit: false};
	}
	const parts = []; const hits = [];
	const add = (dd, type, label, {cr = crit} = {}) => { const rr = dice.roll(dd, {crit: cr}); hits.push([Math.max(0, rr.total), type]); parts.push(`${label ? `${label} ` : ""}${rr.text} = ${rr.total}${type ? ` ${type}` : ""}`); return rr; };
	const baseDmg = nh?.smite.replace ? [{dice: upDice(nh.smite.replace, nh.level), type: nh.smite.replace.type}] : atk.damage;
	for (const d of baseDmg) { const rr = dice.roll(d.dice, {crit, empower: atk.empower || 0}); hits.push([Math.max(0, rr.total), d.type]); parts.push(`${rr.text} = ${rr.total} ${d.type}`); }
	const wType = atk.damage[0]?.type || "bludgeoning";
	if (weapon) {
		if (has(a, "raging") && !chk.ranged && atk.abil === "str") { hits.push([cfOf(a).rageDmg || 2, wType]); parts.push(`Rage ${cfOf(a).rageDmg || 2}`); }
		const mw = a.conditions.find(c => c.name === "magic weapon" && atk.id !== "unarmed");
		if (mw) { hits.push([mw.bonus, wType]); parts.push(`${mw.label} ${mw.bonus}`); }
		const ew = a.conditions.find(c => c.name === "elemental weapon" && atk.id !== "unarmed");
		if (ew) add(ew.dice, ew.type, "Elemental Weapon");
		if (has(a, "divine favor")) add("1d4", "radiant", "Divine Favor");
		const en = a.conditions.find(c => c.name === "enlarged" || c.name === "reduced");
		if (en) { const rr = dice.roll("1d4"); hits[0][0] = Math.max(1, hits[0][0] + (en.name === "enlarged" ? rr.total : -rr.total)); parts.push(`${en.name === "enlarged" ? "Enlarge +" : "Reduce -"}${rr.total}`); }
		const mantle = st.units.find(o => conscious(o) && !hostile(o, a) && o.conditions.some(c => c.name === "crusader's mantle") && dist(o, a) <= 30);
		if (mantle) add("1d4", "radiant", "Crusader's Mantle");
		if (has(a, "enfeebled") && atk.abil === "str") { for (const h of hits) h[0] = Math.floor(h[0] / 2); parts.push("halved (Ray of Enfeeblement)"); }
	}
	// Sneak Attack
	if (a.sneak && myTurn && !b.sneakUsed && (atk.finesse || (chk.ranged && !spell)) && !spell && atk.id !== "unarmed" && adv >= 0
		&& (adv > 0 || st.units.some(o => o !== a && conscious(o) && !hostile(o, a) && dist(o, t) <= 5 && !incapacitated(o)))) {
		const rr = dice.roll(`${a.sneak}d6`, {crit}); b.sneakUsed = true;
		hits.push([rr.total, wType]); parts.push(`Sneak Attack ${rr.text} = ${rr.total}`);
	}
	// Colossus Slayer (Hunter): once per turn, 1d8 to a creature below its hit point maximum
	if (weapon && cfOf(a).colossus && myTurn && !b.colossusUsed && t.hp < t.maxHp) { b.colossusUsed = true; add("1d8", wType, "Colossus Slayer"); }
	// Hex / Hunter's Mark / Bestow Curse
	const hex = t.conditions.find(c => c.name === "hexed" && c.from === a.id);
	if (hex) add(hex.dice || "1d6", hex.type || "necrotic", hex.label || "Hex");
	// Genie's Wrath: once per turn, extra damage equal to the proficiency bonus
	if (a.genieWrath && myTurn && !b.genieUsed) { b.genieUsed = true; hits.push([a.genieWrath.bonus, a.genieWrath.type]); parts.push(`Genie's Wrath ${a.genieWrath.bonus} ${a.genieWrath.type}`); }
	// Divine Smite: a spell slot on a melee weapon hit
	const sm = weapon && !chk.ranged && atk.id !== "unarmed" && cfOf(a).smite ? smiteSlot(a, smite, crit) : null;
	if (sm) {
		useSlot(a, sm);
		const lv = slotLevel(a, sm); const n = Math.min(5, 1 + lv) + (["undead", "fiend"].includes(String(t.type || "").toLowerCase()) ? 1 : 0);
		add(`${n}d8`, "radiant", `Divine Smite (${ord(lv)}-level slot)`);
	}
	if (weapon && cfOf(a).improvedSmite && !chk.ranged && atk.id !== "unarmed") add("1d8", "radiant", "Improved Divine Smite");
	if (nh?.smite.dice) add(upDice(nh.smite, nh.level), nh.smite.type, nh.label);
	// the defender's reactions: Uncanny Dodge, Deflect Missiles
	let total0 = hits.reduce((x, [n]) => x + n, 0);
	if (conscious(t) && !t.reactionUsed && !incapacitated(t) && total0 > 0) {
		if (cfOf(t).uncannyDodge && pol(t, "uncanny", true) && sees(st, t, a)) {
			t.reactionUsed = true; for (const h of hits) h[0] = Math.floor(h[0] / 2); parts.push("halved by Uncanny Dodge");
			log(st, `${t.name} uses Uncanny Dodge (reaction): the damage is halved.`, {kind: "react"});
		} else if (cfOf(t).deflect && weapon && chk.ranged && pol(t, "deflect", true)) {
			t.reactionUsed = true; const rr = dice.roll(`1d10+${(t.mods?.dex || 0) + cfOf(t).deflect}`); let cut = rr.total;
			for (const h of hits) { const c = Math.min(h[0], cut); h[0] -= c; cut -= c; }
			parts.push(`Deflect Missiles -${rr.total}`);
			log(st, `${t.name} uses Deflect Missiles (reaction): damage reduced by ${rr.total} (${rr.text}).`, {kind: "react"});
		}
	}
	log(st, `  ${parts.join(" + ")}`, {kind: "dmgroll"});
	let totalDmg = 0;
	const hpBefore = t.hp;
	for (const [n, type] of hits) totalDmg += damage(st, t, n, type, {crit, src: a.id});
	const types = [...new Set(hits.filter(([n]) => n > 0).map(([, ty]) => ty))].join(" and ");
	log(st, `  ${t.name} takes ${totalDmg}${types ? ` ${types}` : ""} damage.`, {kind: "dmg", to: t.id});
	if (atk.lifesteal && totalDmg > 0) { const hh = Math.floor(totalDmg / 2); heal(st, a, hh); log(st, `  ${a.name} regains ${hh} HP.`, {kind: "heal", to: a.id}); }
	if (nh) smiteHit(st, a, t, nh);
	if (conscious(t) && atk.onHit) {
		const rr = saveRoll(st, t, atk.onHit.save, atk.onHit.dc);
		if (!rr.ok) for (const c of atk.onHit.conditions) { addCondition(st, t, c, {from: a.id, repeatSave: atk.onHit.repeat, save: atk.onHit.save, dc: atk.onHit.dc, ...(atk.onHit.extra || {})}); log(st, `  ${t.name} is ${c}.`, {kind: "cond", to: t.id}); }
	}
	// Stunning Strike (monk): 1 ki point on a melee weapon hit
	if (weapon && !chk.ranged && cfOf(a).stunning && conscious(t) && !has(t, "stunned") && resLeft(a, "ki") > 0 && (stun ?? pol(a, "stun", true)) && !(t.condImmune || []).includes("stunned")) {
		a.res.ki.used++;
		log(st, `  ${a.name} uses Stunning Strike (1 ki).`);
		const rr = saveRoll(st, t, "con", cfOf(a).kiDc);
		if (!rr.ok) { addCondition(st, t, "stunned", {from: a.id, endOfTurnOf: a.id, skip: myTurn ? 1 : 0, label: "Stunning Strike"}); log(st, `  ${t.name} is stunned until the end of ${a.name}'s next turn.`, {kind: "cond", to: t.id}); }
	}
	// Open Hand Technique: a Flurry of Blows hit knocks the target prone (Dexterity save)
	if (flurry && cfOf(a).openHand && conscious(t) && !has(t, "prone")) {
		const rr = saveRoll(st, t, "dex", cfOf(a).kiDc);
		if (!rr.ok) { addCondition(st, t, "prone", {from: a.id}); log(st, `  Open Hand Technique: ${t.name} is knocked prone.`, {kind: "cond", to: t.id}); }
	}
	if (atk.tempHpOnHit) {
		// itself or an ally it can see within 10 ft of the target: the one who needs it most (temporary HP don't stack)
		const pool = st.units.filter(o => conscious(o) && !hostile(o, a) && dist(o, t) <= 10 && (o === a || sees(st, a, o)));
		const who = pool.sort((p, q) => (p.hp + p.temp) / p.maxHp - (q.hp + q.temp) / q.maxHp)[0];
		if (who) { const r2 = dice.roll(atk.tempHpOnHit); if (r2.total > who.temp) who.temp = r2.total; log(st, `  ${who.name} gains ${r2.total} temporary hit points (${r2.text}).`, {kind: "heal", to: who.id}); }
	}
	if (conscious(t) && atk.grapple && t.size <= a.size + 1) { addCondition(st, t, "grappled", {from: a.id, escape: atk.grapple}); log(st, `  ${t.name} is grappled (escape DC ${atk.grapple}).`, {kind: "cond", to: t.id}); }
	// effects that strike back at a melee attacker: Armor of Agathys, Fire Shield
	if (!chk.ranged && dist(a, t) <= 5 && conscious(a)) {
		const ag = t.conditions.find(c => c.name === "armor of agathys");
		if (ag && hpBefore > 0 && t.temp > 0) { const n = damage(st, a, ag.cold, "cold", {src: t.id}); log(st, `  Armor of Agathys: ${a.name} takes ${n} cold damage.`, {kind: "dmg", to: a.id}); }
		else if (ag && t.temp <= 0) removeCondition(st, t, "armor of agathys");
		const fs = t.conditions.find(c => c.name === "fire shield");
		if (fs) { const rr = dice.roll("2d8"); const n = damage(st, a, rr.total, fs.type, {src: t.id}); log(st, `  Fire Shield: ${a.name} takes ${n} ${fs.type} damage (${rr.text}).`, {kind: "dmg", to: a.id}); }
	}
	// Hellish Rebuke as a reaction to being damaged
	if (totalDmg > 0) hellishRebuke(st, t, a);
	if (spell?.guiding && conscious(t)) { t.conditions.push({name: "guided", from: a.id, endOfTurnOf: a.id, skip: myTurn ? 1 : 0}); log(st, `  ${t.name} glimmers: the next attack against it has advantage.`, {kind: "cond", to: t.id}); }
	return {hit: true, crit, dmg: totalDmg};
}

/** which slot (if any) a paladin spends on Divine Smite: the one asked for, or by its policy (lowest slot; on critical hits only by default) */
function smiteSlot (a, asked, crit) {
	if (asked === 0 || asked === "0" || asked === false) return null;
	if (asked != null && asked !== true) { const k = String(asked); return a.slots?.[k] && a.slots[k].used < a.slots[k].max && k !== "pact" ? k : null; }
	const p = pol(a, "smite", "crit");
	if (asked !== true && (p === "off" || (p === "crit" && !crit))) return null;
	return slotsFor(a, 1).filter(k => k !== "pact").sort((x, y) => slotLevel(a, x) - slotLevel(a, y))[0] || null;
}
const upDice = (d, lvl) => { if (!d.up || !lvl) return d.dice; const m = d.dice.match(/^(\d+)d(\d+)$/); const u = d.up.match(/^(\d+)d(\d+)$/); const base = d.base || 1; const k = Math.max(0, lvl - base); return m && u && m[2] === u[2] ? `${Number(m[1]) + Number(u[1]) * k}d${m[2]}` : d.dice; };

/** Cutting Words (College of Lore): a bard's reaction subtracts its inspiration die from an enemy's attack roll */
function cuttingWords (st, a, t, total, need) {
	for (const bd of st.units) {
		if (!conscious(bd) || hostile(bd, t) || !hostile(bd, a) || !cfOf(bd).cuttingWords || bd.reactionUsed || incapacitated(bd) || resLeft(bd, "inspiration") <= 0) continue;
		if (dist(bd, a) > 60 || !sees(st, bd, a) || !pol(bd, "cutting", true) || total - cfOf(bd).bardDie >= need) continue;
		bd.reactionUsed = true; bd.res.inspiration.used++;
		const r = dice.roll(`1d${cfOf(bd).bardDie}`);
		log(st, `${bd.name} uses Cutting Words (reaction): -${r.total} to ${a.name}'s attack roll (${r.text}).`, {kind: "react"});
		return r.total;
	}
	return 0;
}

/** Hellish Rebuke: cast as a reaction against the creature that damaged the caster */
function hellishRebuke (st, t, a) {
	if (!conscious(t) || t.reactionUsed || incapacitated(t) || !hostile(t, a) || !conscious(a) || dist(t, a) > 60 || !sees(st, t, a) || pol(t, "rebuke", true) === false) return;
	const sp = (t.spells || []).find(s => s.fx === "hellishRebuke");
	if (!sp) return;
	let lvl = 1; let paid = false;
	if (sp.free && sp.free.used < sp.free.max) { sp.free.used++; paid = true; lvl = sp.level; }
	else if (!sp.innate) { const k = lowestSlot(t, 1); if (k) { useSlot(t, k); lvl = slotLevel(t, k); paid = true; } }
	else paid = true;
	if (!paid) return;
	t.reactionUsed = true;
	log(st, `${t.name} casts Hellish Rebuke at ${a.name} (reaction${lvl > 1 ? `, ${ord(lvl)} level` : ""})!`, {kind: "spell", from: t.id, fx: {type: "bolt", from: t.id, to: a.id, dmg: "fire", hit: true}});
	const r = saveRoll(st, a, "dex", sp.dc ?? t.spellDc ?? 10);
	const rr = dice.roll(`${1 + lvl}d10`);
	const n = r.ok ? Math.floor(rr.total / 2) : rr.total;
	log(st, `  ${rr.text} = ${rr.total} fire`, {kind: "dmgroll"});
	log(st, `  ${a.name} takes ${damage(st, a, n, "fire", {src: t.id})} fire damage.`, {kind: "dmg", to: a.id});
}

/** the "next hit" spell lands */
function smiteHit (st, a, t, c) {
	const sm = c.smite; const dc = c.dc;
	removeCondition(st, a, "smiting");
	const conc = c.conc;
	const keep = () => { /* the spell goes on (concentration) through the effect on the target */ };
	if (sm.burst) burst(st, a, t, c);
	if (!conscious(t)) { concCleanup(st, {conc, from: a.id}); return; }
	if (sm.rider === "burning") { t.conditions.push({name: "burning", from: a.id, conc, dot: "1d6", type: "fire", dotSave: "con", dc, label: c.label}); log(st, `  ${t.name} ignites in flame.`, {kind: "cond", to: t.id}); return keep(); }
	if (sm.rider === "branded") { t.conditions.push({name: "branded", from: a.id, conc}); log(st, `  ${t.name} sheds dim light and can't be invisible.`, {kind: "cond", to: t.id}); return keep(); }
	if (sm.rider === "banish") {
		if (t.hp <= 50) { t.conditions.push({name: "banished", from: a.id, conc}, {name: "incapacitated", from: a.id, conc}); log(st, `  ${t.name} is banished to another plane!`, {kind: "cond", to: t.id}); return keep(); }
		concCleanup(st, {conc, from: a.id}); return;
	}
	if (sm.dot) { const r = saveRoll(st, t, sm.save, dc); if (!r.ok) { t.conditions.push({name: sm.cond, from: a.id, conc, dot: upDice({dice: sm.dot, up: sm.up}, c.level), type: sm.type, label: c.label}); log(st, `  ${t.name} is ${sm.cond} by thorny vines.`, {kind: "cond", to: t.id}); return keep(); } }
	else if (sm.save) {
		const r = saveRoll(st, t, sm.save, dc);
		if (!r.ok) {
			if (sm.rider === "push") { pushAway(st, a, t, 10); if (!has(t, "prone")) addCondition(st, t, "prone", {from: a.id}); log(st, `  ${t.name} is pushed 10 ft. and knocked prone.`, {kind: "cond", to: t.id}); }
			else if (sm.rider === "staggered") { t.conditions.push({name: "staggered", from: a.id, endOfTurnOf: t.id}); t.reactionUsed = true; log(st, `  ${t.name} staggers: disadvantage on attacks, no reactions until the end of its next turn.`, {kind: "cond", to: t.id}); }
			else if (sm.cond) { addCondition(st, t, sm.cond, {from: a.id, conc, repeatSave: !!sm.repeat, save: sm.save, dc}); log(st, `  ${t.name} is ${sm.cond}.`, {kind: "cond", to: t.id}); return keep(); }
		}
	}
	concCleanup(st, {conc, from: a.id});
}
/** Lightning Arrow on a miss: half damage to the target, and the burst anyway */
function smiteMiss (st, a, t, c) {
	removeCondition(st, a, "smiting");
	const rr = dice.roll(upDice(c.smite.replace, c.level));
	const n = Math.floor(rr.total / 2);
	log(st, `  ${c.label}: ${t.name} takes ${damage(st, t, n, c.smite.replace.type, {src: a.id})} ${c.smite.replace.type} damage anyway (half of ${rr.total}).`, {kind: "dmg", to: t.id});
	if (c.smite.burst) burst(st, a, t, c);
	concCleanup(st, {conc: c.conc, from: a.id});
}
function burst (st, a, t, c) {
	const bs = c.smite.burst;
	const victims = st.units.filter(o => alive(o) && (o.hp > 0 || o.kind === "pc") && o !== a && dist(o, t) <= bs.size && !(bs.notTarget && o === t) && (o !== t || !bs.notTarget));
	const rr = dice.roll(upDice(bs, c.level));
	log(st, `  ${c.label}: ${rr.text} = ${rr.total} ${bs.type} around ${t.name}.`, {kind: "dmgroll", fx: {type: "area", from: a.id, area: {shape: "sphere", size: bs.size}, point: {x: t.x, y: t.y}, dmg: bs.type}});
	for (const o of victims) { const r = saveRoll(st, o, bs.save, c.dc); const n = saveDmg(o, bs.save, r.ok, rr.total, bs.half); if (n) log(st, `  ${o.name} takes ${damage(st, o, n, bs.type, {src: a.id})} ${bs.type} damage.`, {kind: "dmg", to: o.id}); }
}
/** damage after a save: half (or none) on a success; Evasion for Dexterity saves */
function saveDmg (u, abil, ok, n, half) {
	if (abil === "dex" && cfOf(u).evasion && half && !incapacitated(u)) return ok ? 0 : Math.floor(n / 2);
	return ok ? (half ? Math.floor(n / 2) : 0) : n;
}
/** push a creature straight away from a point (stops at walls and creatures) */
function pushAway (st, from, t, feet) {
	const [fx, fy] = center(from); const [tx, ty] = center(t);
	let dx = Math.sign(Math.round(tx - fx)); let dy = Math.sign(Math.round(ty - fy));
	if (!dx && !dy) dy = 1;
	for (let i = 0; i < feet / 5; i++) { if (!canStand(st, t, t.x + dx, t.y + dy)) break; t.x += dx; t.y += dy; }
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
	if (z.trigger && /start/.test(z.trigger) && inZone(st, z, u)) { if (z.kind === "hungerOfHadar") log(st, `${u.name} starts its turn in the freezing darkness.`); zoneHit(st, z, u, "start"); return; }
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
	if (has(u, "raging")) throw new Error("You can't cast spells while raging");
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
		if (sp.fx === "revivify") { if (!t.dead || t.kind !== "pc") throw new Error(`${t.name} is not dead`); continue; }
		if (sp.fx === "spareDying") { if (t.dead || t.hp > 0) throw new Error(`${t.name} is not dying`); continue; }
		if (!alive(t) || (t.hp <= 0 && !sp.heal)) throw new Error(`${t.name} is down`);
		const d = dist(u, t);
		if (range && d > range) throw new Error(`${t.name} is out of range (${d} ft. > ${range} ft.)`);
		if (range > 5 && !sight(st, u, t).los) throw new Error(`No line of sight to ${t.name}`);
		if (sp.sight && hostile(u, t) && has(t, "invisible") && !has(t, "outlined")) throw new Error(`You can't see ${t.name}`);
	}
	if (["target", "enemy", "ally", "any"].includes(sp.target) && !sp.area && !tg.length && sp.supported && !["mistyStep", "summon", "spiritualWeapon", "conjure"].includes(sp.fx)) throw new Error("Choose a target");
	if ((sp.area && !sp.area.self || ["mistyStep", "summon", "conjure"].includes(sp.fx)) && !point) throw new Error("Choose a point");
	if (sp.variants && !sp.variantType && sp.fx !== "summon" && !cmd.variant) cmd.variant = sp.variants[0];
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
	const base = spellDamageDice(ctx.u, ctx.sp, ctx.lvl).concat(ctx.sp.damage2 ? [{...ctx.sp.damage2}] : []);
	if (ctx.sp.variantType && ctx.cmd.variant && ctx.sp.variants.includes(ctx.cmd.variant)) for (const d of base) d.type = ctx.cmd.variant;
	const dmgs = base.map(d => ({...d, type: ctx.meta.includes("transmuted") && ctx.cmd.transmute && TRANSMUTABLE.includes(ctx.cmd.transmute) ? ctx.cmd.transmute : d.type}));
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
			const r = dice.roll(dd, {max: has(t, "beacon of hope") || (u.everLiving && st.units.some(f => f.familiarOf === u.id && dist(f, u) <= 100))});
			const dol = cfOf(u).discipleOfLife && sp.level > 0 ? 2 + lvl : 0;
			const n = Math.max(0, r.total + (sp.heal.addMod ? (sp.abilMod ?? 0) : 0) + dol);
			heal(st, t, n);
			log(st, `  ${t.name} regains ${n} HP (${r.text}${sp.heal.addMod ? ` ${fmt(sp.abilMod ?? 0)}` : ""}${dol ? ` +${dol} Disciple of Life` : ""}${has(t, "beacon of hope") ? ", maximised by Beacon of Hope" : ""}).`, {kind: "heal", to: t.id, fx: {type: "heal", from: u.id, to: t.id}});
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
		if (sp.choice) victims = victims.filter(v => hostile(u, v));
		log(st, `  The ${sp.area.size}-ft ${sp.area.shape} catches ${victims.length ? victims.map(v => v.name).join(", ") : "nobody"}.`, {fx: {type: "area", from: u.id, area: sp.area, point: p, dmg: (rollSpellDamage(ctx)[0] || {}).type || "magic"}});
	}
	const dmgs = rollSpellDamage(ctx);
	if (sp.attack) {
		const onHit = sp.save && sp.conditions?.length ? {save: sp.save, dc, conditions: sp.conditions, repeat: false, extra: {endOfTurnOf: u.id, skip: 1}} : null;
		for (const t of victims) doAttack(st, u, {id: "sp", name: sp.name, toHit: atkB, melee: sp.attack === "melee", ranged: sp.attack !== "melee", spell: true, reach: Math.max(5, ctx.range || 5), range: [ctx.range || 5, ctx.range || 5], damage: dmgs, empower: empowerN(ctx), onHit}, t, {spell: sp, seeking: meta.includes("seeking")});
		return;
	}
	if (sp.save) {
		const rolled = dmgs.map(d => ({...d, r: dice.roll(d.dice, {empower: empowerN(ctx)})}));
		if (rolled.length) log(st, `  Damage roll: ${rolled.map(d => `${d.r.text} = ${d.r.total} ${d.type}`).join(", ")}`, {kind: "dmgroll"});
		const careful = meta.includes("careful") ? victims.filter(v => !hostile(u, v)).slice(0, Math.max(1, u.chaMod || 1)).map(v => v.id) : [];
		// Sculpt Spells (Evocation): allies in the area succeed and take no damage
		const sculpt = cfOf(u).sculpt && /^v/i.test(sp.school || "") && sp.area ? victims.filter(v => !hostile(u, v)).slice(0, 1 + lvl).map(v => v.id) : [];
		if (sculpt.length) log(st, `  Sculpt Spells: ${sculpt.map(id => unit(st, id).name).join(", ")} ${sculpt.length > 1 ? "are" : "is"} spared.`);
		victims.forEach((t, i) => {
			if (sanctuaryBlocks(st, u, t)) return;
			if (sculpt.includes(t.id)) return;
			const r = saveRoll(st, t, sp.save, dc, {adv: meta.includes("heightened") && i === 0 ? -1 : 0, auto: careful.includes(t.id)});
			for (const d of rolled) {
				const n = saveDmg(t, sp.save, r.ok, d.r.total, sp.half);
				if (n) { const done = damage(st, t, n, d.type, {src: u.id}); log(st, `  ${t.name} takes ${done} ${d.type} damage.`, {kind: "dmg", to: t.id}); }
			}
			if (!r.ok && sp.push && conscious(t) && t.size <= 2) { pushAway(st, sp.area?.self ? u : {x: (point || u).x, y: (point || u).y, size: 1}, t, sp.push); log(st, `  ${t.name} is pushed ${sp.push} ft. away.`); }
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

/* more spells with hand-written PHB rules */
const tempHp = (st, t, n, why) => { if (n > t.temp) { t.temp = n; log(st, `  ${t.name} gains ${n} temporary hit points${why ? ` (${why})` : ""}.`, {kind: "heal", to: t.id}); } else log(st, `  (${t.name} already has ${t.temp} temporary hit points: they don't stack.)`); };
const myTurnOf = (st, u) => st.budget?.uid === u.id;
Object.assign(FX, {
	bladeWard (st, ctx) { ctx.u.conditions.push({name: "blade ward", from: ctx.u.id, resist: ["bludgeoning", "piercing", "slashing"], endOfTurnOf: ctx.u.id, skip: 1}); log(st, `  ${ctx.u.name} resists bludgeoning, piercing and slashing damage until the end of its next turn.`); },
	trueStrike (st, ctx) { const t = one(ctx)[0]; ctx.u.conditions.push({name: "true strike", from: ctx.u.id, target: t.id, conc: ctx.conc, endOfTurnOf: ctx.u.id, skip: 1}); log(st, `  ${ctx.u.name} gains insight into ${t.name}'s defenses: advantage on the first attack against it next turn.`); },
	resistance (st, ctx) { const t = one(ctx)[0]; t.conditions.push({name: "resistance", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} can add 1d4 to one saving throw.`, {kind: "cond", to: t.id}); },
	spareDying (st, ctx) { const t = one(ctx)[0]; t.stable = true; t.death = {s: 0, f: 0}; log(st, `  ${t.name} is stable.`, {kind: "heal", to: t.id}); },
	thornWhip (st, ctx) {
		const t = one(ctx)[0];
		const res = doAttack(st, ctx.u, {id: "sp", name: "Thorn Whip", toHit: ctx.atkB, melee: true, ranged: false, spell: true, reach: 30, range: [30, 30], damage: rollSpellDamage(ctx)}, t, {spell: ctx.sp});
		if (res.hit && conscious(t) && t.size <= 2) {
			const [fx, fy] = center(ctx.u); let moved = 0;
			for (let i = 0; i < 2; i++) { const dx = Math.sign(Math.round(fx - (t.x + t.size / 2))); const dy = Math.sign(Math.round(fy - (t.y + t.size / 2))); if ((!dx && !dy) || dist(ctx.u, t) <= 5 || !canStand(st, t, t.x + dx, t.y + dy)) break; t.x += dx; t.y += dy; moved += 5; }
			if (moved) log(st, `  ${t.name} is pulled ${moved} ft. closer.`);
		}
	},
	shillelagh (st, ctx) {
		const u = ctx.u; const m = ctx.sp.abilMod ?? u.mods.wis;
		u.attacks = u.attacks.filter(a => a.id !== "shillelagh");
		u.attacks.unshift({id: "shillelagh", name: "Shillelagh", toHit: u.pb + m, melee: true, reach: 5, abil: "wis", damage: [{dice: `1d8${fmt(m)}`, type: "bludgeoning"}], expires: st.round + 10});
		log(st, `  ${u.name}'s club or quarterstaff is magical for 1 minute: ${fmt(u.pb + m)} to hit, 1d8${fmt(m)} bludgeoning.`);
	},
	agathys (st, ctx) { const n = 5 * ctx.lvl; tempHp(st, ctx.u, n, "Armor of Agathys"); removeCondition(st, ctx.u, "armor of agathys"); ctx.u.conditions.push({name: "armor of agathys", from: ctx.u.id, cold: n}); log(st, `  Creatures that hit ${ctx.u.name} in melee take ${n} cold damage while the temporary hit points last.`); },
	falseLife (st, ctx) { const r = dice.roll(`1d4+${4 + 5 * (ctx.lvl - 1)}`); tempHp(st, ctx.u, r.total, r.text); },
	heroism (st, ctx) { for (const t of one(ctx)) { const m = Math.max(1, ctx.sp.abilMod ?? 1); t.conditions.push({name: "heroic", from: ctx.u.id, conc: ctx.conc, temp: m}); removeCondition(st, t, "frightened"); if (m > t.temp) t.temp = m; log(st, `  ${t.name} is filled with resolve: immune to being frightened, ${m} temporary hit points each turn.`, {kind: "cond", to: t.id}); } },
	colorSpray (st, ctx) {
		let pool = dice.roll(`${6 + 2 * (ctx.lvl - 1)}d10`).total;
		log(st, `  A dazzling array of colour affects ${pool} hit points of creatures.`, {fx: {type: "area", from: ctx.u.id, area: ctx.sp.area, point: ctx.point, dmg: "radiant"}});
		const victims = areaUnits(st, ctx.u, ctx.sp.area, ctx.point || ctx.u).filter(v => conscious(v) && !has(v, "blinded")).sort((a, b) => a.hp - b.hp);
		for (const t of victims) { if (t.hp > pool) break; pool -= t.hp; addCondition(st, t, "blinded", {from: ctx.u.id, endOfTurnOf: ctx.u.id, skip: 1}); log(st, `  ${t.name} is blinded until the end of ${ctx.u.name}'s next turn.`, {kind: "cond", to: t.id}); }
	},
	compelledDuel (st, ctx) { const t = one(ctx)[0]; const r = saveRoll(st, t, "wis", ctx.dc); if (r.ok) { dropConcentration(st, ctx.u, "the target resisted"); return; } t.conditions.push({name: "dueled", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} is compelled to duel ${ctx.u.name}: disadvantage on attacks against anyone else.`, {kind: "cond", to: t.id}); },
	expeditious (st, ctx) {
		const b = st.budget; b.move += b.speed;
		ctx.u.sustained.push({id: "expeditious", name: "Expeditious Retreat (Dash)", time: "bonus", kind: "dash", conc: ctx.conc, self: true});
		log(st, `  ${ctx.u.name} dashes, and can Dash as a bonus action on each turn while the spell lasts.`);
	},
	longstrider (st, ctx) { for (const t of one(ctx)) { t.speed += 10; if (myTurnOf(st, t)) { st.budget.speed += 10; st.budget.move += 10; } log(st, `  ${t.name}'s speed increases by 10 ft.`); } },
	protEvil (st, ctx) { for (const t of one(ctx)) { t.conditions.push({name: "protected from evil", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} is protected against aberrations, celestials, elementals, fey, fiends and undead.`, {kind: "cond", to: t.id}); } },
	divineFavor (st, ctx) { ctx.u.conditions.push({name: "divine favor", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${ctx.u.name}'s weapon attacks deal +1d4 radiant damage.`); },
	smite (st, ctx) {
		removeCondition(st, ctx.u, "smiting");
		ctx.u.conditions.push({name: "smiting", from: ctx.u.id, conc: ctx.conc, smite: ctx.sp.smite, level: ctx.lvl, dc: ctx.dc, label: ctx.sp.name, key: ctx.sp.key});
		log(st, `  ${ctx.u.name}'s next ${ctx.sp.smite.ranged ? "ranged weapon" : ctx.sp.smite.melee ? "melee weapon" : "weapon"} hit carries ${ctx.sp.name}.`);
	},
	guidingBolt (st, ctx) { return genericSpell(st, {...ctx, sp: {...ctx.sp, fx: null, guiding: true}}); },
	witchBolt (st, ctx) {
		const t = one(ctx)[0];
		const res = doAttack(st, ctx.u, {id: "sp", name: "Witch Bolt", toHit: ctx.atkB, ranged: true, spell: true, range: [30, 30], damage: rollSpellDamage(ctx)}, t, {spell: ctx.sp});
		if (!res.hit || !conscious(t)) { dropConcentration(st, ctx.u, "the bolt missed"); return; }
		ctx.u.sustained.push({id: "witch-bolt", name: "Witch Bolt (1d12)", time: "action", kind: "auto", dice: "1d12", type: "lightning", target: t.id, range: 30, conc: ctx.conc});
		log(st, `  A beam of crackling energy links ${ctx.u.name} and ${t.name}.`);
	},
	hellishRebuke () { throw new Error("Hellish Rebuke is cast as a reaction: it happens when you are damaged"); },
	enlarge (st, ctx) {
		const t = one(ctx)[0]; const big = !/reduce/i.test(ctx.cmd.variant || "");
		if (hostile(ctx.u, t)) { const r = saveRoll(st, t, "con", ctx.dc); if (r.ok) { dropConcentration(st, ctx.u, "the target resisted"); return; } }
		t.conditions.push({name: big ? "enlarged" : "reduced", from: ctx.u.id, conc: ctx.conc});
		log(st, `  ${t.name} is ${big ? "enlarged: +1d4 weapon damage, advantage on Strength checks and saves" : "reduced: -1d4 weapon damage, disadvantage on Strength checks and saves"}.`, {kind: "cond", to: t.id});
	},
	flameBlade (st, ctx) {
		const u = ctx.u; const n = 3 + Math.floor((ctx.lvl - 2) / 2);
		u.attacks = u.attacks.filter(a => a.id !== "flame-blade");
		u.attacks.unshift({id: "flame-blade", name: "Flame Blade", toHit: ctx.atkB, melee: true, reach: 5, spell: true, damage: [{dice: `${n}d6`, type: "fire"}], conc: ctx.conc});
		log(st, `  A fiery blade forms in ${u.name}'s hand: melee spell attack, ${n}d6 fire.`);
	},
	heatMetal (st, ctx) {
		const t = one(ctx)[0]; const dd = `${2 + ctx.lvl - 2}d8`;
		const rr = dice.roll(dd); log(st, `  ${t.name}'s metal glows red-hot: ${damage(st, t, rr.total, "fire", {src: ctx.u.id})} fire damage (${rr.text}).`, {kind: "dmg", to: t.id});
		ctx.u.sustained.push({id: "heat-metal", name: "Heat Metal", time: "bonus", kind: "auto", dice: dd, type: "fire", target: t.id, range: 60, conc: ctx.conc});
	},
	acidArrow (st, ctx) {
		const t = one(ctx)[0]; const d = `${4 + ctx.lvl - 2}d4`; const d2 = `${2 + ctx.lvl - 2}d4`;
		const res = doAttack(st, ctx.u, {id: "sp", name: "Melf's Acid Arrow", toHit: ctx.atkB, ranged: true, spell: true, range: [90, 90], damage: [{dice: d, type: "acid"}]}, t, {spell: ctx.sp});
		if (res.hit) { if (conscious(t)) t.conditions.push({name: "acid", from: ctx.u.id, endOfTurnOf: t.id, dmgAtEnd: {dice: d2, type: "acid"}, label: "Acid Arrow"}); }
		else if (!res.blocked) { const rr = dice.roll(d); const n = Math.floor(rr.total / 2); log(st, `  The acid splashes ${t.name}: ${damage(st, t, n, "acid", {src: ctx.u.id})} acid damage (half of ${rr.total}).`, {kind: "dmg", to: t.id}); }
	},
	bestowCurse (st, ctx) {
		const t = one(ctx)[0]; const r = saveRoll(st, t, "wis", ctx.dc);
		if (r.ok) { if (ctx.conc) dropConcentration(st, ctx.u, "the target resisted"); return; }
		t.conditions.push({name: "hexed", from: ctx.u.id, conc: ctx.lvl >= 5 ? null : ctx.conc, type: "necrotic", dice: "1d8", label: "Bestow Curse"});
		log(st, `  ${t.name} is cursed: ${ctx.u.name}'s attacks and spells deal +1d8 necrotic to it.`, {kind: "cond", to: t.id});
	},
	callLightning (st, ctx) {
		const dd = `${3 + ctx.lvl - 3}d10`;
		ctx.u.sustained.push({id: "call-lightning", name: "Call Lightning (bolt)", time: "action", kind: "bolt", point: true, dice: dd, type: "lightning", save: "dex", dc: ctx.dc, size: 5, range: 120, conc: ctx.conc});
		log(st, `  A storm cloud gathers overhead: each turn ${ctx.u.name} can call down a bolt (${dd} lightning, DEX save for half) as an action.`);
		bolt(st, ctx.u, ctx.point, {dice: dd, type: "lightning", save: "dex", dc: ctx.dc, size: 5});
	},
	crusaderMantle (st, ctx) { ctx.u.conditions.push({name: "crusader's mantle", from: ctx.u.id, conc: ctx.conc}); log(st, `  Holy power radiates from ${ctx.u.name}: allies within 30 ft. deal +1d4 radiant with weapon hits.`); },
	elementalWeapon (st, ctx) {
		const t = one(ctx)[0]; const ty = ENERGY_OK.includes(ctx.cmd.variant) ? ctx.cmd.variant : "fire";
		const k = ctx.lvl >= 7 ? 3 : ctx.lvl >= 5 ? 2 : 1;
		t.conditions.push({name: "elemental weapon", from: ctx.u.id, conc: ctx.conc, bonus: k, dice: `${k}d4`, type: ty, label: "Elemental Weapon"});
		log(st, `  ${t.name}'s weapon becomes elemental: +${k} to hit, +${k}d4 ${ty}.`, {kind: "cond", to: t.id});
	},
	vampiricTouch (st, ctx) {
		const t = one(ctx)[0]; const dd = `${3 + ctx.lvl - 3}d6`;
		const atk = {id: "vampiric", name: "Vampiric Touch", toHit: ctx.atkB, melee: true, reach: 5, spell: true, damage: [{dice: dd, type: "necrotic"}], lifesteal: true};
		ctx.u.sustained.push({id: "vampiric-touch", name: "Vampiric Touch", time: "action", kind: "attack", range: 5, attack: atk, conc: ctx.conc});
		doAttack(st, ctx.u, atk, t, {spell: ctx.sp});
	},
	banishment (st, ctx) {
		for (const t of one(ctx)) { const r = saveRoll(st, t, "cha", ctx.dc); if (r.ok) continue; t.conditions.push({name: "banished", from: ctx.u.id, conc: ctx.conc}, {name: "incapacitated", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} vanishes to a harmless demiplane.`, {kind: "cond", to: t.id}); }
		concCleanup(st, {conc: ctx.conc, from: ctx.u.id});
	},
	fireShield (st, ctx) {
		const warm = !/chill/i.test(ctx.cmd.variant || "");
		removeCondition(st, ctx.u, "fire shield");
		ctx.u.conditions.push({name: "fire shield", from: ctx.u.id, resist: [warm ? "cold" : "fire"], type: warm ? "fire" : "cold"});
		log(st, `  ${warm ? "Warm" : "Chill"} flames wreathe ${ctx.u.name}: resistance to ${warm ? "cold" : "fire"}, melee attackers take 2d8 ${warm ? "fire" : "cold"}.`);
	},
	phantasmalKiller (st, ctx) {
		const t = one(ctx)[0]; const r = saveRoll(st, t, "wis", ctx.dc);
		if (r.ok) { dropConcentration(st, ctx.u, "the target resisted"); return; }
		addCondition(st, t, "frightened", {from: ctx.u.id, conc: ctx.conc, repeatSave: true, save: "wis", dc: ctx.dc, failDmg: {dice: `${4 + ctx.lvl - 4}d10`, type: "psychic"}, label: "Phantasmal Killer"});
		log(st, `  ${t.name} sees its deepest fear: frightened, and 4d10 psychic at the end of each turn it fails a WIS save.`, {kind: "cond", to: t.id});
	},
	contagion (st, ctx) {
		const t = one(ctx)[0];
		const res = doAttack(st, ctx.u, {id: "sp", name: "Contagion", toHit: ctx.atkB, melee: true, reach: 5, spell: true, damage: []}, t, {spell: ctx.sp});
		if (res.hit && conscious(t)) { addCondition(st, t, "poisoned", {from: ctx.u.id}); log(st, `  ${t.name} is poisoned (the disease takes hold over the next turns: the DM tracks the saves).`, {kind: "cond", to: t.id}); }
	},
	aid (st, ctx) { const n = 5 * (ctx.lvl - 1); for (const t of one(ctx)) { t.maxHp += n; t.hp += n; log(st, `  ${t.name}'s hit point maximum and current hit points rise by ${n}.`, {kind: "heal", to: t.id}); } },
	barkskin (st, ctx) { const t = one(ctx)[0]; t.conditions.push({name: "barkskin", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name}'s skin turns rough as bark: AC at least 16 (now ${acOf(t)}).`, {kind: "cond", to: t.id}); },
	enhance (st, ctx) { for (const t of one(ctx)) { const r = dice.roll("2d6"); t.conditions.push({name: "bear's endurance", from: ctx.u.id, conc: ctx.conc}); tempHp(st, t, r.total, "Bear's Endurance"); } },
	lesserRestoration (st, ctx) { const t = one(ctx)[0]; const c = t.conditions.find(x => ["paralyzed", "poisoned", "blinded", "deafened"].includes(x.name)); if (!c) { log(st, `  (${t.name} has nothing to cure.)`); return; } removeCondition(st, t, c.name); log(st, `  ${t.name} is no longer ${c.name}.`, {kind: "heal", to: t.id}); },
	magicWeapon (st, ctx) { const t = one(ctx)[0]; const k = ctx.lvl >= 6 ? 3 : ctx.lvl >= 4 ? 2 : 1; t.conditions.push({name: "magic weapon", from: ctx.u.id, conc: ctx.conc, bonus: k, label: "Magic Weapon"}); log(st, `  ${t.name}'s weapon becomes magical: +${k} to hit and damage.`, {kind: "cond", to: t.id}); },
	mirrorImage (st, ctx) { removeCondition(st, ctx.u, "mirror image"); ctx.u.conditions.push({name: "mirror image", from: ctx.u.id, images: 3}); log(st, `  Three illusory duplicates of ${ctx.u.name} appear.`); },
	enfeeble (st, ctx) {
		const t = one(ctx)[0];
		const res = doAttack(st, ctx.u, {id: "sp", name: "Ray of Enfeeblement", toHit: ctx.atkB, ranged: true, spell: true, range: [60, 60], damage: []}, t, {spell: ctx.sp});
		if (res.hit && conscious(t)) { t.conditions.push({name: "enfeebled", from: ctx.u.id, conc: ctx.conc, repeatSave: true, save: "con", dc: ctx.dc}); log(st, `  ${t.name} is enfeebled: half damage with Strength weapon attacks.`, {kind: "cond", to: t.id}); }
		else dropConcentration(st, ctx.u, "the ray missed");
	},
	wardingBond (st, ctx) { const t = one(ctx)[0]; if (t === ctx.u) throw new Error("Choose another creature"); t.conditions.push({name: "warding bond", from: ctx.u.id, resist: "all"}); log(st, `  ${t.name} gains +1 AC and saves and resistance to all damage; ${ctx.u.name} takes the same damage it takes.`, {kind: "cond", to: t.id}); },
	seeInvisibility (st, ctx) { ctx.u.conditions.push({name: "see invisibility", from: ctx.u.id}); log(st, `  ${ctx.u.name} sees invisible creatures.`); },
	beacon (st, ctx) { for (const t of one(ctx)) { t.conditions.push({name: "beacon of hope", from: ctx.u.id, conc: ctx.conc}); log(st, `  ${t.name} is filled with hope: advantage on WIS and death saves, healing is maximised.`, {kind: "cond", to: t.id}); } },
	dispel (st, ctx) {
		const t = one(ctx)[0];
		const spellish = t.conditions.filter(c => c.conc || c.from && c.from !== "dm" && unit(st, c.from)?.spells?.length);
		const tags = [...new Set(spellish.map(c => c.conc).filter(Boolean))];
		let ended = 0;
		const end = tag => { const [cid] = tag.split(":"); const c = unit(st, cid); const lvl = c?.concentration && `${c.id}:${c.concentration.key}` === tag ? c.concentration.level || 3 : 3;
			if (lvl > ctx.lvl) { const r = dice.d20(); const tot = r.natural + (ctx.sp.abilMod ?? 0); log(st, `  Ability check against a ${ord(lvl)}-level spell: ${r.text} ${fmt(ctx.sp.abilMod ?? 0)} = ${tot} vs DC ${10 + lvl}`, {kind: "roll"}); if (tot < 10 + lvl) return; }
			t.conditions = t.conditions.filter(c2 => c2.conc !== tag); ended++; concCleanup(st, {conc: tag, from: cid}); };
		for (const tag of tags) end(tag);
		if (t.summonedBy && t.conc) { end(t.conc); t.dead = true; t.hp = 0; log(st, `  ${t.name} is dispelled.`); return; }
		for (const c of spellish.filter(c => !c.conc && ["mage armor", "warding bond", "armor of agathys", "fire shield", "mirror image", "see invisibility", "hexed", "blade ward"].includes(c.name))) { t.conditions = t.conditions.filter(x => x !== c); ended++; }
		log(st, ended ? `  The magic on ${t.name} unravels.` : `  (No spell to end on ${t.name}.)`);
	},
	protEnergy (st, ctx) { const t = one(ctx)[0]; const ty = ENERGY_OK.includes(ctx.cmd.variant) ? ctx.cmd.variant : "fire"; t.conditions.push({name: "protected", from: ctx.u.id, conc: ctx.conc, resist: [ty], label: `Protection from ${ty}`}); log(st, `  ${t.name} resists ${ty} damage.`, {kind: "cond", to: t.id}); },
	revivify (st, ctx) { const t = one(ctx)[0]; t.dead = false; t.hp = 1; t.death = {s: 0, f: 0}; t.stable = false; removeCondition(st, t, "unconscious"); log(st, `  ${t.name} returns to life with 1 hit point!`, {kind: "heal", to: t.id}); if (!st.order.includes(t.id)) st.order.push(t.id); },
	conjure (st, ctx) {
		const mk = nodeOnly("./units")?.monsterByName;
		const opt = String(ctx.cmd.variant || "Eight Wolves");
		const [name, n0] = /dire wol/i.test(opt) ? ["Dire Wolf", 2] : /bear/i.test(opt) ? ["Black Bear", 4] : /boar/i.test(opt) ? ["Giant Boar", 1] : ["Wolf", 8];
		const n = n0 * (ctx.lvl >= 9 ? 4 : ctx.lvl >= 7 ? 3 : ctx.lvl >= 5 ? 2 : 1);
		const base = ctx.sp.beasts?.[name] ? clone(ctx.sp.beasts[name]) : mk ? mk(name) : null;
		if (!base) { log(st, `  (No stat block for ${name}: the DM places the beasts.)`); return; }
		const p = ctx.point; if (distPt(ctx.u, p) > 60) throw new Error("Too far: 60 ft.");
		const A = nodeOnly("./assets");
		const spots = []; for (let r = 0; r < 6 && spots.length < n; r++) for (let dy = -r; dy <= r && spots.length < n; dy++) for (let dx = -r; dx <= r && spots.length < n; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = p.x + dx; const y = p.y + dy; if (canStand(st, {...base, id: "?"}, x, y) && !spots.some(q => Math.abs(q[0] - x) < base.size && Math.abs(q[1] - y) < base.size)) spots.push([x, y]); }
		let i = st.order.indexOf(ctx.u.id);
		spots.forEach(([x, y], j) => {
			const s = addUnit(st, base, {side: ctx.u.side, x, y, auto: true, owner: ctx.u.owner, name: n > 1 ? `${name} ${j + 1}` : name});
			s.summonedBy = ctx.u.id; s.conc = ctx.conc; s.initiative = ctx.u.initiative - 0.001; s.statName = name;
			if (A) s.token = A.tokenFor(A.monsterNames(name, name, "beast"), {creatureSize: s.size, type: "beast"});
			st.order.splice(++i, 0, s.id);
		});
		log(st, `  ${spots.length} × ${name} appear and act right after ${ctx.u.name}.`, {fx: {type: "summon", to: st.units[st.units.length - 1]?.id}});
	},
	zone (st, ctx) {
		const z0 = ctx.sp.zone; const area = ctx.sp.area;
		const p = ctx.point; if (ctx.range && distPt(ctx.u, p) > ctx.range) throw new Error("Point out of range");
		const z = {id: `z${st.seq}`, ...z0, owner: ctx.u.id, conc: ctx.conc, area, point: p, dc: ctx.dc, name: ctx.sp.name, dice: z0.dice ? upDice({...z0, base: ctx.sp.level}, ctx.lvl) : null, hits: {}};
		st.zones.push(z);
		if (z0.move) ctx.u.sustained.push({id: `move-${z.id}`, name: `Move ${ctx.sp.name}`, time: z0.move.time, kind: "moveZone", zone: z.id, point: true, feet: z0.move.feet, conc: ctx.conc});
		log(st, `  ${ctx.sp.name} fills the area${z.dice ? ` (${z.dice} ${z.type}${z.save ? `, ${z.save.toUpperCase()} save${z.half ? " for half" : ""}` : ""})` : ""}.`, {fx: {type: "area", from: ctx.u.id, area, point: p, dmg: z.type || "magic"}});
		// creatures already inside are hit when the area appears only for "sleet/tentacles"-like spells; the rest on entering or starting a turn there
		if (["tentacles", "sleetStorm"].includes(z.kind)) for (const v of areaUnits(st, ctx.u, area, p)) zoneHit(st, z, v, "enter");
	},
});
const ENERGY_OK = ["acid", "cold", "fire", "lightning", "thunder", "poison"];

/** a lightning bolt (Call Lightning) or similar burst at a point */
function bolt (st, u, p, {dice: dd, type, save, dc, size}) {
	const area = {shape: "cylinder", size};
	const victims = areaUnits(st, u, area, p);
	const rr = dice.roll(dd);
	log(st, `  A bolt strikes: ${rr.text} = ${rr.total} ${type}.`, {kind: "dmgroll", fx: {type: "area", from: u.id, area, point: p, dmg: type}});
	for (const v of victims) { const r = saveRoll(st, v, save, dc); const n = saveDmg(v, save, r.ok, rr.total, true); if (n) log(st, `  ${v.name} takes ${damage(st, v, n, type, {src: u.id})} ${type} damage.`, {kind: "dmg", to: v.id}); }
}

/** a lingering area hits a creature (on entering, at the start or the end of its turn) */
function zoneHit (st, z, v, why) {
	const caster = unit(st, z.owner);
	if (!caster || !conscious(v)) return;
	const turnKey = `${st.round}:${st.turn}`;
	if (why !== "walk" && why !== "end") { if (z.hits[v.id] === turnKey) return; z.hits[v.id] = turnKey; }
	if (z.kind === "tentacles" && v.conditions.some(c => c.name === "restrained" && c.zone === z.id)) {
		const rr = dice.roll(z.dice); log(st, `  ${z.name}: ${v.name} takes ${damage(st, v, rr.total, z.type, {src: caster.id})} ${z.type} damage (${rr.text}).`, {kind: "dmg", to: v.id}); return;
	}
	let ok = false;
	if (z.save) { log(st, `${v.name} is caught in ${z.name}.`); ok = saveRoll(st, v, z.save, z.dc).ok; }
	if (z.dice) { const rr = dice.roll(z.dice); const n = z.save ? saveDmg(v, z.save, ok, rr.total, z.half) : rr.total; if (n) log(st, `  ${z.name}: ${v.name} takes ${damage(st, v, n, z.type, {src: caster.id})} ${z.type} damage (${rr.text}).`, {kind: "dmg", to: v.id}); }
	if (z.cond && !ok && conscious(v) && !has(v, z.cond)) { addCondition(st, v, z.cond, {from: caster.id, conc: z.conc, zone: z.id}); log(st, `  ${v.name} is ${z.cond}.`, {kind: "cond", to: v.id}); }
}
const inZone = (st, z, v) => { const c = unit(st, z.owner); return !!c && z.point && inArea(st, c, z.area, z.point, v); };
function zoneEndTurn (st, z, u) {
	if (!z.point || !conscious(u)) return;
	if (z.kind === "flamingSphere" && dist({x: z.point.x, y: z.point.y, size: 1}, u) <= 5) zoneHit(st, z, u, "end");
	if (z.end && inZone(st, z, u)) { const caster = unit(st, z.owner); const r = saveRoll(st, u, z.end.save, z.dc); if (!r.ok) { const rr = dice.roll(z.end.dice); log(st, `  ${z.name}: ${u.name} takes ${damage(st, u, rr.total, z.end.type, {src: caster?.id})} ${z.end.type} damage (${rr.text}).`, {kind: "dmg", to: u.id}); } }
}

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

function sustain (st, u, id, {targets = [], point = null}) {
	const s = (u.sustained || []).find(x => x.id === id);
	if (!s) throw new Error("Not available");
	if (s.kind === "dash") { payCost(st, u, s.time); st.budget.move += st.budget.speed; log(st, `${u.name} dashes (${s.name.replace(/ \(.*$/, "")}).`); return; }
	if (s.kind === "auto") {
		const t = unit(st, s.target);
		if (!t || !conscious(t) || dist(u, t) > s.range) { u.sustained = u.sustained.filter(x => x !== s); if (s.id === "witch-bolt") dropConcentration(st, u, "the target is out of reach"); throw new Error("The target is out of reach: the effect ends"); }
		payCost(st, u, s.time);
		const rr = dice.roll(s.dice);
		log(st, `${u.name} sustains ${s.name.replace(/ \(.*$/, "")}: ${t.name} takes ${damage(st, t, rr.total, s.type, {src: u.id})} ${s.type} damage (${rr.text}).`, {kind: "dmg", to: t.id, fx: {type: "bolt", from: u.id, to: t.id, dmg: s.type, hit: true}});
		return;
	}
	if (s.point) {
		if (!point) throw new Error("Choose a point");
		if (s.kind === "bolt") { if (distPt(u, point) > s.range) throw new Error("Out of range"); payCost(st, u, s.time); log(st, `${u.name} calls down a bolt of lightning.`, {kind: "spell", from: u.id}); bolt(st, u, point, s); return; }
		if (s.kind === "moveZone") {
			const z = (st.zones || []).find(x => x.id === s.zone); if (!z) throw new Error("The spell has ended");
			if (dist({x: z.point.x, y: z.point.y, size: 1}, {x: point.x, y: point.y, size: 1}) > s.feet) throw new Error(`It moves up to ${s.feet} ft.`);
			payCost(st, u, s.time);
			const ram = z.kind === "flamingSphere" ? st.units.find(o => conscious(o) && cells(o).some(([cx, cy]) => cx === point.x && cy === point.y)) : null;
			z.point = {x: point.x, y: point.y};
			log(st, `${u.name} moves the ${z.name}.`, {fx: {type: "area", from: u.id, area: z.area, point: z.point, dmg: z.type || "magic"}});
			if (ram) zoneHit(st, z, ram, "end");
			else if (z.kind === "moonbeam") for (const v of st.units.filter(o => conscious(o) && inZone(st, z, o))) zoneHit(st, z, v, "enter");
			return;
		}
	}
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

/* ====================== class features (PHB 2014) ====================== */

/** what a hero's class lets it do now: buttons for the action bar, and the AI's menu */
function featureList (st, u) {
	const cf = cfOf(u); const b = st.budget; const out = [];
	if (!b || b.uid !== u.id) return out;
	const F = (id, name, time, ok, extra = {}) => out.push({id, name, time, enabled: !!ok && (time === "free" || time === "move" || (time === "bonus" ? !!b.bonus : time === "action" ? !!b.action : true)), ...extra});
	const allies = r => st.units.filter(o => !hostile(u, o) && alive(o) && dist(u, o) <= r).map(o => o.id);
	if (u.res?.rage && !has(u, "raging") && !u.form) {
		F("rage", "Rage", "bonus", resLeft(u, "rage") > 0 && !u.armorHeavy, {sub: `${resLeft(u, "rage")}/${u.res.rage.max} left · +${cf.rageDmg} melee damage, resist B/P/S`, variants: cf.frenzy ? ["Rage", "Frenzy"] : null});
	}
	if (cf.frenzy && has(u, "raging") && u.conditions.find(c => c.name === "raging")?.frenzy && !(b.bonusAtk?.n)) F("frenzy", "Frenzy attack", "bonus", true, {sub: "one melee weapon attack"});
	if (cf.reckless && !b.reckless && !b.attackAction && (b.action || b.attacksLeft)) F("reckless", "Reckless Attack", "free", true, {sub: "advantage on Strength melee attacks; attacks against you have advantage"});
	if (u.res?.actionSurge) F("actionSurge", "Action Surge", "free", resLeft(u, "actionSurge") > 0 && !b.surged, {sub: "one more action this turn"});
	if (cf.martialDie && b.monkAtk && !(b.bonusAtk?.n)) F("martialArts", "Martial Arts", "bonus", true, {sub: `one unarmed strike (1d${cf.martialDie})`});
	if (u.res?.ki) {
		if (b.attackAction && !(b.bonusAtk?.n)) F("flurry", "Flurry of Blows", "bonus", resLeft(u, "ki") > 0, {sub: `1 ki · two unarmed strikes${cf.openHand ? " (Open Hand)" : ""}`});
		F("patientDefense", "Patient Defense", "bonus", resLeft(u, "ki") > 0, {sub: "1 ki · Dodge"});
		F("stepWind", "Step of the Wind", "bonus", resLeft(u, "ki") > 0, {sub: "1 ki · Dash or Disengage", variants: ["Dash", "Disengage"]});
	}
	if (u.res?.layOnHands) F("layOnHands", "Lay on Hands", "action", resLeft(u, "layOnHands") > 0, {sub: `${resLeft(u, "layOnHands")} HP in the pool`, target: true, targets: allies(5).filter(id => unit(st, id).hp < unit(st, id).maxHp || unit(st, id).hp <= 0)});
	if (u.res?.channel) {
		const ch = resLeft(u, "channel") > 0;
		if (cf.turnUndead) F("turnUndead", "Turn Undead", "action", ch, {sub: `Channel Divinity · undead within 30 ft.${cf.destroyUndead ? `, destroys CR ${cf.destroyUndead === 0.5 ? "1/2" : cf.destroyUndead} or lower` : ""}`});
		if (cf.preserveLife) F("preserveLife", "Preserve Life", "action", ch, {sub: `Channel Divinity · ${cf.preserveLife} HP shared among allies within 30 ft.`});
		if (cf.sacredWeapon) F("sacredWeapon", "Sacred Weapon", "action", ch && !has(u, "sacred weapon"), {sub: `Channel Divinity · +${Math.max(1, u.mods.cha)} to weapon attacks for 1 minute`});
		if (cf.turnUnholy) F("turnUnholy", "Turn the Unholy", "action", ch, {sub: "Channel Divinity · fiends and undead within 30 ft."});
	}
	if (u.res?.inspiration) F("inspire", "Bardic Inspiration", "bonus", resLeft(u, "inspiration") > 0, {sub: `d${cf.bardDie} · ${resLeft(u, "inspiration")} left`, target: true, targets: allies(60).filter(id => id !== u.id && !has(unit(st, id), "inspired"))});
	if (cf.steadyAim) F("steadyAim", "Steady Aim", "bonus", !b.moved && !has(u, "steady aim"), {sub: "advantage on the next attack; no movement this turn"});
	if (cf.wildShape) {
		if (!u.form) F("wildShape", "Wild Shape", cf.wildShape.moon ? "bonus" : "action", resLeft(u, "wildShape") > 0, {sub: `${resLeft(u, "wildShape")} left · beasts up to CR ${cf.wildShape.maxCr < 1 ? `1/${Math.round(1 / cf.wildShape.maxCr)}` : cf.wildShape.maxCr}`, variants: (u.cf.forms || []).filter(f => roomFor(st, u, f.size || 1)).map(f => f.name), forms: (u.cf.forms || []).map(({unit: _u, ...x}) => x)});
		else {
			F("revert", "Revert to normal form", "bonus", true);
			if (cf.wildShape.moon) F("combatHeal", "Combat Wild Shape: heal", "bonus", slotsFor(u.form.orig, 1).length > 0, {sub: "spend a spell slot: 1d8 HP per slot level"});
		}
	}
	return out;
}

function useFeature (st, u, cmd) {
	const f = featureList(st, u).find(x => x.id === cmd.id);
	if (!f) throw new Error("Not available now");
	if (!f.enabled) throw new Error(`${f.name}: not now`);
	const b = st.budget; const cf = cfOf(u);
	const spend = () => { if (f.time === "bonus" || f.time === "action") payCost(st, u, f.time); };
	const target = () => { const t = unit(st, (cmd.targets || [])[0]); if (!t || !(f.targets || []).includes(t.id)) throw new Error("Choose a creature"); return t; };
	switch (cmd.id) {
		case "rage": {
			spend(); useRes(u, "rage");
			const frenzy = /frenzy/i.test(cmd.variant || "");
			u.conditions.push({name: "raging", from: u.id, expires: st.round + 10, frenzy, label: "Rage"});
			dropConcentration(st, u, "raging");
			log(st, `${u.name} flies into a rage${frenzy ? " (Frenzy)" : ""}: +${cf.rageDmg} damage with Strength melee attacks, resistance to bludgeoning, piercing and slashing.`, {kind: "spell", from: u.id});
			break;
		}
		case "frenzy": spend(); b.bonusAtk = {n: 1, kind: "melee", name: "Frenzy"}; log(st, `${u.name} attacks in a frenzy (bonus action).`); break;
		case "reckless": b.reckless = true; u.conditions.push({name: "reckless", from: u.id, startOfTurnOf: u.id}); log(st, `${u.name} attacks recklessly: advantage on Strength melee attacks, but attacks against it have advantage until its next turn.`); break;
		case "actionSurge": useRes(u, "actionSurge"); b.action = 1; b.surged = true; log(st, `${u.name} uses Action Surge: one more action this turn.`, {kind: "spell", from: u.id}); break;
		case "martialArts": spend(); b.bonusAtk = {n: 1, kind: "unarmed", name: "Martial Arts"}; log(st, `${u.name} follows up with a bonus unarmed strike (Martial Arts).`); break;
		case "flurry": spend(); useRes(u, "ki"); b.bonusAtk = {n: 2, kind: "unarmed", flurry: true, name: "Flurry of Blows"}; log(st, `${u.name} unleashes a Flurry of Blows (1 ki): two unarmed strikes.`); break;
		case "patientDefense": spend(); useRes(u, "ki"); u.dodging = true; log(st, `${u.name} takes the Dodge action (Patient Defense, 1 ki).`); break;
		case "stepWind": {
			spend(); useRes(u, "ki");
			if (/disengage/i.test(cmd.variant || "")) { b.disengaged = true; log(st, `${u.name} disengages (Step of the Wind, 1 ki).`); } else { b.move += b.speed; log(st, `${u.name} dashes (Step of the Wind, 1 ki).`); }
			break;
		}
		case "layOnHands": {
			const t = target(); spend();
			const left = resLeft(u, "layOnHands");
			const n = Math.max(1, Math.min(left, Number(cmd.amount) || (t.maxHp - Math.max(0, t.hp))));
			u.res.layOnHands.used += n; heal(st, t, n);
			log(st, `${u.name} uses Lay on Hands: ${t.name} regains ${n} HP (${left - n} left in the pool).`, {kind: "heal", to: t.id, fx: {type: "heal", from: u.id, to: t.id}});
			break;
		}
		case "turnUndead": case "turnUnholy": {
			spend(); useRes(u, "channel");
			const kinds = cmd.id === "turnUndead" ? ["undead"] : ["undead", "fiend"];
			const dc = Math.max(...(u.spells || []).map(x => x.dc || 0), 8 + u.pb + Math.max(u.mods.wis, u.mods.cha));
			log(st, `${u.name} presents a holy symbol: ${cmd.id === "turnUndead" ? "Turn Undead" : "Turn the Unholy"} (Channel Divinity).`, {kind: "spell", from: u.id, fx: {type: "area", from: u.id, area: {shape: "sphere", size: 30, self: true}, point: {x: u.x, y: u.y}, dmg: "radiant"}});
			const victims = st.units.filter(o => conscious(o) && hostile(u, o) && kinds.includes(String(o.type || "").toLowerCase()) && dist(u, o) <= 30);
			if (!victims.length) log(st, "  (No creature to turn within 30 ft.)");
			for (const t of victims) {
				const r = saveRoll(st, t, "wis", dc);
				if (r.ok) continue;
				const crS = String(t.cr ?? 99); const crN = crS.includes("/") ? Number(crS.split("/")[0]) / Number(crS.split("/")[1]) : Number(crS);
				if (cmd.id === "turnUndead" && cf.destroyUndead && crN <= cf.destroyUndead) { damage(st, t, t.hp, "radiant", {src: u.id}); log(st, `  ${t.name} is destroyed!`, {kind: "death"}); continue; }
				t.conditions.push({name: "turned", from: u.id, endsOnDamage: true, endsWith: ["frightened"], expires: st.round + 10}, {name: "frightened", from: u.id, expires: st.round + 10});
				log(st, `  ${t.name} is turned: it must flee and can't take reactions (1 minute, or until it takes damage).`, {kind: "cond", to: t.id});
			}
			break;
		}
		case "preserveLife": {
			spend(); useRes(u, "channel");
			let pool = cf.preserveLife;
			log(st, `${u.name} uses Preserve Life (Channel Divinity): ${pool} HP to share.`, {kind: "spell", from: u.id});
			const pick = st.units.filter(o => !hostile(u, o) && !o.dead && dist(u, o) <= 30 && !["undead", "construct"].includes(String(o.type || "").toLowerCase()) && o.hp < Math.floor(o.maxHp / 2)).sort((a, c) => a.hp / a.maxHp - c.hp / c.maxHp);
			for (const t of pick) { if (pool <= 0) break; const n = Math.min(pool, Math.floor(t.maxHp / 2) - Math.max(0, t.hp)); if (n <= 0) continue; pool -= n; heal(st, t, n); log(st, `  ${t.name} regains ${n} HP.`, {kind: "heal", to: t.id, fx: {type: "heal", from: u.id, to: t.id}}); }
			if (!pick.length) log(st, "  (Nobody within 30 ft. is below half of their hit points.)");
			break;
		}
		case "sacredWeapon": spend(); useRes(u, "channel"); u.conditions.push({name: "sacred weapon", from: u.id, bonus: Math.max(1, u.mods.cha), expires: st.round + 10, label: "Sacred Weapon"}); log(st, `${u.name}'s weapon shines with holy light: +${Math.max(1, u.mods.cha)} to attack rolls for 1 minute.`, {kind: "spell", from: u.id}); break;
		case "inspire": { const t = target(); spend(); useRes(u, "inspiration"); t.conditions.push({name: "inspired", from: u.id, die: cf.bardDie}); log(st, `${u.name} inspires ${t.name}: a d${cf.bardDie} to add to one attack roll, save or check.`, {kind: "cond", to: t.id}); break; }
		case "steadyAim": spend(); b.move = 0; u.conditions.push({name: "steady aim", from: u.id, startOfTurnOf: u.id}); log(st, `${u.name} takes careful aim (Steady Aim): advantage on the next attack this turn.`); break;
		case "wildShape": {
			const forms = u.cf.forms || [];
			const fm = forms.find(x => x.name === cmd.variant) || forms[0];
			if (!fm) throw new Error("No beast form available");
			const mk = nodeOnly("./units")?.beastUnit;
			const beast = fm.unit ? clone(fm.unit) : mk ? mk(fm.name) : null;
			if (!beast) throw new Error(`No stat block for ${fm.name}`);
			if (!roomFor(st, u, beast.size)) throw new Error(`No room for a ${fm.name} here`);
			spend(); useRes(u, "wildShape");
			const keys = ["ac", "maxHp", "hp", "attacks", "speed", "scores", "mods", "saves", "size", "multi", "extraAttacks", "specials", "spells", "slots", "token", "packTactics", "fly", "type", "sneak"];
			u.form = {beast: fm.name, orig: Object.fromEntries(keys.map(k => [k, clone(u[k] ?? null)]))};
			Object.assign(u, {ac: beast.ac, maxHp: beast.maxHp, hp: beast.maxHp, attacks: beast.attacks, speed: beast.speed, size: beast.size, multi: beast.multi, extraAttacks: 0, specials: (beast.specials || []).map(x => ({...x, ready: true})), spells: [], packTactics: beast.packTactics, fly: beast.fly, type: "beast"});
			for (const a of ["str", "dex", "con"]) { u.scores[a] = beast.scores[a]; u.mods[a] = beast.mods[a]; u.saves[a] = Math.max(beast.saves[a], u.form.orig.saves[a] - u.form.orig.mods[a] + beast.mods[a]); }
			const A = nodeOnly("./assets"); if (A) u.token = A.tokenFor(A.monsterNames(fm.name, fm.name, "beast"), {creatureSize: u.size, type: "beast"});
			u.cf.wildShapeEnds = st.round + Math.max(1, Math.floor(cf.wildShape.level / 2)) * 600;
			log(st, `${u.name} turns into a ${fm.name} (Wild Shape): AC ${u.ac}, ${u.hp} HP.`, {kind: "spell", from: u.id, fx: {type: "summon", to: u.id}});
			break;
		}
		case "revert": spend(); revertShape(st, u, "by choice"); break;
		case "combatHeal": {
			spend();
			const k = slotsFor(u.form.orig, 1).sort((x, y) => slotLevel(u.form.orig, x) - slotLevel(u.form.orig, y))[Number(cmd.level) ? slotsFor(u.form.orig, 1).findIndex(x => slotLevel(u.form.orig, x) === Number(cmd.level)) : 0] || slotsFor(u.form.orig, 1)[0];
			u.form.orig.slots[k].used++;
			const lv = k === "pact" ? u.form.orig.slots.pact.level : Number(k);
			const rr = dice.roll(`${lv}d8`); heal(st, u, rr.total);
			log(st, `${u.name} spends a ${ord(lv)}-level slot to heal: +${rr.total} HP (${rr.text}).`, {kind: "heal", to: u.id});
			break;
		}
		default: throw new Error("Unknown feature");
	}
}

/** is there room here for the creature at another size (Wild Shape) */
function roomFor (st, u, size) { if (size <= u.size) return true; const old = u.size; u.size = size; const ok = canStand(st, u, u.x, u.y); u.size = old; return ok; }

/** a druid in beast form goes back to its own statistics (hit points as they were when it transformed) */
function revertShape (st, u, why) {
	if (!u.form) return;
	const o = u.form.orig;
	for (const [k, v] of Object.entries(o)) if (k !== "hp") u[k] = v;
	u.hp = o.hp;
	u.form = null; delete u.cf.wildShapeEnds;
	log(st, `${u.name} returns to its normal form${why ? ` (${why})` : ""}: ${u.hp}/${u.maxHp} HP.`, {kind: "cond", to: u.id});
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
		const wasIn = (st.zones || []).filter(z => z.trigger && z.point && inZone(st, z, u)).map(z => z.id);
		u.x = px; u.y = py; b.move -= cost - last; b.moved += cost - last; last = cost;
		u.facing = Math.round(((Math.atan2(py - prev[1], px - prev[0]) * 180 / Math.PI - 90) % 360 + 360) % 360);
		prev = [px, py]; seg.push([px, py]);
		for (const z of (st.zones || []).filter(z => z.trigger && z.point && inZone(st, z, u))) {
			if (z.trigger === "walk" || (/enter/.test(z.trigger) && !wasIn.includes(z.id))) { const seqZ = st.seq; zoneHit(st, z, u, z.trigger === "walk" ? "walk" : "enter"); if (st.seq > seqZ) flush(seqZ); }
		}
		if (!conscious(u) || has(u, "restrained") || has(u, "prone") && !b.wasProne) { flush(); b.move = 0; log(st, `${u.name}'s movement is stopped.`); return {path}; }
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
			const riders = {smite: cmd.smite, stun: cmd.stun};
			if (cmd.bonusAtk) {
				const ba = b.bonusAtk;
				if (!ba || ba.n <= 0) throw new Error("No bonus attack left");
				if (ba.kind === "unarmed" && !atk.monk) throw new Error(`${ba.name}: unarmed strikes${ba.flurry ? "" : " or monk weapons"} only`);
				if (ba.flurry && atk.id !== "unarmed") throw new Error("Flurry of Blows: unarmed strikes only");
				if (ba.kind === "melee" && !atk.melee) throw new Error(`${ba.name}: a melee weapon attack`);
				doAttack(st, u, atk, t, {...riders, flurry: !!ba.flurry});
				ba.n--;
				break;
			}
			if (cmd.haste) { payCost(st, u, "action", {haste: true}); doAttack(st, u, atk, t, riders); break; }
			if (!b.attacksLeft) { payCost(st, u, "action"); b.attacksLeft = u.multi ? u.multi.count : 1 + (u.extraAttacks || 0); b.attackAction = true; }
			doAttack(st, u, atk, t, riders);
			if (atk.monk) b.monkAtk = true;
			b.attacksLeft--;
			if (b.attacksLeft <= 0 && st.budget === b) b.attacksLeft = 0;
			break;
		}
		case "cast": castSpell(st, u, cmd.key, cmd); break;
		case "feature": useFeature(st, u, cmd); break;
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
		case "rest": for (const x of st.units.filter(v => v.side === "party")) { if (x.favored) x.favored.used = false; if (x.secondWind) x.secondWind.used = false; if (x.slots?.pact) x.slots.pact.used = 0; for (const r of Object.values(x.res || {})) if (cmd.long || r.per === "short") r.used = 0; if (cmd.long) { for (const s of Object.values(x.slots || {})) s.used = 0; if (x.sorcery) x.sorcery.used = 0; for (const sp of x.spells || []) if (sp.free) sp.free.used = 0; x.hp = x.maxHp; } } log(st, `The party takes a ${cmd.long ? "long" : "short"} rest.`); break;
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
	const others = st.units.filter(o => o !== u && alive(o) && !o.hidden && !has(o, "banished"));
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
				single: !sp.area && !sp.darts && !sp.selfOnly && (sp.targets?.base || 1) === 1 && !["mistyStep", "summon", "spiritualWeapon", "auraVitality", "spiritGuardians", "shield", "counterspell", "blur", "conjure"].includes(sp.fx) && sp.target !== "self",
				variants: sp.fx === "summon" ? summonVariants(sp) : sp.variants || null, variantType: !!sp.variantType, point: ["mistyStep", "summon", "conjure"].includes(sp.fx) || (!!sp.area && !sp.area.self),
				targets: sp.fx === "revivify" ? st.units.filter(o => o.dead && o.kind === "pc" && !hostile(u, o) && dist(u, o) <= 5).map(o => o.id)
					: sp.fx === "spareDying" ? st.units.filter(o => !o.dead && o.kind === "pc" && o.hp <= 0 && !o.stable && dist(u, o) <= 5).map(o => o.id)
					: sp.area || sp.target === "self" ? [] : others.concat(sp.target === "ally" || sp.heal ? [u] : [])
					.filter(o => (sp.target === "ally" ? !hostile(u, o) : sp.target === "enemy" && !sp.heal ? hostile(u, o) || has(o, "dominated") : true) && dist(u, o) <= rng && (rng <= 5 || sight(st, u, o).los) && (!sp.sight || visible(o)) && (o.hp > 0 || o.kind === "pc" || sp.heal)).map(o => o.id),
				farTargets: sp.area || sp.target === "self" ? [] : others.filter(o => dist(u, o) <= rng * 2 && sight(st, u, o).los).map(o => o.id),
			};
		}),
		specials: (u.specials || []).map(sp => ({id: sp.id, name: sp.name, area: sp.area, range: sp.range, ready: sp.ready && (!sp.perDay || (u.usesUsed[sp.id] || 0) < sp.perDay), enabled: !!b.action && sp.ready, dc: sp.dc, save: sp.save, damage: fmtD(sp.damage), recharge: sp.recharge,
			targets: sp.area ? [] : others.filter(o => dist(u, o) <= (sp.range || 5)).map(o => o.id)})),
		sustained: (u.sustained || []).map(s => ({id: s.id, name: s.name, time: s.time, enabled: s.time === "action" ? !!b.action : !!b.bonus, kind: s.kind, point: !!s.point, auto: s.kind === "auto" || s.kind === "dash",
			targets: others.concat([u]).filter(o => dist(u, o) <= (s.range || 5) && (s.kind === "heal" ? !hostile(u, o) : hostile(u, o)) && (s.kind !== "attack" || sight(st, u, o).los)).map(o => o.id)})),
		metamagic: u.sorcery ? (u.metamagic || []).map(mg => ({id: mg, cost: mg === "twinned" ? "spell level" : META_COST[mg] || 1})) : [],
		sorcery: u.sorcery ? {left: u.sorcery.max - u.sorcery.used, max: u.sorcery.max} : null,
		features: featureList(st, u),
		bonusAtk: b.bonusAtk?.n > 0 ? {n: b.bonusAtk.n, name: b.bonusAtk.name, attacks: (u.attacks || []).filter(a => (b.bonusAtk.kind === "unarmed" ? (b.bonusAtk.flurry ? a.id === "unarmed" : a.monk) : a.melee)).map(a => ({id: a.id, name: a.name, targets: others.filter(o => hostile(u, o) && (o.hp > 0 || o.kind === "pc") && canAttack(st, u, a, o).ok).map(o => o.id)}))} : null,
		res: Object.entries(u.res || {}).map(([k, r]) => ({id: k, name: r.name, left: r.max - r.used, max: r.max})),
		riders: {smite: !!cfOf(u).smite && slotsFor(u, 1).some(k => k !== "pact"), smiteSlots: slotsFor(u, 1).filter(k => k !== "pact").map(k => Number(k)), stun: !!cfOf(u).stunning && resLeft(u, "ki") > 0},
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
