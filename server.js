/* D&D Tactics server: static client + WebSocket rooms. Run with `node server.js` (Node 18+). */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {attach} = require("./lib/ws");
const E = require("./lib/engine");
const AI = require("./lib/ai");
const SC = require("./lib/scenario");
const {load} = require("./lib/data");
const ASSETS = require("./lib/assets");

const PORT = Number(process.env.PORT || 3000);
const PUB = path.join(__dirname, "public");
const SAVES = path.join(__dirname, "saves");
const MAX_UNDO = 2; // the DM can go back to the start of the current turn or of the 2 previous ones

const rooms = new Map();
const code = () => crypto.randomBytes(3).toString("hex").toUpperCase();
const key = () => crypto.randomBytes(12).toString("hex");

/* ---------------- rooms ---------------- */

function snapshotKey (st) { return `${st.round}:${st.turn}`; }
function record (room) {
	const st = room.st;
	if (st.phase !== "combat") return;
	const k = snapshotKey(st);
	if (room.history.length && room.history[room.history.length - 1].k === k) return;
	room.history.push({k, round: st.round, name: E.current(st)?.name, state: JSON.stringify(st)});
	while (room.history.length > MAX_UNDO + 1) room.history.shift();
}

function save (room) {
	try { fs.mkdirSync(SAVES, {recursive: true}); fs.writeFileSync(path.join(SAVES, `${room.code}.json`), JSON.stringify({...room, clients: undefined, timer: undefined})); } catch (e) { /* best effort */ }
}
function restore (c) {
	const f = path.join(SAVES, `${c}.json`);
	if (!fs.existsSync(f)) return null;
	const r = JSON.parse(fs.readFileSync(f, "utf8"));
	r.clients = new Set(); r.timer = null;
	rooms.set(c, r);
	return r;
}

async function createRoom (scenarioId) {
	const st = await SC.build(scenarioId);
	const room = {code: code(), dmKey: key(), scenarioId, st, history: [], clients: new Set(), players: {}, paused: false, timer: null};
	rooms.set(room.code, room);
	save(room);
	return room;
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
		const full = dm || u.side === "party";
		out.facing = u.facing || 0; out.tokenCustom = !!u.tokenDefault;
		out.tokenScale = u.tokenScale || 1; out.sizeCat = u.sizeCat || null;
		if (dm && u.statblock) out.statblock = u.statblock;
		if (full) Object.assign(out, {hp: u.hp, maxHp: u.maxHp, temp: u.temp, saves: u.saves, mods: u.mods, slots: u.slots, policy: u.policy, favored: u.favored || null, sorcery: u.sorcery || null, ac: E.acOf(u), attacks: u.attacks.map(a => ({id: a.id, name: a.name, toHit: a.toHit, damage: a.damage})), spells: (u.spells || []).map(s => ({key: s.key, name: s.name, level: s.level})), specials: (u.specials || []).map(s => ({id: s.id, name: s.name, ready: s.ready}))});
		else out.status = u.hp <= 0 ? "down" : u.hp <= u.maxHp / 2 ? "bloodied" : "healthy";
		void mine;
		return out;
	});
	const cur = E.current(st);
	const canControl = cur && (dm || cur.owner === who.id);
	return {
		t: "state", you: who, room: room.code, scenario: {id: room.scenarioId, name: st.name, description: st.description, theme: st.theme},
		map: st.map, light: st.light || "bright", zones: (st.zones || []).map(z => ({kind: z.kind, owner: z.owner, area: z.area || null, point: z.point || null, name: z.name})), units, order: st.order, round: st.round, turn: st.turn, phase: st.phase, winner: st.winner || null,
		budget: st.budget && cur ? {...st.budget, reactionUsed: cur.reactionUsed} : null, current: cur?.id || null,
		log: st.log.slice(-120), players: room.players, paused: room.paused,
		undo: dm ? room.history.map((h, i) => ({i, round: h.round, name: h.name})).reverse() : null,
		options: canControl && st.phase === "combat" && !(cur.auto && !room.paused && !dm) ? E.options(st) : (canControl && dm ? E.options(st) : null),
	};
}

function broadcast (room) {
	for (const c of room.clients) c.ws.send(view(room, c.who));
	save(room);
}

/* automatic creatures act one step at a time, so everybody sees what happens */
function schedule (room, delay = 650) {
	clearTimeout(room.timer);
	room.timer = setTimeout(() => runAi(room), delay);
}
function runAi (room) {
	const st = room.st;
	if (room.paused || st.phase !== "combat") return;
	const u = E.current(st);
	if (!u) return;
	// downed PCs only roll their death save, then pass
	if (u.kind === "pc" && u.hp <= 0) { E.command(st, {t: "end", uid: u.id}, {role: "dm"}); record(room); broadcast(room); schedule(room, 900); return; }
	if (!u.auto) return;
	const cmd = AI.step(st);
	try { E.command(st, cmd, {role: "dm"}); }
	catch (e) { E.log(st, `(${u.name} hesitates: ${e.message})`); try { E.command(st, {t: "end", uid: u.id}, {role: "dm"}); } catch (e2) { /* ignore */ } }
	record(room);
	broadcast(room);
	schedule(room, cmd.t === "end" ? 900 : 650);
}

/* ---------------- messages ---------------- */

async function onMessage (ws, client, raw) {
	let msg;
	try { msg = JSON.parse(raw); } catch (e) { return; }
	try {
		if (msg.t === "hello") {
			let room = rooms.get(String(msg.room || "").toUpperCase()) || restore(String(msg.room || "").toUpperCase());
			if (!room) throw new Error("Room not found");
			const role = msg.role === "dm" && msg.dmKey === room.dmKey ? "dm" : "player";
			if (msg.role === "dm" && role !== "dm") throw new Error("Wrong DM key");
			const id = msg.playerId || key();
			client.room = room; client.who = {id, role, name: String(msg.name || (role === "dm" ? "DM" : "Player")).slice(0, 30)};
			if (role === "player") room.players[id] = {name: client.who.name};
			room.clients.add(client);
			ws.send({t: "welcome", playerId: id, role});
			broadcast(room);
			schedule(room);
			return;
		}
		const room = client.room;
		if (!room) throw new Error("Join a room first");
		const st = room.st; const who = client.who; const dm = who.role === "dm";
		switch (msg.t) {
			case "cmd": E.command(st, msg.cmd, who); break;
			case "import": {
				const u = SC.addPc(st, msg.char, {owner: dm ? (msg.owner || null) : who.id, auto: false});
				E.log(st, `${u.name} joins the party${dm ? "" : ` (played by ${who.name})`}.`);
				break;
			}
			case "claim": {
				const u = E.unit(st, msg.uid);
				if (!u || u.side !== "party") throw new Error("Can't claim that");
				if (u.owner && u.owner !== who.id && !dm) throw new Error("Already taken");
				u.owner = dm ? (msg.owner || null) : who.id; u.auto = dm ? u.auto : false;
				E.log(st, `${u.name} is now played by ${room.players[u.owner]?.name || "the DM"}.`);
				break;
			}
			case "release": { const u = E.unit(st, msg.uid); if (u && (u.owner === who.id || dm)) { u.owner = null; } break; }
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
				break;
			}
			case "face": { const u = E.unit(st, msg.uid); if (!u || !(dm || u.owner === who.id)) throw new Error("Not your creature"); u.facing = ((Math.round(Number(msg.deg) || 0) % 360) + 360) % 360; break; }
			case "pause": if (!dm) throw new Error("DM only"); room.paused = !!msg.value; break;
			case "spawn": { if (!dm) throw new Error("DM only"); await SC.spawn(st, msg.name, msg.source, {side: msg.side || "enemy", x: msg.x, y: msg.y}); break; }
			case "reset": {
				if (!dm) throw new Error("DM only");
				const keepPcs = st.units.filter(u => u.side === "party" && !u.pregen);
				room.st = await SC.build(msg.scenario || room.scenarioId, {pregens: msg.pregens !== false});
				room.scenarioId = msg.scenario || room.scenarioId;
				for (const u of keepPcs) { const [x, y] = (room.st.partySpawns || [[1, 1]])[room.st.units.filter(v => v.side === "party").length % (room.st.partySpawns?.length || 1)]; room.st.units.push({...u, x, y, hp: u.maxHp, conditions: [], dead: false, death: {s: 0, f: 0}, initiative: null}); }
				room.history = []; room.paused = false;
				break;
			}
			default: throw new Error("Unknown message");
		}
		record(room);
		broadcast(room);
		schedule(room);
	} catch (e) {
		ws.send({t: "error", msg: e.message});
	}
}

/* ---------------- http ---------------- */

const MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"};
const server = http.createServer(async (req, res) => {
	const url = new URL(req.url, "http://x");
	try {
		if (url.pathname.startsWith("/assets/")) {
			const f = ASSETS.file(url.pathname.slice(8));
			if (!f) { res.writeHead(404); res.end(); return; }
			res.writeHead(200, {"content-type": MIME[path.extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "max-age=86400"});
			fs.createReadStream(f).pipe(res); return;
		}
		if (url.pathname === "/api/assets/map") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(ASSETS.mapSet())); return; }
		if (url.pathname === "/api/assets/search") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(ASSETS.search(url.searchParams.get("q") || ""))); return; }
		if (url.pathname === "/api/monsters") {
			const q = (url.searchParams.get("q") || "").toLowerCase().trim();
			const {searchMonsters} = require("./lib/data");
			const list = await searchMonsters(q);
			res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(list)); return;
		}
		// a token picture uploaded by the DM for one creature of one game (kept with the game's save, never in the art pack)
		if (url.pathname === "/api/upload" && req.method === "POST") {
			const code = String(url.searchParams.get("room") || "").toUpperCase();
			const room = rooms.get(code) || restore(code);
			if (!room || url.searchParams.get("key") !== room.dmKey) { res.writeHead(403); res.end("DM only"); return; }
			const u = E.unit(room.st, url.searchParams.get("uid"));
			if (!u) { res.writeHead(404); res.end("No such creature"); return; }
			const chunks = []; let n = 0;
			for await (const ch of req) { n += ch.length; if (n > 6 * 1024 * 1024) { res.writeHead(413); res.end("Image too large (max 6 MB)"); return; } chunks.push(ch); }
			const buf = Buffer.concat(chunks);
			const ext = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? ".png" : buf.slice(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? ".jpg" : buf.slice(8, 12).toString() === "WEBP" ? ".webp" : null;
			if (!ext) { res.writeHead(400); res.end("PNG, JPEG or WebP only"); return; }
			const dir = path.join(SAVES, "uploads", room.code); fs.mkdirSync(dir, {recursive: true});
			const name = `${u.id}-${Date.now().toString(36)}${ext}`;
			fs.writeFileSync(path.join(dir, name), buf);
			E.command(room.st, {t: "dm", op: "token", uid: u.id, value: `/uploads/${room.code}/${name}`, custom: true}, {role: "dm"});
			record(room); broadcast(room); save(room);
			res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify({ok: true})); return;
		}
		if (url.pathname.startsWith("/uploads/")) {
			const f = path.normalize(path.join(SAVES, url.pathname));
			if (!f.startsWith(path.join(SAVES, "uploads")) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
			res.writeHead(200, {"content-type": MIME[path.extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "max-age=86400"});
			fs.createReadStream(f).pipe(res); return;
		}
		if (url.pathname === "/api/scenarios") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(SC.list())); return; }
		if (url.pathname === "/api/rooms" && req.method === "POST") {
			let body = ""; for await (const ch of req) body += ch;
			const {scenario} = JSON.parse(body || "{}");
			const room = await createRoom(scenario || "ambush");
			res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify({code: room.code, dmKey: room.dmKey})); return;
		}
		let p = path.normalize(path.join(PUB, url.pathname === "/" ? "index.html" : url.pathname));
		if (!p.startsWith(PUB) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(PUB, "index.html");
		res.writeHead(200, {"content-type": MIME[path.extname(p)] || "application/octet-stream", "cache-control": "no-cache"});
		fs.createReadStream(p).pipe(res);
	} catch (e) {
		res.writeHead(500, {"content-type": "text/plain"}); res.end(String(e.message));
	}
});

attach(server, ws => {
	const client = {ws, room: null, who: null};
	ws.on("message", m => onMessage(ws, client, m));
	ws.on("close", () => { client.room?.clients.delete(client); });
});

console.log(`Art assets: ${ASSETS.scan()} images in ${ASSETS.DIR}`);
load().then(() => {
	server.listen(PORT, () => {
		console.log(`D&D Tactics running on http://localhost:${PORT}`);
		console.log("Players on your network can join with http://<your-ip>:" + PORT);
	});
}).catch(e => { console.error("Could not load the 5etools data:", e.message); process.exit(1); });
