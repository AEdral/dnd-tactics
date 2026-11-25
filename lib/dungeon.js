/* The party's status kept in a dungeon (hit points, spent slots and uses, hit dice…), so that it carries from one fight
 * to the next even across games, and short / long rests taken on the dungeon board. Rules: PHB 2014 ch. 8. */
"use strict";
const LIB = require("./library");
const dice = require("./dice");

const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));

/** what is saved of a hero */
function snapshot (u) {
	return {
		name: u.name, hp: u.hp, maxHp: u.maxHp, temp: u.temp || 0, ac: u.ac, conMod: u.mods?.con || 0,
		dead: !!u.dead, stable: !!u.stable, death: clone(u.death) || {s: 0, f: 0},
		slots: clone(u.slots) || {}, sorcery: clone(u.sorcery) || null, usesUsed: clone(u.usesUsed) || {},
		secondWind: clone(u.secondWind) || null, favored: clone(u.favored) || null, felineAgility: clone(u.felineAgility) || null,
		hitDice: clone(u.hitDice) || [],
		free: Object.fromEntries((u.spells || []).filter(s => s.free).map(s => [s.key, s.free.used || 0])),
		mageArmor: (u.conditions || []).some(c => c.name === "mage armor"),
		at: Date.now(),
	};
}
/** puts the saved status back on a hero that was just built from its sheet */
function apply (u, s) {
	if (!s) return u;
	for (const k of ["hp", "temp", "dead", "stable", "death", "slots", "sorcery", "usesUsed", "secondWind", "favored", "felineAgility", "hitDice"]) if (s[k] !== undefined && s[k] !== null) u[k] = clone(s[k]);
	u.hp = Math.min(u.hp, u.maxHp);
	for (const sp of u.spells || []) if (sp.free && s.free?.[sp.key] != null) sp.free.used = s.free[sp.key];
	if (u.hp <= 0 && !u.dead) u.conditions = [...(u.conditions || []).filter(c => c.name !== "unconscious"), {name: "unconscious", from: u.id}];
	return u;
}

/** saves the heroes of a game into its dungeon */
function save (dungeonId, units) {
	const d = LIB.get("dungeons", dungeonId); if (!d) return null;
	d.status = d.status || {};
	for (const u of units) if (u.side === "party" && u.kind === "pc" && u.libraryId) d.status[u.libraryId] = snapshot(u);
	d.updatedAt = Date.now();
	LIB.put("dungeons", d.id, d);
	return d.status;
}

/* ---- rests on the board ---- */
function shortRest (d) {
	for (const s of Object.values(d.status || {})) {
		if (s.dead) continue;
		if (s.slots?.pact) s.slots.pact.used = 0;
		if (s.secondWind) s.secondWind.used = false;
		if (s.favored) s.favored.used = false;
		if (s.felineAgility) s.felineAgility.ready = true;
	}
	d.resting = "short";
}
function spendHitDie (d, charId, faces) {
	const s = d.status?.[charId];
	if (!s) throw new Error("This hero is unhurt: nothing to heal");
	if (d.resting !== "short") throw new Error("Hit dice are spent during a short rest");
	if (s.dead) throw new Error(`${s.name} is dead`);
	if (s.hp >= s.maxHp) throw new Error(`${s.name} has full hit points`);
	const hd = (s.hitDice || []).find(x => (!faces || x.faces === Number(faces)) && x.used < x.max);
	if (!hd) throw new Error("No hit dice left");
	hd.used++;
	const r = dice.roll(`1d${hd.faces}`);
	const gain = Math.max(0, r.total + s.conMod);
	s.hp = Math.min(s.maxHp, s.hp + gain);
	if (s.hp > 0) { s.stable = false; s.death = {s: 0, f: 0}; }
	return {roll: r.total, gain, hp: s.hp};
}
function longRest (d) {
	for (const s of Object.values(d.status || {})) {
		if (s.dead) continue;
		s.hp = s.maxHp; s.temp = 0; s.stable = false; s.death = {s: 0, f: 0};
		for (const sl of Object.values(s.slots || {})) sl.used = 0;
		if (s.sorcery) s.sorcery.used = 0;
		s.usesUsed = {}; s.free = {}; s.mageArmor = false;
		if (s.secondWind) s.secondWind.used = false;
		if (s.favored) s.favored.used = false;
		if (s.felineAgility) s.felineAgility.ready = true;
		const total = (s.hitDice || []).reduce((a, x) => a + x.max, 0);
		let back = Math.max(1, Math.floor(total / 2));
		for (const x of [...(s.hitDice || [])].sort((a, b) => b.faces - a.faces)) { const n = Math.min(back, x.used); x.used -= n; back -= n; }
	}
	d.resting = null;
}

module.exports = {snapshot, apply, save, shortRest, spendHitDie, longRest};
