/* A game in progress ("room"): what each role sees, undo, the turns of automatic creatures and the commands that
 * need nothing but the game state. Shared by the Node server (lib/../server.js) and the online session server
 * (worker/, Cloudflare Durable Object): no files, no 5etools data here. */
"use strict";
const E = require("./engine");
const AI = require("./ai");
const R = require("./rest");

const MAX_UNDO = 2; // the DM can go back to the start of the current turn or of the 2 previous ones

function snapshotKey (st) { return `${st.round}:${st.turn}`; }
function record (room) {
	const st = room.st;
	if (st.phase !== "combat") return;
	const k = snapshotKey(st);
	if (room.history.length && room.history[room.history.length - 1].k === k) return;
	room.history.push({k, round: st.round, name: E.current(st)?.name, state: JSON.stringify(st)});
	while (room.history.length > MAX_UNDO + 1) room.history.shift();
}

/* what each role may see */
function view (room, who) {
	const st = room.st;
	const dm = who.role === "dm";
	const units = st.units.filter(u => dm || !u.hidden).map(u => {
		const mine = u.owner === who.id;
		const out = {
			id: u.id, name: u.name, side: u.side, kind: u.kind, x: u.x, y: u.y, size: u.size, ac: u.ac, speed: u.speed, auto: u.auto, owner: u.owner,
			ownerName: room.players[u.owner]?.name || null, conditions: [...new Set(u.conditions.filter(c => !["hypnotized", "dominated", "suggested"].includes(c.name) || dm || u.side === "party").map(c => c.name))], dead: u.dead, hidden: u.hidden,
			initiative: u.initiative != null ? Math.floor(u.initiative) : null, concentration: u.concentration?.name || null, reactionUsed: u.reactionUsed,
			death: u.death, stable: u.stable, portrait: u.portrait || null, token: u.token || null, vision: u.vision || 60, classes: u.classes || null, cr: u.cr ?? null, pregen: !!u.pregen,
		};
		// the DM sees everything; a player sees the numbers of their own hero only (of the others: status and description)
		const full = dm || (mine && u.side === "party");
		out.desc = u.desc || null; if (u.descSrc) out.descSrc = u.descSrc;
		if (u.statName && !(u.descByDm && !dm)) out.ref = {name: u.statName, source: u.statblock?.source || null};
		if (dm) { out.dmNote = u.dmNote || null; out.descByDm = !!u.descByDm; }
		out.facing = u.facing || 0; out.tokenCustom = !!u.tokenDefault; if (u.libraryId) out.libraryId = u.libraryId;
		out.tokenScale = u.tokenScale || 1; out.sizeCat = u.sizeCat || null;
		if (dm && u.statblock) out.statblock = u.statblock;
		if (full && u.hitDice) out.hitDice = u.hitDice;
		if (full) Object.assign(out, {hp: u.hp, maxHp: u.maxHp, temp: u.temp, saves: u.saves, mods: u.mods, slots: u.slots, policy: u.policy, favored: u.favored || null, sorcery: u.sorcery || null, ac: E.acOf(u), attacks: u.attacks.map(a => ({id: a.id, name: a.name, toHit: a.toHit, damage: a.damage})), spells: (u.spells || []).map(s => ({key: s.key, name: s.name, level: s.level})), specials: (u.specials || []).map(s => ({id: s.id, name: s.name, ready: s.ready}))});
		else out.status = u.hp <= 0 ? "down" : u.hp <= u.maxHp / 2 ? "bloodied" : "healthy";
		return out;
	});
	const cur = E.current(st);
	const canControl = cur && (dm || cur.owner === who.id);
	return {
		t: "state", you: who, room: room.code, scenario: {id: room.scenarioId, name: st.name, description: st.description, theme: st.theme},
		dungeon: st.dungeon || null, rest: st.rest || null, mapArt: st.mapArt || null,
		map: st.map, light: st.light || "bright", zones: (st.zones || []).map(z => ({kind: z.kind, owner: z.owner, area: z.area || null, point: z.point || null, name: z.name})), units, order: st.order, round: st.round, turn: st.turn, phase: st.phase, winner: st.winner || null,
		budget: st.budget && cur ? {...st.budget, reactionUsed: cur.reactionUsed} : null, current: cur?.id || null,
		log: st.log.slice(-120), players: room.players, paused: room.paused, confirm: !!room.confirm,
		awaiting: room.awaiting && room.awaiting.uid === cur?.id && room.awaiting.round === st.round && room.awaiting.turn === st.turn ? room.awaiting.uid : null,
		undo: dm ? room.history.map((h, i) => ({i, round: h.round, name: h.name})).reverse() : null,
		options: canControl && st.phase === "combat" && !(cur.auto && !room.paused && !dm) ? E.options(st) : (canControl && dm ? E.options(st) : null),
	};
}


/** one step of the automatic creatures: returns the delay before the next step, null when nothing is to do,
 *  or -1 when something changed but the next step waits (a creature waiting for the DM's End turn) */
function aiStep (room) {
	const st = room.st;
	if (room.paused || st.phase !== "combat") return null;
	const u = E.current(st);
	if (!u) return null;
	// downed PCs only roll their death save, then pass
	if (u.kind === "pc" && u.hp <= 0) { E.command(st, {t: "end", uid: u.id}, {role: "dm"}); record(room); return 900; }
	if (!u.auto) return null;
	// "confirm turns": an automatic creature acts by itself, then waits for the DM's End turn (to read and narrate)
	const w = room.awaiting;
	const waitingHere = w && w.uid === u.id && w.round === st.round && w.turn === st.turn;
	if (waitingHere && room.confirm) return null;
	room.awaiting = null;
	const end = () => { E.command(st, {t: "end", uid: u.id}, {role: "dm"}); };
	const hold = () => { room.awaiting = {uid: u.id, round: st.round, turn: st.turn}; E.log(st, `${u.name} has finished: the DM ends the turn.`, {kind: "turn"}); };
	if (waitingHere) { end(); record(room); return 900; }
	const cmd = AI.step(st);
	if (cmd.t === "end" && room.confirm) { hold(); return -1; }
	try { E.command(st, cmd, {role: "dm"}); }
	catch (e) { E.log(st, `(${u.name} hesitates: ${e.message})`); if (room.confirm) { hold(); return -1; } try { end(); } catch (e2) { /* ignore */ } }
	record(room);
	return cmd.t === "end" ? 900 : 650;
}

/** the messages that only change the game state; true if handled (throws on a refused one), false if not one of them */
function handle (room, who, msg) {
	const st = room.st; const dm = who.role === "dm";
	switch (msg.t) {
		case "cmd": E.command(st, msg.cmd, who); if (msg.cmd?.t === "end") room.awaiting = null; return true;
		case "claim": {
			const u = E.unit(st, msg.uid);
			if (!u || u.side !== "party") throw new Error("Can't claim that");
			if (u.owner && u.owner !== who.id && !dm) throw new Error("Already taken");
			u.owner = dm ? (msg.owner || null) : who.id; u.auto = dm ? u.auto : false;
			E.log(st, `${u.name} is now played by ${room.players[u.owner]?.name || "the DM"}.`);
			return true;
		}
		case "release": { const u = E.unit(st, msg.uid); if (u && (u.owner === who.id || dm)) { u.owner = null; } return true; }
		case "undo": {
			if (!dm) throw new Error("DM only");
			const n = Math.max(0, Math.min(MAX_UNDO, Number(msg.n || 0)));
			const idx = room.history.length - 1 - n;
			if (idx < 0) throw new Error("Nothing to undo");
			const restored = JSON.parse(room.history[idx].state);
			room.history = room.history.slice(0, idx + 1);
			for (const k of Object.keys(st)) delete st[k];
			Object.assign(st, restored);
			room.paused = true;
			E.log(st, `↶ The DM rewinds to the start of ${room.history[idx]?.name || "the turn"}'s turn (round ${st.round}). Automatic creatures are paused.`, {kind: "header"});
			return true;
		}
		case "face": { const u = E.unit(st, msg.uid); if (!u || !(dm || u.owner === who.id)) throw new Error("Not your creature"); u.facing = ((Math.round(Number(msg.deg) || 0) % 360) + 360) % 360; return true; }
		case "pause": if (!dm) throw new Error("DM only"); room.paused = !!msg.value; return true;
		// automatic creatures wait for the DM's End turn after acting (or not)
		case "confirm": if (!dm) throw new Error("DM only"); room.confirm = !!msg.value; E.log(st, room.confirm ? "The DM will confirm the end of every automatic turn." : "Automatic creatures end their turns by themselves again."); return true;
		case "rest": {
			if (!dm) throw new Error("DM only");
			if (st.phase === "combat") throw new Error("No rest during a fight");
			if (msg.kind === "long") R.longRest(st); else if (msg.kind === "short") R.shortRest(st); else { st.rest = null; E.log(st, "The rest is over."); }
			return true;
		}
		case "hitDie": {
			const u = E.unit(st, msg.uid);
			if (!u || u.side !== "party" || !(dm || u.owner === who.id)) throw new Error("Not your character");
			R.spendHitDie(st, u, msg.faces);
			return true;
		}
		default: return false;
	}
}

module.exports = {MAX_UNDO, record, view, aiStep, handle};
