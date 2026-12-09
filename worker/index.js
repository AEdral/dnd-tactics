/* Behold — online session server (Cloudflare Worker + Durable Objects).
 *
 * The DM's app builds a fight (map, creatures, heroes) and opens a session here; the players' browsers connect to it
 * with a link. Each session is one Durable Object: it keeps the game state while the session lives, runs the rules
 * and the automatic creatures (the same lib/session.js as the Node server) and sends everyone what they may see.
 * Nothing about campaigns, maps or accounts is kept here: when the DM ends the session, or nobody uses it for
 * SESSION_IDLE_HOURS, it is deleted.
 *
 *   POST   /api/sessions            {title, state}          → {id, dmKey, invite}       (header x-create-key if CREATE_KEY is set)
 *   GET    /s/<id>/ws               WebSocket: {t:"hello", role, dmKey | invite, name, playerId}, then the game messages
 *   GET    /s/<id>/info?k=<invite>  → {title, phase, round}
 *   GET    /s/<id>/state            → the whole game state                          (header x-dm-key)
 *   POST   /s/<id>/load             {state, paused}  replaces the game state         (x-dm-key)
 *   PUT    /s/<id>/img/<hash>       a picture used by the game (token, map art)      (x-dm-key)
 *   GET    /s/<id>/img/<hash>       the picture
 *   POST   /s/<id>/invite           → {invite}: a new player link; the players in the game are sent out (x-dm-key)
 *   DELETE /s/<id>                  ends the session                                 (x-dm-key)
 *
 * Who may open sessions (optional): with the secret CREATE_KEY only DM apps that know it; with ACCESS = "approval"
 * other DMs ask for access and the owner of the server says yes or no from an e-mail:
 *   POST   /api/access/request      {name, contact, note}  → {id, poll}   an e-mail goes to OWNER_EMAIL (via Resend)
 *   GET    /api/access/status?id=&poll=                    → {status, key}   the key arrives once the owner said yes
 *   GET    /api/access/decide?id=&do=approve|deny&sig=     the links in the e-mail (signed with ADMIN_KEY)
 *   GET    /api/key-check (header x-create-key)              → {ok, needKey}: may this app open sessions?
 *   GET    /api/access/list   (header x-admin-key)          requests and keys;   POST /api/access/revoke {key}
 */
import SESSION from "../lib/session.js";
import E from "../lib/engine.js";

const HOUR = 3600e3;
const MAX_IMAGES = 400;
const MAX_IMAGE_BYTES = 1500 * 1024;
const MAX_STATE_BYTES = 1800 * 1024;
const LOG_KEEP = 1500;

const CORS = {
	"access-control-allow-origin": "*",
	"access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
	"access-control-allow-headers": "content-type, x-dm-key, x-create-key",
	"access-control-max-age": "86400",
};
const json = (status, obj, headers = {}) => new Response(JSON.stringify(obj), {status, headers: {"content-type": "application/json", ...CORS, ...headers}});
const randomId = (n = 10) => { const a = crypto.getRandomValues(new Uint8Array(n)); return [...a].map(b => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join(""); };
const okId = id => /^[a-z0-9]{6,32}$/.test(id || "");

/** may this key open sessions? CREATE_KEY, the owner's apps (secrets OWNER_KEY_<name>, set by "Create my server"),
 *  or a key the owner allowed by e-mail; with no key needed (an open server) anyone may */
async function keyOk (env, key) {
	if (!env.CREATE_KEY && env.ACCESS !== "approval") return true;
	if (!key) return false;
	if (env.CREATE_KEY && key === env.CREATE_KEY) return true;
	for (const [k, v] of Object.entries(env)) if (k.startsWith("OWNER_KEY_") && typeof v === "string" && v && v === key) return true;
	if (env.REGISTRY) return (await env.REGISTRY.get(env.REGISTRY.idFromName("registry")).fetch(new Request(`https://registry/check?key=${encodeURIComponent(key)}`))).ok;
	return false;
}

export default {
	async fetch (req, env) {
		const url = new URL(req.url);
		if (req.method === "OPTIONS") return new Response(null, {status: 204, headers: CORS});
		if (url.pathname === "/" || url.pathname === "/health") {
			// what is configured for access requests (never the values): to see at a glance why an e-mail doesn't arrive
			const access = {mode: env.ACCESS === "approval" ? "approval" : env.CREATE_KEY ? "key" : "open", registry: !!env.REGISTRY,
				adminKey: !!env.ADMIN_KEY, ownerEmail: !!env.OWNER_EMAIL, resendKey: !!env.RESEND_API_KEY};
			access.mail = access.registry && access.adminKey && access.ownerEmail && access.resendKey;
			return json(200, {ok: true, service: "dnd-tactics-sessions", access});
		}
		// does this key open sessions here? (the DM's app checks its key: header x-create-key)
		if (url.pathname === "/api/key-check") {
			const key = req.headers.get("x-create-key") || "";
			return json(200, {ok: await keyOk(env, key), needKey: !!env.CREATE_KEY || env.ACCESS === "approval"});
		}
		if (url.pathname.startsWith("/api/access/")) {
			if (!env.REGISTRY) return json(404, {error: "This server has no access requests"});
			const fwd = new Request(`https://registry${url.pathname}${url.search}`, req);
			fwd.headers.set("x-public-origin", url.origin);
			return env.REGISTRY.get(env.REGISTRY.idFromName("registry")).fetch(fwd);
		}
		if (url.pathname === "/api/sessions" && req.method === "POST") {
			const ok = await keyOk(env, req.headers.get("x-create-key") || "");
			if (!ok) return json(403, {error: env.ACCESS === "approval" ? "This session server needs the owner's permission: ask for access in Settings → Online play" : "This session server needs its key to open a session (Settings → Online play)"});
			const id = randomId();
			const stub = env.SESSIONS.get(env.SESSIONS.idFromName(id));
			return stub.fetch(new Request(`https://session/${id}/init`, {method: "POST", body: await req.text(), headers: {"content-type": "application/json"}}));
		}
		const m = url.pathname.match(/^\/s\/([a-z0-9]+)(\/.*)?$/);
		if (m && okId(m[1])) {
			const stub = env.SESSIONS.get(env.SESSIONS.idFromName(m[1]));
			return stub.fetch(new Request(`https://session/${m[1]}${m[2] || ""}${url.search}`, req));
		}
		return json(404, {error: "Not found"});
	},
};

/** one online game */
export class GameSession {
	constructor (ctx, env) {
		this.ctx = ctx; this.env = env;
		this.meta = null; this.room = null;
		this.aiTimer = null; this.saveTimer = null;
		// the clients' keep-alive pings are answered without waking the object up
		try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")); } catch (e) { /* not available */ }
	}
	get idleMs () { return Number(this.env.SESSION_IDLE_HOURS || 6) * HOUR; }
	get maxMs () { return Number(this.env.SESSION_MAX_HOURS || 48) * HOUR; }

	/** after a hibernation the object starts empty: the session comes back from its storage */
	async load () {
		if (this.meta) return true;
		const meta = await this.ctx.storage.get("meta");
		if (!meta) return false;
		const room = await this.ctx.storage.get("room");
		this.meta = meta;
		const history = await this.ctx.storage.get("history");
		this.room = {...room, history: Array.isArray(history) ? history : [], clients: null};
		return true;
	}
	persistSoon () {
		if (this.saveTimer) return;
		this.saveTimer = setTimeout(() => { this.saveTimer = null; this.persist(); }, 2000);
	}
	async persist () {
		if (!this.meta) return;
		const r = this.room;
		if (r.st.log.length > LOG_KEEP) r.st.log = r.st.log.slice(-LOG_KEEP);
		await this.ctx.storage.put("room", {code: r.code, st: r.st, players: r.players, paused: r.paused, confirm: !!r.confirm, awaiting: r.awaiting || null, scenarioId: null, dungeon: r.dungeon || null, offers: r.offers || []});
		// the turn starts for the DM's Undo (only the last few: storage values have a size limit)
		const keep = []; let size = 0;
		for (const h of [...(r.history || [])].reverse()) { size += h.state.length; if (size > 1.5e6) break; keep.unshift(h); }
		await this.ctx.storage.put("history", keep);
	}
	/** the session stays alive while it is used: SESSION_IDLE_HOURS after the last use, it is deleted */
	async touch () {
		const now = Date.now();
		if (now - (this.meta.touched || 0) < 10 * 60e3) return;
		this.meta.touched = now;
		await this.ctx.storage.put("meta", this.meta);
		await this.ctx.storage.setAlarm(Math.min(this.meta.expires, now + this.idleMs));
	}
	async alarm () {
		if (!(await this.load())) return;
		const now = Date.now();
		if (now >= this.meta.expires || now - (this.meta.touched || this.meta.created) >= this.idleMs) return this.end("expired");
		await this.ctx.storage.setAlarm(Math.min(this.meta.expires, (this.meta.touched || now) + this.idleMs));
	}
	async end (why) {
		for (const ws of this.ctx.getWebSockets()) { try { ws.send(JSON.stringify({t: "ended", why})); ws.close(1000, "Session ended"); } catch (e) { /* gone */ } }
		clearTimeout(this.aiTimer); clearTimeout(this.saveTimer); this.saveTimer = null;
		this.meta = null; this.room = null;
		await this.ctx.storage.deleteAlarm();
		await this.ctx.storage.deleteAll();
	}

	isDm (req) { return !!this.meta && req.headers.get("x-dm-key") === this.meta.dmKey; }

	async fetch (req) {
		const url = new URL(req.url);
		const [, id, ...rest] = url.pathname.split("/");
		const path = "/" + rest.join("/");
		if (path === "/init" && req.method === "POST") {
			if (await this.load()) return json(409, {error: "Session exists"});
			let body;
			try { body = JSON.parse(await req.text()); } catch (e) { return json(400, {error: "Bad JSON"}); }
			if (!body?.state?.units || !body.state.map) return json(400, {error: "No game state"});
			const now = Date.now();
			this.meta = {id, dmKey: randomId(24), invite: randomId(12), title: String(body.title || "Behold").slice(0, 120), created: now, touched: now, expires: now + this.maxMs, images: 0};
			this.room = {code: id, st: body.state, players: {}, paused: !!body.paused, history: [], dungeon: body.dungeon || null};
			await this.ctx.storage.put("meta", this.meta);
			await this.persist();
			await this.ctx.storage.setAlarm(now + this.idleMs);
			return json(200, {id, dmKey: this.meta.dmKey, invite: this.meta.invite, expires: this.meta.expires});
		}
		if (!(await this.load())) return json(404, {error: "This online session doesn't exist (any more): ask your DM for a new link", gone: true});

		if (path === "/ws") {
			if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return json(426, {error: "WebSocket only"});
			const pair = new WebSocketPair();
			const [client, server] = Object.values(pair);
			this.ctx.acceptWebSocket(server);
			return new Response(null, {status: 101, webSocket: client});
		}
		if (path === "/info" && req.method === "GET") {
			if (url.searchParams.get("k") !== this.meta.invite && !this.isDm(req)) return json(403, {error: "This link is not valid any more: ask your DM for the new one", expired: true});
			const st = this.room.st;
			return json(200, {title: this.meta.title, fight: st.dungeon?.fight || st.name || null, phase: st.phase, round: st.round, expires: this.meta.expires});
		}
		const img = path.match(/^\/img\/([a-f0-9]{16,64})$/);
		if (img && req.method === "GET") {
			const o = await this.ctx.storage.get(`img:${img[1]}`);
			if (!o) return new Response("Not found", {status: 404, headers: CORS});
			return new Response(o.data, {headers: {"content-type": o.type, "cache-control": "public, max-age=31536000, immutable", ...CORS}});
		}
		// everything else is the DM's
		if (!this.isDm(req)) return json(403, {error: "DM only"});
		await this.touch();
		if (img && req.method === "PUT") {
			const type = req.headers.get("content-type") || "";
			if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return json(400, {error: "PNG, JPEG, WebP or GIF only"});
			const data = await req.arrayBuffer();
			if (data.byteLength > MAX_IMAGE_BYTES) return json(413, {error: "Image too large"});
			if (!(await this.ctx.storage.get(`img:${img[1]}`))) {
				if (this.meta.images >= MAX_IMAGES) return json(413, {error: "Too many images in this session"});
				this.meta.images++;
				await this.ctx.storage.put(`img:${img[1]}`, {type, data});
				await this.ctx.storage.put("meta", this.meta);
			}
			return json(200, {ok: true});
		}
		if (path === "/state" && req.method === "GET") return json(200, {state: this.room.st, paused: this.room.paused, players: this.room.players});
		if (path === "/load" && req.method === "POST") {
			const txt = await req.text();
			if (txt.length > MAX_STATE_BYTES) return json(413, {error: "Game state too large"});
			const body = JSON.parse(txt);
			if (!body?.state?.units) return json(400, {error: "No game state"});
			this.room.st = body.state; this.room.history = [];
			if (body.paused != null) this.room.paused = !!body.paused;
			if (body.title) this.meta.title = String(body.title).slice(0, 120);
			await this.persist(); await this.ctx.storage.put("meta", this.meta);
			this.broadcast(); this.schedule();
			return json(200, {ok: true});
		}
		if (path === "/invite" && req.method === "POST") {
			this.meta.invite = randomId(12);
			await this.ctx.storage.put("meta", this.meta);
			let kicked = 0;
			for (const ws of this.ctx.getWebSockets()) {
				const who = ws.deserializeAttachment();
				if (who?.role !== "player") continue;
				try { ws.send(JSON.stringify({t: "kicked", campaign: null, why: "invite"})); ws.close(1000, "New invite link"); } catch (e) { /* gone */ }
				kicked++;
			}
			const gone = new Set(Object.keys(this.room.players));
			for (const u of this.room.st.units) if (u.owner && gone.has(u.owner)) u.owner = null;
			this.room.players = {};
			E.log(this.room.st, "The DM made a new invite link: the players have to join again with it.");
			await this.persist(); this.broadcast();
			return json(200, {invite: this.meta.invite, kicked});
		}
		if (path === "/" && req.method === "DELETE") { await this.end("ended"); return json(200, {ok: true}); }
		return json(404, {error: "Not found"});
	}

	/* ---- the game, over WebSockets (hibernation API: the object sleeps while nobody acts) ---- */

	async webSocketMessage (ws, raw) {
		if (raw === "ping") { ws.send("pong"); return; }
		if (!(await this.load())) { try { ws.send(JSON.stringify({t: "ended", why: "gone"})); ws.close(1000, "No session"); } catch (e) { /* gone */ } return; }
		let msg;
		try { msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)); } catch (e) { return; }
		const room = this.room;
		try {
			if (msg.t === "hello") {
				const role = msg.role === "dm" ? "dm" : "player";
				if (role === "dm" && msg.dmKey !== this.meta.dmKey) throw new Error("Wrong DM key");
				if (role === "player" && msg.invite !== this.meta.invite) { ws.send(JSON.stringify({t: "kicked", campaign: null, why: "invite"})); ws.close(1000, "Invite"); return; }
				const id = typeof msg.playerId === "string" && /^[a-z0-9]{6,40}$/.test(msg.playerId) ? msg.playerId : randomId(16);
				const who = {id, role, name: String(msg.name || (role === "dm" ? "DM" : "Player")).slice(0, 30)};
				ws.serializeAttachment(who);
				if (role === "player") room.players[id] = {name: who.name};
				ws.send(JSON.stringify({t: "welcome", playerId: id, role}));
				await this.touch();
				this.broadcast(); this.persistSoon(); this.schedule();
				return;
			}
			const who = ws.deserializeAttachment();
			if (!who) throw new Error("Say hello first");
			if (!SESSION.handle(room, who, msg)) throw new Error(who.role === "dm" ? "That needs the DM's app" : "Unknown message");
			SESSION.record(room);
			this.broadcast(); this.persistSoon(); this.schedule();
		} catch (e) {
			try { ws.send(JSON.stringify({t: "error", msg: e.message})); } catch (e2) { /* gone */ }
		}
	}
	async webSocketClose (ws, code, reason) { try { ws.close(code, reason); } catch (e) { /* already closed */ } }
	async webSocketError () { /* the client reconnects by itself */ }

	broadcast () {
		if (!this.room) return;
		for (const ws of this.ctx.getWebSockets()) {
			const who = ws.deserializeAttachment();
			if (!who) continue;
			try { ws.send(JSON.stringify(SESSION.view(this.room, who))); } catch (e) { /* gone */ }
		}
	}
	/** automatic creatures act one step at a time (the timer keeps the object awake only while they act) */
	schedule (delay = 650) {
		clearTimeout(this.aiTimer);
		this.aiTimer = setTimeout(() => this.runAi(), delay);
	}
	runAi () {
		if (!this.room) return;
		const delay = SESSION.aiStep(this.room);
		if (delay == null) return;
		this.broadcast(); this.persistSoon();
		if (delay >= 0) this.schedule(delay);
	}
}


/* ---- who may use this server: requests, the owner's yes or no by e-mail, personal keys ---- */
const hmac = async (secret, text) => {
	const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
	const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text));
	return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const page = (title, text) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font-family:system-ui;background:#16120d;color:#eee;display:grid;place-items:center;min-height:90vh"><div style="max-width:420px;padding:24px;border:1px solid #5a4a30;border-radius:14px;background:#221b13"><h2 style="color:#d7a548;margin-top:0">${esc(title)}</h2><p>${text}</p></div>`, {headers: {"content-type": "text/html; charset=utf-8"}});

export class Registry {
	constructor (ctx, env) { this.ctx = ctx; this.env = env; }
	async fetch (req) {
		const url = new URL(req.url); const env = this.env; const st = this.ctx.storage;
		const reqs = (await st.get("requests")) || {}; const keys = (await st.get("keys")) || {};
		const save = async () => { await st.put("requests", reqs); await st.put("keys", keys); };
		if (url.pathname === "/check") return new Response(null, {status: keys[url.searchParams.get("key")] ? 200 : 403});
		if (url.pathname === "/api/access/request" && req.method === "POST") {
			let b = {}; try { b = await req.json(); } catch (e) { b = {}; }
			const name = String(b.name || "").trim().slice(0, 60); if (!name) return json(400, {error: "Your name, please"});
			const pending = Object.values(reqs).filter(r => r.status === "pending");
			if (pending.length > 50) return json(429, {error: "Too many requests are waiting: try again later"});
			const id = randomId(12); const poll = randomId(16);
			reqs[id] = {id, poll, name, contact: String(b.contact || "").trim().slice(0, 120), note: String(b.note || "").trim().slice(0, 300), at: Date.now(), status: "pending"};
			await save();
			this.lastMailError = null;
			const mailed = await this.mail(reqs[id], req.headers.get("x-public-origin") || url.origin);
			const missing = ["ADMIN_KEY", "OWNER_EMAIL", "RESEND_API_KEY"].filter(k => !env[k]);
			return json(200, {id, poll, mailed, why: mailed ? null : missing.length ? `the server is missing: ${missing.join(", ")}` : this.lastMailError});
		}
		if (url.pathname === "/api/access/status") {
			const r = reqs[url.searchParams.get("id")];
			if (!r || r.poll !== url.searchParams.get("poll")) return json(404, {error: "Unknown request"});
			return json(200, {status: r.status, key: r.status === "approved" ? r.key : null});
		}
		if (url.pathname === "/api/access/decide") {
			const r = reqs[url.searchParams.get("id")]; const what = url.searchParams.get("do");
			if (!r || !env.ADMIN_KEY || !["approve", "deny"].includes(what) || url.searchParams.get("sig") !== await hmac(env.ADMIN_KEY, `${r.id}:${what}`)) return page("Link not valid", "This link is not valid (or the request was removed).");
			if (what === "approve") { if (!r.key) { r.key = `u-${randomId(24)}`; keys[r.key] = {name: r.name, contact: r.contact, at: Date.now(), request: r.id}; } r.status = "approved"; }
			else { if (r.key) delete keys[r.key]; r.status = "denied"; r.key = null; }
			await save();
			return page(what === "approve" ? "Access granted" : "Request refused", what === "approve" ? `<b>${esc(r.name)}</b> can now open online games on your server. Their app connects by itself.` : `<b>${esc(r.name)}</b> will not use your server.`);
		}
		// the owner: everything, and revoking a key
		if (!env.ADMIN_KEY || req.headers.get("x-admin-key") !== env.ADMIN_KEY) return json(403, {error: "Owner only"});
		if (url.pathname === "/api/access/list") return json(200, {requests: Object.values(reqs).map(({poll, ...r}) => r).sort((a, b) => b.at - a.at), keys});
		if (url.pathname === "/api/access/revoke" && req.method === "POST") {
			const {key} = await req.json().catch(() => ({}));
			if (keys[key]) { const r = reqs[keys[key].request]; if (r) { r.status = "denied"; r.key = null; } delete keys[key]; await save(); }
			return json(200, {ok: true});
		}
		return json(404, {error: "Not found"});
	}
	/** the e-mail to the owner, with the two links (Resend: https://resend.com, free; from its test sender to the account's own address) */
	async mail (r, origin) {
		const env = this.env;
		if (!env.RESEND_API_KEY || !env.OWNER_EMAIL || !env.ADMIN_KEY) return false;
		const link = async what => `${origin}/api/access/decide?id=${r.id}&do=${what}&sig=${await hmac(env.ADMIN_KEY, `${r.id}:${what}`)}`;
		const yes = await link("approve"); const no = await link("deny");
		const html = `<p><b>${esc(r.name)}</b>${r.contact ? ` (${esc(r.contact)})` : ""} wants to play online with Behold on your Cloudflare server.</p>${r.note ? `<p>"${esc(r.note)}"</p>` : ""}<p>Do you allow it?</p><p><a href="${yes}" style="background:#2e7d32;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Allow</a> &nbsp; <a href="${no}" style="background:#8a2b22;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Refuse</a></p>`;
		try {
			const res = await fetch("https://api.resend.com/emails", {method: "POST", headers: {authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json"},
				body: JSON.stringify({from: env.MAIL_FROM || "Behold <onboarding@resend.dev>", to: [env.OWNER_EMAIL], subject: `Behold: ${r.name} wants to use your server`, html})});
			if (!res.ok) this.lastMailError = `Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`;
			return res.ok;
		} catch (e) { this.lastMailError = String(e.message || e); return false; }
	}
}
