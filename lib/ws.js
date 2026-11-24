/* Minimal WebSocket server (RFC 6455, text frames) on top of Node's http server: no dependencies. */
"use strict";
const crypto = require("crypto");
const {EventEmitter} = require("events");

class Socket extends EventEmitter {
	constructor (sock) {
		super();
		this.sock = sock; this.buf = Buffer.alloc(0); this.open = true; this.frags = [];
		sock.on("data", d => { this.buf = Buffer.concat([this.buf, d]); this.parse(); });
		sock.on("close", () => this.close());
		sock.on("error", () => this.close());
	}
	parse () {
		while (this.buf.length >= 2) {
			const b0 = this.buf[0]; const b1 = this.buf[1];
			const op = b0 & 15; const fin = !!(b0 & 128); const masked = !!(b1 & 128);
			let len = b1 & 127; let off = 2;
			if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
			else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
			const need = off + (masked ? 4 : 0) + len;
			if (this.buf.length < need) return;
			const mask = masked ? this.buf.subarray(off, off + 4) : null;
			const data = Buffer.from(this.buf.subarray(off + (masked ? 4 : 0), need));
			if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
			this.buf = this.buf.subarray(need);
			if (op === 8) { this.close(); return; }
			if (op === 9) { this.frame(10, data); continue; }
			if (op === 10) continue;
			if (op === 1 || op === 0) {
				this.frags.push(data);
				if (fin) { const msg = Buffer.concat(this.frags).toString("utf8"); this.frags = []; this.emit("message", msg); }
			}
		}
	}
	frame (op, data) {
		if (!this.open) return;
		const len = data.length;
		let head;
		if (len < 126) head = Buffer.from([128 | op, len]);
		else if (len < 65536) { head = Buffer.alloc(4); head[0] = 128 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
		else { head = Buffer.alloc(10); head[0] = 128 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
		try { this.sock.write(Buffer.concat([head, data])); } catch (e) { this.close(); }
	}
	send (obj) { this.frame(1, Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj), "utf8")); }
	close () { if (!this.open) return; this.open = false; try { this.sock.end(); } catch (e) { /* gone */ } this.emit("close"); }
}

function attach (server, onConnect) {
	server.on("upgrade", (req, sock) => {
		const key = req.headers["sec-websocket-key"];
		if (!key || req.headers.upgrade?.toLowerCase() !== "websocket") { sock.destroy(); return; }
		const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
		sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		sock.setNoDelay(true);
		const ws = new Socket(sock);
		const ping = setInterval(() => ws.frame(9, Buffer.alloc(0)), 25000);
		ws.on("close", () => clearInterval(ping));
		onConnect(ws, req);
	});
}

module.exports = {attach};
