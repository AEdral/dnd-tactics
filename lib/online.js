/* Playing online: the DM's app builds the fights here (it has the 5etools data, the library and the art pack) and the
 * online session server (worker/, on Cloudflare) runs them. This module prepares a game state for a session and does
 * on a state what only the DM's app can do (add creatures and heroes, next fight, reset); the browser of the DM carries
 * the states between the two. The settings say where the session server and the players' page are. */
"use strict";
const fs = require("fs");
const path = require("path");
const LIB = require("./library");
const SC = require("./scenario");
const DGN = require("./dungeon");
const ASSETS = require("./assets");

const FILE = path.join(LIB.DIR, "settings.json");
const DEFAULTS = {
	server: process.env.SESSION_SERVER || "",                                   // e.g. https://dnd-tactics-sessions.<you>.workers.dev
	createKey: process.env.SESSION_CREATE_KEY || "",                            // only if the server has a CREATE_KEY
	playPage: process.env.PLAY_PAGE || "https://aedral.github.io/dnd-tactics/play/", // the players' page (GitHub Pages)
};
function settings () {
	let o = {};
	try { o = JSON.parse(fs.readFileSync(FILE, "utf8")).online || {}; } catch (e) { o = {}; }
	return {...DEFAULTS, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v))};
}
function saveSettings (s) {
	let all = {};
	try { all = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { all = {}; }
	const clean = u => String(u || "").trim().replace(/\/+$/, "");
	all.online = {server: clean(s.server), createKey: String(s.createKey || "").trim(), playPage: String(s.playPage || "").trim()};
	fs.mkdirSync(LIB.DIR, {recursive: true}); fs.writeFileSync(FILE, JSON.stringify(all, null, 1));
	return settings();
}

/** the players see the bestiary text of the monsters: online it travels with the game (no 5etools on the server) */
async function describe (st) {
	const {fluff} = require("./data");
	for (const u of st.units) {
		if (u.desc || !u.statName) continue;
		const paras = await fluff(u.statName, u.statblock?.source || "MM").catch(() => []);
		if (paras.length) { u.desc = paras.slice(0, 8).map(p => `${p.name ? `${p.name}. ` : ""}${p.text}`).join("\n\n"); u.descSrc = "bestiary"; }
	}
	return st;
}
/** the art pack's map textures travel with the game too (as their URLs, uploaded by the DM's browser) */
function dress (st) { st.mapArt = ASSETS.mapSet(); return st; }
const partyStart = st => JSON.stringify(st.units.filter(u => u.side === "party"));

function dungeonOf (id, mine) {
	const d = LIB.get("dungeons", id);
	if (!d || !mine(d)) throw new Error("No such campaign");
	DGN.normalize(d);
	return d;
}

/** a fight of a campaign, ready to be played online */
async function build (dungeonId, fight, mine) {
	const d = dungeonOf(dungeonId, mine);
	if (!d.fights?.length) throw new Error("This campaign has no fights");
	const i = DGN.fightIndex(d, fight);
	const party = (d.party || []).map(id => LIB.get("characters", id)).filter(Boolean);
	const st = await SC.buildFight(d, i, {party});
	st.onlineStart = partyStart(st);
	await describe(dress(st));
	return {state: st, title: `${d.name} · ${st.dungeon?.fight || ""}`};
}

/** what only the DM's app can do, on the state of an online game */
async function op (o, mine) {
	const st = o.state;
	if (!st?.units) throw new Error("No game state");
	switch (o.op) {
		case "spawn": await SC.spawn(st, o.name, o.source, {side: o.side || "enemy", x: o.x, y: o.y}); await describe(st); return {state: st};
		case "import": {
			let c = o.char;
			if (o.charId) { c = LIB.get("characters", o.charId); if (!c) throw new Error("Character not found"); c = {...c, libraryId: c.id}; }
			if (!c?.classes) throw new Error("Not a character of the 5etools Characters builder");
			const u = SC.addPc(st, c, {owner: o.owner || null, auto: false});
			require("./engine").log(st, `${u.name} joins the party.`);
			return {state: st};
		}
		case "nextFight": {
			const d = dungeonOf(st.dungeon?.id || o.dungeon, mine);
			const i = o.fight != null ? DGN.fightIndex(d, o.fight) : (st.dungeon?.index ?? -1) + 1;
			if (i >= d.fights.length) throw new Error("That was the last fight");
			const next = await SC.buildFight(d, i, {from: st});
			next.onlineStart = partyStart(next);
			await describe(dress(next));
			return {state: next, title: `${d.name} · ${next.dungeon?.fight || ""}`};
		}
		case "reset": {
			const d = dungeonOf(st.dungeon?.id || o.dungeon, mine);
			const fresh = await SC.buildFight(d, Math.max(0, d.fights.findIndex(f => f.id === st.dungeon?.fightId)), {party: []});
			SC.carryParty({units: JSON.parse(st.onlineStart || "[]")}, fresh);
			fresh.onlineStart = st.onlineStart;
			await describe(dress(fresh));
			return {state: fresh};
		}
		default: throw new Error("Unknown operation");
	}
}

/** the party's hit points and resources go back into the campaign, and a won fight is ticked */
function sync (dungeonId, st, mine) {
	const d = dungeonOf(dungeonId, mine);
	DGN.save(d.id, st.units || []);
	if (st.phase === "ended" && st.winner === "party" && st.dungeon?.fightId) DGN.markWon(d.id, st.dungeon.fightId);
	return {ok: true};
}
/** the online session of a campaign, as the DM's app remembers it (the keys stay on the DM's computer) */
function attach (dungeonId, session, mine) {
	const d = dungeonOf(dungeonId, mine);
	d.online = session ? {server: String(session.server), id: String(session.id), dmKey: String(session.dmKey), invite: String(session.invite), started: session.started || Date.now(), title: session.title || ""} : undefined;
	LIB.put("dungeons", d.id, d);
	return {ok: true};
}

module.exports = {settings, saveSettings, build, op, sync, attach};
