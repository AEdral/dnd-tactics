/* A game in progress ("room"): what each role sees, undo, the turns of automatic creatures and the commands that
 * need nothing but the game state. Shared by the Node server (lib/../server.js) and the online session server
 * (worker/, Cloudflare Durable Object): no files, no 5etools data here. */
"use strict";
const E = require("./engine");
const AI = require("./ai");
const R = require("./rest");

const MAX_UNDO = 12; // turn starts kept: the DM can go back turn after turn

/* Undo keeps a snapshot of the game at the start of every turn (without the log: the log is append-only,
 * so the snapshot only remembers how long it was). */
function snapshotKey (st) { return `${st.round}:${st.turn}`; }
function record (room) {
	const st = room.st;
	if (st.phase !== "combat") return;
	room.history = room.history || [];
	const k = snapshotKey(st);
	if (room.history.length && room.history[room.history.length - 1].k === k) return;
	const {log, ...rest} = st;
	room.history.push({k, round: st.round, name: E.current(st)?.name, seq: st.seq, state: JSON.stringify(rest)});
	while (room.history.length > MAX_UNDO) room.history.shift();
}
/** has anything happened in the current turn since it started? */
const turnTouched = room => { const h = room.history?.[room.history.length - 1]; return !!h && (h.k !== snapshotKey(room.st) || room.st.seq !== h.seq); };
/** where Undo goes: the start of this turn if something happened in it, otherwise the start of the previous turn */
function undoTarget (room) {
	const H = room.history || [];
	if (!H.length) return null;
	const idx = turnTouched(room) ? H.length - 1 : H.length - 2;
	return idx >= 0 ? {idx, name: H[idx].name, round: H[idx].round, current: idx === H.length - 1 && H[idx].k === snapshotKey(room.st)} : null;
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
		if (full) Object.assign(out, {hp: u.hp, maxHp: u.maxHp, temp: u.temp, saves: u.saves, mods: u.mods, slots: u.slots, policy: u.policy, favored: u.favored || null, sorcery: u.sorcery || null, res: u.res || null, form: u.form?.beast || null, cf: u.cf ? Object.fromEntries(Object.entries(u.cf).filter(([k]) => k !== "forms")) : null, ac: E.acOf(u), attacks: u.attacks.map(a => ({id: a.id, name: a.name, toHit: a.toHit, damage: a.damage})), spells: (u.spells || []).map(s => ({key: s.key, name: s.name, level: s.level})), specials: (u.specials || []).map(s => ({id: s.id, name: s.name, ready: s.ready}))});
		else out.status = u.hp <= 0 ? "down" : u.hp <= u.maxHp / 2 ? "bloodied" : "healthy";
		return out;
	});
	const cur = E.current(st);
	const canControl = cur && (dm || cur.owner === who.id);
	return {
		t: "state", you: who, room: room.code, scenario: {id: room.scenarioId, name: st.name, description: st.description, theme: st.theme},
		dungeon: st.dungeon || null, rest: st.rest || null, mapArt: st.mapArt || null,
		map: st.map, light: st.light || "bright", zones: (st.zones || []).map(z => ({kind: z.kind, owner: z.owner, area: z.area || null, point: z.point || null, name: z.name, type: z.type || null})), units, order: st.order, round: st.round, turn: st.turn, phase: st.phase, winner: st.winner || null,
		budget: st.budget && cur ? {...st.budget, reactionUsed: cur.reactionUsed} : null, current: cur?.id || null,
		log: st.log.slice(-120), players: room.players, paused: room.paused, confirm: !!room.confirm,
		awaiting: room.awaiting && room.awaiting.uid === cur?.id && room.awaiting.round === st.round && room.awaiting.turn === st.turn ? room.awaiting.uid : null,
		undo: dm ? undoTarget(room) : null,
		// the heroes the players brought, waiting for the DM (a player sees only their own, by name)
		offers: dm ? (room.offers || []) : (room.offers || []).filter(o => o.by === who.id).map(o => ({id: o.id, name: o.char.name})),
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

const MAX_OFFER = 300 * 1024; const MAX_OFFERS = 12;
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
			if (!dm) throw new Error("Only the DM can undo");
			const tg = undoTarget(room);
			if (!tg) throw new Error("Nothing to undo");
			const h = room.history[tg.idx];
			const restored = JSON.parse(h.state);
			restored.log = st.log.filter(l => l.i < h.seq);
			room.history = room.history.slice(0, tg.idx + 1);
			for (const k of Object.keys(st)) delete st[k];
			Object.assign(st, restored);
			room.paused = true; room.awaiting = null;
			E.log(st, `↶ The DM goes back to the start of ${h.name || "the"}'s turn (round ${st.round}). Automatic creatures are paused.`, {kind: "header"});
			h.seq = st.seq; // the rewind line itself doesn't count as something done in this turn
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
		/* a player brings their own character (a .json of the 5etools Characters builder): it waits for the DM, who
		 * places it on the map (or declines it); placing is the DM's "import" (it needs the DM's app) then "offerDone" */
		case "offer": {
			const c = msg.char;
			if (!c || typeof c !== "object" || !Array.isArray(c.classes) || !String(c.name || "").trim()) throw new Error("This is not a character of the 5etools Characters builder");
			let char = c;
			if (JSON.stringify(char).length > MAX_OFFER) { char = {...c}; delete char.portrait; delete char.token; }
			if (JSON.stringify(char).length > MAX_OFFER) throw new Error("This character file is too large");
			room.offers = (room.offers || []).filter(o => !(o.by === (dm ? null : who.id) && o.char.name === char.name));
			if (room.offers.length >= MAX_OFFERS) throw new Error("Too many heroes are already waiting for the DM");
			room.offers.push({id: Math.random().toString(36).slice(2, 10), by: dm ? null : who.id, byName: who.name, at: Date.now(), char});
			E.log(st, `${who.name} brought ${char.name}: the DM places them on the map.`);
			return true;
		}
		case "offerDone": {
			if (!dm) throw new Error("DM only");
			const o = (room.offers || []).find(x => x.id === msg.id);
			room.offers = (room.offers || []).filter(x => x.id !== msg.id);
			if (o && msg.declined) E.log(st, `The DM does not bring ${o.char.name} into this fight.`);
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
