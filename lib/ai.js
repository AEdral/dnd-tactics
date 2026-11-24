/* Simple tactical AI for automatic creatures: one command at a time, re-planned after each step. */
"use strict";
const E = require("./engine");
const dice = require("./dice");

const hpFrac = u => u.hp / u.maxHp;

function bestPoint (st, u, area, range) {
	// candidate centres: enemy squares (and the caster itself for cones/lines)
	const enemies = E.enemiesOf(st, u);
	let best = null;
	for (const e of enemies) {
		const p = {x: e.x, y: e.y};
		if (!area.self && range && E.dist(u, {x: p.x, y: p.y, size: 1}) > range) continue;
		const hit = E.areaUnits(st, u, area, p);
		const foes = hit.filter(h => E.hostile(u, h) && E.conscious(h)).length;
		const friends = hit.filter(h => !E.hostile(u, h) && h !== u).length + (area.shape === "sphere" && !area.self && E.dist(u, {x: p.x, y: p.y, size: 1}) <= area.size ? 1 : 0);
		const score = foes * 2 - friends * 3;
		if (foes && (!best || score > best.score)) best = {p, score, foes, friends};
	}
	return best && best.friends === 0 ? best : null;
}

function inRangeTargets (st, u, range, needLos = true) {
	return E.enemiesOf(st, u).filter(e => E.dist(u, e) <= range && (!needLos || E.sight(st, u, e).los));
}

function chooseAttackNow (st, u) {
	const enemies = E.enemiesOf(st, u).sort((a, b) => a.hp - b.hp);
	let best = null;
	for (const atk of u.attacks || []) {
		if (atk.id === "unarmed" && u.attacks.length > 1) continue;
		for (const e of enemies) {
			const c = E.canAttack(st, u, atk, e);
			if (!c.ok) continue;
			let score = E.avgDmg(atk) + (atk.toHit || 0) * 0.5 - (c.long ? 3 : 0) - (c.ranged && E.enemiesOf(st, u).some(x => E.dist(u, x) <= 5) ? 3 : 0) + (e.hp <= E.avgDmg(atk) ? 4 : 0);
			if (!best || score > best.score) best = {atk, e, score};
		}
	}
	return best;
}

function castChoice (st, u) {
	const b = st.budget;
	const slotsLeft = lvl => Object.entries(u.slots || {}).some(([k, s]) => (k === "pact" ? s.level : Number(k)) >= lvl && s.used < s.max);
	const spells = (u.spells || []).filter(s => s.supported && (s.time === "action" ? b.action : s.time === "bonus" ? b.bonus : false) && (s.level === 0 || s.innate || slotsLeft(s.level))
		&& !(s.level > 0 && b.castLeveled === "bonus" && s.time === "action") && !(s.level > 0 && b.castLeveled === "action" && s.time === "bonus"));
	// heal a badly hurt or downed ally
	for (const s of spells.filter(x => x.heal)) {
		const ally = st.units.filter(a => !E.hostile(u, a) && E.alive(a) && hpFrac(a) < 0.4 && E.dist(u, a) <= Math.max(5, s.range) && (s.range <= 5 || E.sight(st, u, a).los)).sort((a, c) => a.hp - c.hp)[0];
		if (ally) return {t: "cast", key: s.key, targets: [ally.id]};
	}
	const dmg = spells.filter(x => !x.heal && (x.damage || x.darts || x.conditions.length) && (!x.fx || ["spiritualWeapon", "hex"].includes(x.fx)) && !(x.concentration && u.concentration)).sort((a, c) => c.level - a.level);
	for (const s of dmg) {
		if (s.conditions.length && !s.damage && u.concentration) continue;
		if (s.area) {
			const bp = bestPoint(st, u, s.area, s.range);
			if (bp && (bp.foes >= 2 || s.level === 0)) return {t: "cast", key: s.key, point: bp.p};
			continue;
		}
		const tg = inRangeTargets(st, u, Math.max(5, s.range)).sort((a, c) => a.hp - c.hp)[0];
		if (tg) return {t: "cast", key: s.key, targets: [tg.id]};
	}
	return null;
}

function moveToward (st, u, wantRange, ranged) {
	const b = st.budget;
	const enemies = E.enemiesOf(st, u);
	if (!enemies.length || b.move < 5) return null;
	const map = E.reach(st, u, b.move);
	let best = null;
	for (const n of map.values()) {
		if (!E.canStand(st, u, n.x, n.y)) continue;
		const pos = {...u, x: n.x, y: n.y};
		const dists = enemies.map(e => E.dist(pos, e));
		const nearest = Math.min(...dists);
		const target = enemies[dists.indexOf(nearest)];
		let score;
		if (ranged) {
			const los = E.sight(st, pos, target).los;
			score = (nearest <= wantRange && los ? 100 : 0) - Math.abs(nearest - Math.min(wantRange, 30)) * 0.5 - n.cost * 0.05 - (nearest <= 5 ? 50 : 0);
		} else {
			score = (nearest <= wantRange ? 100 : 0) - nearest - n.cost * 0.02 - (target.hp / 50);
		}
		if (!best || score > best.score) best = {x: n.x, y: n.y, score};
	}
	if (!best || (best.x === u.x && best.y === u.y)) return null;
	return {t: "move", x: best.x, y: best.y};
}

/** the next command for the creature whose turn it is */
function step (st) {
	const u = E.current(st);
	const b = st.budget;
	b.aiSteps = (b.aiSteps || 0) + 1;
	if (b.aiSteps > 14 || !E.conscious(u) || E.incapacitated(u)) return {t: "end", uid: u.id};
	const go = c => ({...c, uid: u.id});
	if (E.has(u, "prone") && b.move >= Math.ceil(b.speed / 2)) return go({t: "stand"});
	const enemies = E.enemiesOf(st, u);
	if (!enemies.length) return go({t: "end"});
	if (u.secondWind && !u.secondWind.used && b.bonus && hpFrac(u) < 0.5) return go({t: "secondWind"});
	// sustained bonus actions: Spiritual Weapon, Aura of Vitality
	if (b.bonus) for (const s of u.sustained || []) {
		if (s.kind === "attack") { const t = E.enemiesOf(st, u).filter(e => E.dist(u, e) <= s.range && E.sight(st, u, e).los).sort((p, q) => p.hp - q.hp)[0]; if (t) return go({t: "sustain", id: s.id, targets: [t.id]}); }
		if (s.kind === "heal") { const t = st.units.filter(a => !E.hostile(u, a) && E.alive(a) && a.hp < a.maxHp * 0.6 && E.dist(u, a) <= s.range).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp)[0]; if (t) return go({t: "sustain", id: s.id, targets: [t.id]}); }
	}

	const hasRanged = (u.attacks || []).some(a => a.ranged && a.range) && !(u.attacks || []).some(a => a.melee && a.id !== "unarmed" && E.avgDmg(a) > E.avgDmg(u.attacks.find(r => r.ranged && r.range)) + 1);
	const adjacent = enemies.some(e => E.dist(u, e) <= 5);

	// mid Attack action: keep attacking
	if (b.attacksLeft > 0) {
		const a = chooseAttackNow(st, u);
		if (a) return go({t: "attack", attack: a.atk.id, target: a.e.id});
		const mv = moveToward(st, u, hasRanged ? 60 : 5, hasRanged);
		if (mv) return go(mv);
		return go({t: "end"});
	}
	if (b.action) {
		// recharge abilities / breath weapons
		for (const s of (u.specials || []).filter(x => x.ready && (!x.perDay || (u.usesUsed[x.id] || 0) < x.perDay))) {
			if (s.area) { const bp = bestPoint(st, u, s.area, s.range); if (bp && (bp.foes >= 2 || hpFrac(u) < 0.6)) return go({t: "special", id: s.id, point: bp.p}); }
			else { const tg = inRangeTargets(st, u, s.range || 5)[0]; if (tg && s.damage.length) return go({t: "special", id: s.id, targets: [tg.id]}); }
		}
		const cast = castChoice(st, u);
		if (cast) {
			const sp = u.spells.find(s => s.key === cast.key);
			if (!(sp.level === 0 && (u.attacks || []).some(a => E.avgDmg(a) * ((u.multi?.count) || 1 + (u.extraAttacks || 0)) > dice.avg(String(sp.damage?.scale ? "1d10" : sp.damage?.dice || "1d6")) && adjacent))) return go(cast);
		}
		// ranged creatures with an enemy next to them step away first (Nimble Escape...)
		if (hasRanged && adjacent && b.bonus && u.nimbleEscape && !b.disengaged) return go({t: "disengage", bonus: true});
		if (hasRanged && adjacent && b.disengaged && b.move >= 10) { const mv = moveToward(st, u, 60, true); if (mv) return go(mv); }
		// melee creatures close in before falling back on thrown weapons
		if (!hasRanged && !enemies.some(e => (u.attacks || []).some(x => x.melee && E.dist(u, e) <= (x.reach || 5)))) {
			const mv = moveToward(st, u, 5, false);
			if (mv) { const m = E.reach(st, u, b.move); const pos = {...u, x: mv.x, y: mv.y}; if (m && enemies.some(e => E.dist(pos, e) <= 5)) return go(mv); }
		}
		const a = chooseAttackNow(st, u);
		if (a && !(hasRanged && a.atk.ranged && adjacent && b.move >= 10 && b.disengaged)) return go({t: "attack", attack: a.atk.id, target: a.e.id});
		const mv = moveToward(st, u, hasRanged ? 60 : 5, hasRanged);
		if (mv) return go(mv);
		// can't reach anyone: dash toward the nearest enemy
		if (!b.dashed) { b.dashed = true; return go({t: "dash"}); }
		return go({t: "end"});
	}
	if (b.move >= 5 && !adjacent && !hasRanged) { const mv = moveToward(st, u, 5, false); if (mv) return go(mv); }
	return go({t: "end"});
}

module.exports = {step};
