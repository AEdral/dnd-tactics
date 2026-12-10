/* Behold server: static client + WebSocket rooms. Run with `node server.js` (Node 18+). */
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
const LIB = require("./lib/library");
const AUTH = require("./lib/auth");
const SESSION = require("./lib/session");
const ONLINE = require("./lib/online");

const PORT = Number(process.env.PORT || 3000);
const VERSION = require("./package.json").version;
const PUB = path.join(__dirname, "public");
const SAVES = path.resolve(process.env.SAVES_DIR || path.join(__dirname, "saves"));

const rooms = new Map();
const code = () => crypto.randomBytes(3).toString("hex").toUpperCase();
const key = () => crypto.randomBytes(12).toString("hex");

/* ---------------- rooms ---------------- */

const {record, view} = SESSION;

function save (room) {
	try { fs.mkdirSync(SAVES, {recursive: true}); fs.writeFileSync(path.join(SAVES, `${room.code}.json`), JSON.stringify({...room, clients: undefined, timer: undefined, dgTimer: undefined})); } catch (e) { /* best effort */ }
}
function restore (c) {
	const f = path.join(SAVES, `${c}.json`);
	if (!fs.existsSync(f)) return null;
	const r = JSON.parse(fs.readFileSync(f, "utf8"));
	r.clients = new Set(); r.timer = null;
	rooms.set(c, r);
	return r;
}

async function createRoom (scenarioId, dungeonId = null, fight = 0) {
	let st; let dungeon = null;
	if (dungeonId) {
		const d = LIB.get("dungeons", dungeonId);
		if (!d || !d.fights?.length) throw new Error("This dungeon has no fights");
		require("./lib/dungeon").normalize(d);
		const party = (d.party || []).map(id => LIB.get("characters", id)).filter(Boolean);
		fight = require("./lib/dungeon").fightIndex(d, fight);
		st = await SC.buildFight(d, fight, {party});
		dungeon = {id: d.id, index: fight, start: JSON.stringify(st.units.filter(u => u.side === "party"))};
	} else st = await SC.build(scenarioId);
	const room = {code: code(), dmKey: key(), scenarioId: dungeonId ? null : scenarioId, dungeon, st, history: [], clients: new Set(), players: {}, paused: false, timer: null};
	rooms.set(room.code, room);
	save(room);
	if (dungeonId) {
		// the campaign's players follow the DM to the new fight: the campaign link points to it, the old game sends them over
		const d = LIB.get("dungeons", dungeonId);
		const old = d.activeRoom && (rooms.get(d.activeRoom) || restore(d.activeRoom));
		if (old && old.code !== room.code) { old.movedTo = room.code; for (const c of old.clients) c.ws.send(JSON.stringify({t: "moved", room: room.code})); save(old); }
		d.activeRoom = room.code; d.activeAt = Date.now(); LIB.put("dungeons", d.id, d);
	}
	return room;
}

const inviteKey = () => crypto.randomBytes(6).toString("base64url");
/** sends away the players of a campaign's games (after a new invite link): their heroes go back to the DM */
function kickPlayers (dungeonId) {
	let n = 0;
	for (const room of rooms.values()) {
		if (room.dungeon?.id !== dungeonId) continue;
		const gone = new Set(Object.keys(room.players));
		for (const c of [...room.clients]) {
			if (c.who?.role !== "player") continue;
			try { c.ws.send(JSON.stringify({t: "kicked", campaign: dungeonId, why: "invite"})); c.ws.close(); } catch (e) { /* gone */ }
			room.clients.delete(c); n++;
		}
		for (const u of room.st.units) if (u.owner && gone.has(u.owner)) u.owner = null;
		room.players = {};
		E.log(room.st, "The DM made a new invite link: the players have to join again with it.");
		broadcast(room);
	}
	return n;
}

/** this computer's addresses on the network (Android/Termux may refuse to list them: then none) */
function lanAddresses () {
	try { return Object.values(require("os").networkInterfaces()).flat().filter(n => n && n.family === "IPv4" && !n.internal).map(n => `http://${n.address}:${PORT}`); }
	catch (e) { return (process.env.LAN_IP || "").split(",").filter(Boolean).map(ip => `http://${ip.trim()}:${PORT}`); }
}

function broadcast (room) {
	for (const c of room.clients) c.ws.send(view(room, c.who));
	save(room);
	if (room.dungeon) saveDungeonSoon(room);
}
/** the party's hit points and spent resources go back into the dungeon (shown on the dungeon board), at most once a second */
function saveDungeonSoon (room) {
	if (room.dgTimer) return;
	room.dgTimer = setTimeout(() => {
		room.dgTimer = null;
		try {
			const DGN = require("./lib/dungeon");
			DGN.save(room.dungeon.id, room.st.units);
			if (room.st.phase === "ended" && room.st.winner === "party") DGN.markWon(room.dungeon.id, room.st.dungeon?.fightId);
		} catch (e) { /* best effort */ }
	}, 1000);
}

/* automatic creatures act one step at a time, so everybody sees what happens */
function schedule (room, delay = 650) {
	clearTimeout(room.timer);
	room.timer = setTimeout(() => runAi(room), delay);
}
function runAi (room) {
	const delay = SESSION.aiStep(room);
	if (delay == null) return;
	broadcast(room);
	if (delay >= 0) schedule(room, delay);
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
			// the fights of a campaign are open only to players with its current invite link (a new link keeps the others out)
			if (role === "player" && room.dungeon) {
				const d = LIB.get("dungeons", room.dungeon.id);
				if (!d || !d.invite || msg.invite !== d.invite) { ws.send({t: "kicked", campaign: room.dungeon.id, why: "invite"}); return; }
			}
			// a player arriving at a fight that is over: the campaign went on to another one
			if (role === "player" && room.movedTo) { ws.send({t: "moved", room: room.movedTo}); return; }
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
		if (!SESSION.handle(room, who, msg)) switch (msg.t) {
			case "import": {
				// a player's character waits for the DM (who places it); the DM's goes on the map
				if (!dm) { SESSION.handle(room, who, {t: "offer", char: msg.char}); break; }
				let c = msg.char;
				if (msg.keep && room.dungeon) { const d = LIB.get("dungeons", room.dungeon.id); if (d) c = require("./lib/dungeon").adopt(d, c); }
				const u = SC.addPc(st, c, {owner: msg.owner || null, auto: false});
				E.log(st, `${u.name} joins the party${u.owner && room.players[u.owner] ? ` (played by ${room.players[u.owner].name})` : ""}.`);
				break;
			}
			case "spawn": { if (!dm) throw new Error("DM only"); await SC.spawn(st, msg.name, msg.source, {side: msg.side || "enemy", x: msg.x, y: msg.y}); break; }
			/* ---- dungeons: next fight, rests ---- */
			case "nextFight": {
				if (!dm) throw new Error("DM only");
				if (!room.dungeon) throw new Error("Not a dungeon");
				const d = LIB.get("dungeons", room.dungeon.id);
				if (!d) throw new Error("The dungeon was deleted");
				require("./lib/dungeon").normalize(d);
				// the fight the DM chose (a fight of the same level or of the next one), or simply the next in order
				const i = msg.fight != null ? require("./lib/dungeon").fightIndex(d, msg.fight) : room.dungeon.index + 1;
				if (i >= d.fights.length) throw new Error("That was the last fight");
				room.st = await SC.buildFight(d, i, {from: st});
				room.dungeon.index = i; room.dungeon.start = JSON.stringify(room.st.units.filter(u => u.side === "party"));
				room.history = []; room.paused = false;
				break;
			}
			case "reset": {
				if (!dm) throw new Error("DM only");
				if (room.dungeon) {
					// the same fight again, with the party as it was when the fight began
					const d = LIB.get("dungeons", room.dungeon.id);
					require("./lib/dungeon").normalize(d);
					const fresh = await SC.buildFight(d, Math.max(0, d.fights.findIndex(f => f.id === st.dungeon?.fightId)), {party: []});
					const old = {units: JSON.parse(room.dungeon.start)};
					SC.carryParty(old, fresh);
					room.st = fresh; room.history = []; room.paused = false;
					break;
				}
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
	const user = AUTH.userOf(req); const isDm = !!user;
	// campaigns and maps belong to the DM who made them; those without an owner (the examples) are shared
	const mine = o => !!o && (!o.owner || o.owner === user);
	const json = (code, o, headers = {}) => { res.writeHead(code, {"content-type": MIME[".json"], ...headers}); res.end(JSON.stringify(o)); };
	const body = async (max = 20 * 1024 * 1024) => { const chunks = []; let n = 0; for await (const ch of req) { n += ch.length; if (n > max) throw new Error("Too large"); chunks.push(ch); } return Buffer.concat(chunks).toString("utf8"); };
	try {
		// for Docker / Kubernetes probes
		if (url.pathname === "/health") return json(200, {ok: true, version: VERSION, rooms: rooms.size});
		/* ---- DM accounts (players never log in: they join a campaign with its invite link) ---- */
		if (url.pathname === "/api/me") {
			// addresses of this computer on the network, for the players' links when the DM uses "localhost"
			const lan = isDm ? lanAddresses() : [];
			return json(200, {dm: isDm, user, email: isDm ? AUTH.emailOf(user) : undefined, accounts: AUTH.count() > 0, signup: AUTH.signupOpen(), lan, version: VERSION});
		}
		if ((url.pathname === "/api/dm/login" || url.pathname === "/api/dm/register") && req.method === "POST") {
			const {user: name, password, email} = JSON.parse(await body(10000) || "{}");
			let u;
			if (url.pathname.endsWith("register")) { try { u = AUTH.register(name, password, email); } catch (e) { return json(400, {error: e.message}); } }
			else if (!AUTH.check(name, password)) { await new Promise(r => setTimeout(r, 600)); return json(403, {error: "Wrong user name or password"}); }
			else u = AUTH.norm(name);
			return json(200, {ok: true, user: u}, {"set-cookie": AUTH.setCookie(AUTH.newSession(u))});
		}
		if (url.pathname === "/api/dm/email" && req.method === "POST") {
			if (!isDm) return json(403, {error: "DM only"});
			try { AUTH.setEmail(user, JSON.parse(await body(10000) || "{}").email); return json(200, {ok: true}); } catch (e) { return json(400, {error: e.message}); }
		}
		if (url.pathname === "/api/dm/logout" && req.method === "POST") { AUTH.endSession(req); return json(200, {ok: true}, {"set-cookie": AUTH.clearCookie()}); }
		if (url.pathname === "/api/dm/password" && req.method === "POST") {
			if (!isDm) return json(403, {error: "DM only"});
			const {old, password} = JSON.parse(await body(10000) || "{}");
			if (!AUTH.check(user, old)) return json(403, {error: "The current password is wrong"});
			try { AUTH.setPassword(user, password); } catch (e) { return json(400, {error: e.message}); }
			return json(200, {ok: true}, {"set-cookie": AUTH.setCookie(AUTH.newSession(user))});
		}
		// the DM's pages and the changes only the DM can make
		if (!isDm && /^\/(dm|maps|dungeons)\.html$/.test(url.pathname)) { res.writeHead(302, {location: `/?login=dm&next=${encodeURIComponent(url.pathname + url.search)}`}); res.end(); return; }
		const dmOnly = (url.pathname === "/api/rooms" && req.method === "POST")
			|| (/^\/api\/lib\/(maps|dungeons)\//.test(url.pathname) && req.method !== "GET")
			|| /^\/api\/lib\/dungeons/.test(url.pathname)
			|| (/^\/api\/lib\/characters\//.test(url.pathname) && req.method === "DELETE")
			|| /^\/api\/dungeon\//.test(url.pathname)
			|| /^\/api\/(online|settings)\//.test(url.pathname);
		if (dmOnly && !isDm) return json(403, {error: "Only the DM can do that: log in as DM"});

		/* ---- guided creation: ready-made heroes of any class and level, a campaign from a template ---- */
		if (url.pathname === "/api/pregens" && req.method === "GET") {
			const {CLASSES} = require("./lib/heroes");
			return json(200, CLASSES.map(c => ({key: c.key, name: c.name, cls: c.cls.name, sub: c.cls.subclass.shortName, race: [c.subrace?.name, c.race.name].filter(Boolean).join(" "), notes: c.notes})));
		}
		if (url.pathname === "/api/pregens" && req.method === "POST") {
			if (!isDm) return json(403, {error: "DM only"});
			const {key, level} = JSON.parse(await body(10000) || "{}");
			const H = require("./lib/heroes"); await require("./lib/data").load();
			const h = H.CLASSES.find(c => c.key === key); if (!h) return json(400, {error: "Unknown class"});
			const lv = Math.max(1, Math.min(20, Math.round(Number(level) || 1)));
			const c = H.makeHero(h, lv, `pc-${key}-${lv}-${Date.now().toString(36)}`);
			const tpl = LIB.get("characters", `tpl-pc-${key}`); if (tpl?.token) c.token = tpl.token;
			c.origin = "ready-made";
			LIB.put("characters", c.id, c);
			return json(200, {id: c.id, name: c.name});
		}
		if (url.pathname === "/api/campaign/from-template" && req.method === "POST") {
			if (!isDm) return json(403, {error: "DM only"});
			const {template, name} = JSON.parse(await body(10000) || "{}");
			const t = LIB.get("dungeons", String(template || ""));
			if (!t || !t.template) return json(404, {error: "No such template"});
			const d = JSON.parse(JSON.stringify(t));
			d.id = `cp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
			d.name = String(name || "").trim() || t.name.replace(/^Template — /, "");
			delete d.template; delete d.invite; delete d.online; delete d.activeRoom; delete d.activeAt;
			d.status = {}; d.done = []; d.owner = user;
			LIB.put("dungeons", d.id, d);
			return json(200, {id: d.id});
		}

		/* ---- playing online: settings, building the fights for the session server, saving back into the campaign ---- */
		if (url.pathname === "/api/settings/online") {
			if (req.method === "PUT") return json(200, ONLINE.saveSettings(JSON.parse(await body(10000) || "{}")));
			// an access request still pending here may have been allowed by e-mail meanwhile: pick up its key now,
			// so that opening an online game works without going back to Settings → Online play
			if (ONLINE.settings().request) await ONLINE.accessStatus().catch(() => null);
			return json(200, ONLINE.settings());
		}
		if (url.pathname === "/api/online/access") {
			if (!isDm) return json(403, {error: "DM only"});
			try {
				// the request goes out with this DM's account: their user name and e-mail
				if (req.method === "DELETE") { const cur = ONLINE.settings(); ONLINE.saveSettings({...cur, request: null}); return json(200, {ok: true}); }
				if (req.method === "POST") { const b = JSON.parse(await body(10000) || "{}"); return json(200, await ONLINE.requestAccess({server: b.server, name: user, contact: AUTH.emailOf(user), note: b.note || ""})); }
				return json(200, await ONLINE.accessStatus());
			} catch (e) { return json(400, {error: e.message}); }
		}
		if (url.pathname === "/api/online/deploy") {
			if (!isDm) return json(403, {error: "DM only"});
			return json(200, req.method === "POST" ? await ONLINE.deploy() : ONLINE.deployStatus());
		}
		const om = url.pathname.match(/^\/api\/online\/(build|op|sync|attach)$/);
		if (om && req.method === "POST") {
			const b = JSON.parse(await body(5 * 1024 * 1024) || "{}");
			try {
				if (om[1] === "build") return json(200, await ONLINE.build(b.dungeon, b.fight ?? 0, mine));
				if (om[1] === "op") return json(200, await ONLINE.op(b, mine));
				if (om[1] === "sync") return json(200, ONLINE.sync(b.dungeon, b.state || {}, mine));
				return json(200, ONLINE.attach(b.dungeon, b.session || null, mine));
			} catch (e) { return json(400, {error: e.message}); }
		}
		if (url.pathname === "/api/examples" && req.method === "POST") {
			if (!isDm) return json(403, {error: "DM only"});
			return json(200, {copied: LIB.seedExamples({force: true})});
		}
		/* ---- campaigns: what a player sees from the campaign link ---- */
		const cm = url.pathname.match(/^\/api\/campaign\/([A-Za-z0-9_-]+)(\/join|\/invite)?$/);
		if (cm) {
			const d = LIB.get("dungeons", cm[1]);
			if (!d) return json(404, {error: "This campaign doesn't exist (any more)"});
			const owner = isDm && mine(d);
			if (cm[2] === "/invite" && req.method === "POST") {
				// a new invite link: the old one stops working and the players who came with it are sent away
				if (!owner) return json(403, {error: "Only the campaign's DM can do that"});
				d.invite = inviteKey(); LIB.put("dungeons", d.id, d);
				return json(200, {invite: d.invite, kicked: kickPlayers(d.id)});
			}
			if (!d.invite) { d.invite = inviteKey(); LIB.put("dungeons", d.id, d); }
			if (!owner && url.searchParams.get("k") !== d.invite) return json(403, {error: "This invite link is not valid any more: ask your DM for the new one", expired: true});
			const live = d.activeRoom && (rooms.get(d.activeRoom) || restore(d.activeRoom));
			if (cm[2] && req.method === "POST") {
				// a player brings a character: it joins the party, and the game in progress if there is one
				const raw = await body(10000); const {charId} = JSON.parse(raw || "{}");
				const c = LIB.get("characters", charId);
				if (!c) return json(404, {error: "Character not found"});
				d.party = d.party || [];
				if (!d.party.includes(c.id)) { d.party.push(c.id); LIB.put("dungeons", d.id, d); }
				// a fight is open: the hero waits for the DM, who places it on the map
				if (live && !live.st.units.some(u => u.libraryId === c.id && u.side === "party") && !(live.offers || []).some(o => o.char.libraryId === c.id)) {
					const {name: who} = JSON.parse(raw || "{}");
					SESSION.handle(live, {id: null, role: "player", name: String(who || "A player").slice(0, 30)}, {t: "offer", char: {...c, libraryId: c.id}});
					save(live); broadcast(live);
				}
				return json(200, {ok: true, room: live ? live.code : null});
			}
			const party = (d.party || []).map(id => LIB.get("characters", id)).filter(Boolean)
				.map(c => ({id: c.id, name: c.name, token: c.token || c.portrait || null, classes: (c.classes || []).map(x => `${x.name} ${x.level}`).join(" / "), status: d.status?.[c.id] ? {hp: d.status[c.id].hp, maxHp: d.status[c.id].maxHp, dead: d.status[c.id].dead} : null}));
			return json(200, {id: d.id, name: d.name, description: d.description || "", fights: (d.fights || []).length, party,
				room: live && !live.movedTo ? live.code : null, fight: live && !live.movedTo ? live.st.dungeon?.fight || null : null, phase: live ? live.st.phase : null});
		}
		if (/^\/join\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)?\/?$/.test(url.pathname)) { res.writeHead(200, {"content-type": MIME[".html"], "cache-control": "no-cache"}); fs.createReadStream(path.join(PUB, "join.html")).pipe(res); return; }
		if (url.pathname.startsWith("/assets/")) {
			const f = ASSETS.file(url.pathname.slice(8));
			if (!f) { res.writeHead(404); res.end(); return; }
			res.writeHead(200, {"content-type": MIME[path.extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "max-age=86400"});
			fs.createReadStream(f).pipe(res); return;
		}
		if (url.pathname === "/api/assets/map") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(ASSETS.mapSet())); return; }
		if (url.pathname === "/api/assets/tree") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(ASSETS.tree(url.searchParams.get("dir") || "", 240, url.searchParams.get("collapse") !== "0"))); return; }
		if (url.pathname === "/api/assets/search") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(ASSETS.search(url.searchParams.get("q") || ""))); return; }
		if (url.pathname === "/api/fluff") {
			const list = await require("./lib/data").fluff(url.searchParams.get("name") || "", url.searchParams.get("source") || "MM");
			res.writeHead(200, {"content-type": MIME[".json"], "cache-control": "max-age=3600"}); res.end(JSON.stringify(list)); return;
		}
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
		/* ---- the DM's library: maps, dungeons, characters ---- */
		const lm = url.pathname.match(/^\/api\/lib\/(maps|dungeons|characters)(?:\/([A-Za-z0-9_-]+))?$/);
		if (lm) {
			const [, kind, id] = lm;
			const json = (code, o) => { res.writeHead(code, {"content-type": MIME[".json"]}); res.end(JSON.stringify(o)); };
			const owned = kind !== "characters";
			if (req.method === "GET") {
				// every campaign has an invite key (the end of its player link)
				const withKey = o => { if (kind === "dungeons" && o && !o.invite) { o.invite = inviteKey(); LIB.put(kind, o.id, o); } return o; };
				if (!id) return json(200, owned ? LIB.list(kind).filter(mine).map(withKey) : LIB.list(kind));
				const o = withKey(LIB.get(kind, id));
				return o && (!owned || mine(o)) ? json(200, o) : json(404, {error: "Not found"});
			}
			const old = id && LIB.get(kind, id);
			if (owned && old && !mine(old)) return json(403, {error: "This belongs to another DM"});
			if (req.method === "PUT" && id) {
				const chunks = []; let n = 0;
				for await (const ch of req) { n += ch.length; if (n > 20 * 1024 * 1024) return json(413, {error: "Too large"}); chunks.push(ch); }
				const obj = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				// the party's status of a dungeon is changed only by games and by the rests of the board, never by an editor's save
				if (kind === "dungeons") { obj.status = old?.status || {}; obj.resting = old?.resting || null; obj.invite = old?.invite || inviteKey(); obj.done = obj.done || old?.done || []; obj.online = old?.online; }
				if (owned) obj.owner = old ? old.owner : user;      // a new campaign or map belongs to its DM; the shared ones stay shared
				return json(200, LIB.put(kind, id, obj));
			}
			if (req.method === "DELETE" && id) { LIB.remove(kind, id); return json(200, {ok: true}); }
			return json(405, {error: "Method not allowed"});
		}
		/* ---- dungeon board: rests and the party's status ---- */
		const dm2 = url.pathname.match(/^\/api\/dungeon\/([A-Za-z0-9_-]+)\/(rest|hitdie|status)$/);
		if (dm2 && req.method === "POST") {
			const DGN = require("./lib/dungeon");
			const chunks = []; for await (const ch of req) chunks.push(ch);
			const b = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
			const d = LIB.get("dungeons", dm2[1]);
			const json = (code, o) => { res.writeHead(code, {"content-type": MIME[".json"]}); res.end(JSON.stringify(o)); };
			if (!d || !mine(d)) return json(404, {error: "No such dungeon"});
			d.status = d.status || {};
			let out = {};
			if (dm2[2] === "rest") { if (b.kind === "long") DGN.longRest(d); else if (b.kind === "short") DGN.shortRest(d); else d.resting = null; }
			else if (dm2[2] === "hitdie") out = DGN.spendHitDie(d, b.charId, b.faces);
			else if (dm2[2] === "status") { if (b.charId) delete d.status[b.charId]; else d.status = {}; d.resting = null; }
			LIB.put("dungeons", d.id, {...d, updatedAt: Date.now()});
			return json(200, {...out, status: d.status, resting: d.resting || null});
		}
		if (url.pathname === "/api/libimage" && req.method === "POST") {
			const chunks = []; let n = 0;
			for await (const ch of req) { n += ch.length; if (n > 8 * 1024 * 1024) { res.writeHead(413); res.end("Image too large (max 8 MB)"); return; } chunks.push(ch); }
			const u = LIB.saveImage(Buffer.concat(chunks), url.searchParams.get("name") || "img");
			res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify({url: u})); return;
		}
		if (url.pathname.startsWith("/libtokens/")) {
			const f = LIB.imageFile(url.pathname.slice(11));
			if (!f) { res.writeHead(404); res.end(); return; }
			res.writeHead(200, {"content-type": MIME[path.extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "max-age=86400"});
			fs.createReadStream(f).pipe(res); return;
		}
		/* ---- 5etools data and site files for the character builder (same code as the 5etools Characters extension) ---- */
		if (url.pathname.startsWith("/data/")) {
			const p = decodeURIComponent(url.pathname.slice(6));
			if (p.includes("..") || !p.endsWith(".json")) { res.writeHead(404); res.end(); return; }
			const txt = await require("./lib/data").fetchRaw(p);
			res.writeHead(200, {"content-type": MIME[".json"], "cache-control": "max-age=3600"}); res.end(txt); return;
		}
		if (/^\/(css|fonts)\//.test(url.pathname)) {
			const p = decodeURIComponent(url.pathname.slice(1));
			if (p.includes("..")) { res.writeHead(404); res.end(); return; }
			const buf = await require("./lib/data").siteFile(p);
			if (!buf) { res.writeHead(404); res.end(); return; }
			const ext = path.extname(p).toLowerCase();
			res.writeHead(200, {"content-type": {".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp"}[ext] || "application/octet-stream", "cache-control": "max-age=86400"});
			res.end(buf); return;
		}
		if (url.pathname === "/api/tokenfor") {
			const n = url.searchParams.get("name") || ""; const ty = (url.searchParams.get("type") || "").toLowerCase() || null;
			const size = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4}[url.searchParams.get("size")] || 1;
			const t = ASSETS.tokenFor(ASSETS.monsterNames(n, n, ty), {creatureSize: size, type: ty});
			res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(t || null)); return;
		}
		if (url.pathname === "/api/scenario") { const id = url.searchParams.get("id"); const ok = SC.list().some(x => x.id === id); res.writeHead(ok ? 200 : 404, {"content-type": MIME[".json"]}); res.end(ok ? JSON.stringify(SC.get(id)) : "{}"); return; }
		if (url.pathname === "/api/scenarios") { res.writeHead(200, {"content-type": MIME[".json"]}); res.end(JSON.stringify(SC.list())); return; }
		if (url.pathname === "/api/rooms" && req.method === "POST") {
			let body = ""; for await (const ch of req) body += ch;
			const {scenario, dungeon, fight} = JSON.parse(body || "{}");
			if (dungeon && !mine(LIB.get("dungeons", dungeon))) { res.writeHead(404, {"content-type": MIME[".json"]}); res.end(JSON.stringify({error: "No such campaign"})); return; }
			const room = await createRoom(scenario || "ambush", dungeon || null, fight || 0);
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
{ const first = LIB.isEmpty(); const n = LIB.seedExamples(); if (n) console.log(first ? `First start: ${n} example files copied into ./library (campaigns, maps, heroes)` : `${n} new example files copied into ./library (campaign templates and ready-made heroes)`); }
load().then(() => {
	server.listen(PORT, () => {
		console.log(`Behold ${VERSION} running on http://localhost:${PORT}`);
		console.log("Players on your network can join with http://<your-ip>:" + PORT);
	});
}).catch(e => { console.error("Could not load the 5etools data:", e.message); process.exit(1); });
