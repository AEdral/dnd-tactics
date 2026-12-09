/* Runs the session server (index.js) on Node, without Cloudflare: `node worker/dev.js` (PORT, default 8787).
 * It imitates just what index.js uses of the Workers runtime: Durable Objects with their storage and alarms,
 * WebSocketPair and the WebSocket hibernation API. For testing, or to host the online sessions yourself.
 * Sessions live in memory: they are lost when the process stops. */
import http from "node:http";
import {createRequire} from "node:module";
const require = createRequire(import.meta.url);
const {attach} = require("../lib/ws.js");

// a Response that can carry a WebSocket (status 101), as in the Workers runtime
const NativeResponse = globalThis.Response;
globalThis.Response = class extends NativeResponse {
	constructor (body, init = {}) {
		super(init.status === 101 ? null : body, init.status === 101 ? {...init, status: 200} : init);
		if (init.status === 101) { this.upgraded = true; this.webSocket = init.webSocket; }
	}
};
// the two ends of a WebSocket: the object keeps one, the other goes to the browser
globalThis.WebSocketPair = class {
	constructor () {
		const server = {
			att: null, peer: null, closed: false,
			send (data) { if (!this.closed) this.peer?.(data); },
			close () { if (this.closed) return; this.closed = true; this.onClose?.(); },
			serializeAttachment (v) { this.att = structuredClone(v); },
			deserializeAttachment () { return this.att; },
		};
		const client = {server};
		this[0] = client; this[1] = server;
	}
};
globalThis.WebSocketRequestResponsePair = class { constructor (req, res) { this.req = req; this.res = res; } };

const {default: worker, GameSession, Registry} = await import("./index.js");

/** the storage of one Durable Object: a Map, plus its alarm */
function storageFor (onAlarm) {
	const m = new Map(); let alarmT = null;
	return {
		async get (k) { return structuredClone(m.get(k)); },
		async put (k, v) { m.set(k, structuredClone(v)); },
		async delete (k) { return m.delete(k); },
		async deleteAll () { m.clear(); },
		async setAlarm (t) { clearTimeout(alarmT); alarmT = setTimeout(onAlarm, Math.max(0, Number(t) - Date.now())); alarmT.unref?.(); },
		async getAlarm () { return null; },
		async deleteAlarm () { clearTimeout(alarmT); },
	};
}
const objects = new Map();
let registry = null;
const env = {
	SESSION_IDLE_HOURS: process.env.SESSION_IDLE_HOURS || "6",
	SESSION_MAX_HOURS: process.env.SESSION_MAX_HOURS || "48",
	CREATE_KEY: process.env.CREATE_KEY || "",
	ACCESS: process.env.ACCESS || "",
	ADMIN_KEY: process.env.ADMIN_KEY || "",
	OWNER_EMAIL: process.env.OWNER_EMAIL || "",
	RESEND_API_KEY: process.env.RESEND_API_KEY || "",
	...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("OWNER_KEY_"))),
	REGISTRY: {idFromName: n => n, get: () => ({fetch: req => { if (!registry) { registry = new Registry({storage: storageFor(() => {})}, env); } return registry.fetch(req); }})},
	SESSIONS: {
		idFromName: name => name,
		get: name => ({
			fetch: req => {
				if (!objects.has(name)) {
					const sockets = new Set();
					const ctx = {
						storage: null,
						acceptWebSocket (ws) { sockets.add(ws); ws.object = obj; ws.onClose = () => { sockets.delete(ws); obj.webSocketClose(ws, 1000, ""); }; },
						getWebSockets () { return [...sockets].filter(s => !s.closed); },
						setWebSocketAutoResponse () {},
					};
					const obj = new GameSession(ctx, env);
					ctx.storage = storageFor(() => obj.alarm());
					objects.set(name, obj);
				}
				return objects.get(name).fetch(req);
			},
		}),
	},
};

const PORT = Number(process.env.PORT || 8787);
const server = http.createServer(async (req, res) => {
	try {
		const chunks = []; for await (const c of req) chunks.push(c);
		const body = ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : Buffer.concat(chunks);
		const r = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, {method: req.method, headers: req.headers, body}), env);
		const headers = Object.fromEntries(r.headers);
		res.writeHead(r.status, headers);
		res.end(Buffer.from(await r.arrayBuffer()));
	} catch (e) { res.writeHead(500); res.end(String(e.stack || e)); }
});
// WebSockets: the browser's socket is joined to the object's end of the pair
attach(server, async (nodeWs, req) => {
	const r = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, {headers: {upgrade: "websocket"}}), env);
	if (!r.upgraded) { nodeWs.send(await r.text()); nodeWs.close(); return; }
	const end = r.webSocket.server; const obj = end.object;
	end.peer = data => nodeWs.send(typeof data === "string" ? data : Buffer.from(data).toString());
	const prevClose = end.close.bind(end);
	end.close = () => { prevClose(); nodeWs.close(); };
	nodeWs.on("message", m => { if (m === "ping") { nodeWs.send("pong"); return; } obj.webSocketMessage(end, m); });
	nodeWs.on("close", () => { if (!end.closed) { end.closed = true; end.onClose?.(); } });
});
server.listen(PORT, () => console.log(`Behold session server (local) on http://localhost:${PORT}`));
