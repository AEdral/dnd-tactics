/* Rests between fights (PHB 2014, chapter 8), on a game state: no files, no data, so the online session server
 * (Cloudflare) runs them too. */
"use strict";
const E = require("./engine");
const dice = require("./dice");

/** a druid in beast form changes back */
function revert (st, u) { const o = u.form.orig; for (const [k, v] of Object.entries(o)) if (k !== "hp") u[k] = v; u.hp = o.hp; u.form = null; }

/** short rest: pact slots, Second Wind and similar come back; heroes may spend hit dice */
function shortRest (st) {
	for (const u of st.units.filter(v => v.side === "party" && v.kind === "pc" && !v.dead)) {
		if (u.slots?.pact) u.slots.pact.used = 0;
		if (u.secondWind) u.secondWind.used = false;
		if (u.favored) u.favored.used = false;
		if (u.felineAgility) u.felineAgility.ready = true;
		if (u.form) revert(st, u);
		for (const r of Object.values(u.res || {})) if (r.per === "short") r.used = 0;
		// Arcane Recovery (wizard): once a day, spell slots back up to half the wizard level (none of 6th level or higher)
		if (u.cf?.arcaneRecovery && u.res?.arcaneRecovery && u.res.arcaneRecovery.used < 1) {
			let budget = u.cf.arcaneRecovery; const got = [];
			for (const lv of [5, 4, 3, 2, 1]) { const sl = u.slots?.[lv]; while (sl && sl.used > 0 && lv <= budget) { sl.used--; budget -= lv; got.push(lv); } }
			if (got.length) { u.res.arcaneRecovery.used = 1; E.log(st, `${u.name} uses Arcane Recovery: slots back (${got.map(l => `${l}${["", "st", "nd", "rd"][l] || "th"}`).join(", ")}).`); }
		}
	}
	st.rest = {kind: "short"};
	E.log(st, "Short rest (1 hour): pact slots, Second Wind, Ki, Action Surge, Channel Divinity, Wild Shape and the other short-rest abilities are back. Heroes can spend hit dice.", {kind: "header"});
}
/** spend one hit die during a short rest: roll it + Constitution modifier */
function spendHitDie (st, u, faces) {
	if (st.rest?.kind !== "short") throw new Error("Hit dice are spent during a short rest");
	if (u.dead) throw new Error(`${u.name} is dead`);
	const hd = (u.hitDice || []).find(d => (!faces || d.faces === Number(faces)) && d.used < d.max);
	if (!hd) throw new Error("No hit dice left");
	if (u.hp >= u.maxHp) throw new Error(`${u.name} has full hit points`);
	hd.used++;
	const r = dice.roll(`1d${hd.faces}`);
	const gain = Math.max(0, r.total + (u.mods?.con || 0));
	const before = u.hp; u.hp = Math.min(u.maxHp, u.hp + gain);
	if (u.hp > 0) { u.stable = false; u.death = {s: 0, f: 0}; u.conditions = u.conditions.filter(c => !["unconscious"].includes(c.name)); }
	E.log(st, `${u.name} spends a hit die: d${hd.faces} (${r.total}) ${u.mods?.con >= 0 ? "+" : "−"} ${Math.abs(u.mods?.con || 0)} = +${u.hp - before} HP (${u.hp}/${u.maxHp}).`, {kind: "heal", to: u.id});
}
/** long rest: everything back, half of the hit dice (at least one) */
function longRest (st) {
	for (const u of st.units.filter(v => v.side === "party" && v.kind === "pc" && !v.dead)) {
		u.hp = u.maxHp; u.temp = 0; u.stable = false; u.death = {s: 0, f: 0};
		for (const sl of Object.values(u.slots || {})) sl.used = 0;
		if (u.sorcery) u.sorcery.used = 0;
		u.usesUsed = {};
		if (u.form) revert(st, u);
		for (const r of Object.values(u.res || {})) r.used = 0;
		for (const sp of u.spells || []) if (sp.free) sp.free.used = 0;
		if (u.secondWind) u.secondWind.used = false;
		if (u.favored) u.favored.used = false;
		if (u.felineAgility) u.felineAgility.ready = true;
		const total = (u.hitDice || []).reduce((a, d) => a + d.max, 0);
		let back = Math.max(1, Math.floor(total / 2));
		for (const d of [...(u.hitDice || [])].sort((a, b) => b.faces - a.faces)) { const n = Math.min(back, d.used); d.used -= n; back -= n; }
		u.conditions = [];
	}
	st.rest = null;
	E.log(st, "Long rest (8 hours): hit points, spell slots and abilities are back, and half of the hit dice.", {kind: "header"});
}

module.exports = {shortRest, spendHitDie, longRest};
