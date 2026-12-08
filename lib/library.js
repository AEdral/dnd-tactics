/* The DM's library: maps, dungeons and characters made in the app, one JSON file each in ./library/<kind>/,
 * plus the pictures uploaded for them in ./library/tokens/. */
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = path.resolve(process.env.LIBRARY_DIR || path.join(__dirname, "..", "library"));
const KINDS = new Set(["maps", "dungeons", "characters"]);
const okId = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const dirOf = kind => { if (!KINDS.has(kind)) throw new Error("Unknown library"); const d = path.join(DIR, kind); fs.mkdirSync(d, {recursive: true}); return d; };

function list (kind) {
	const d = dirOf(kind);
	return fs.readdirSync(d).filter(f => f.endsWith(".json")).map(f => { try { return JSON.parse(fs.readFileSync(path.join(d, f), "utf8")); } catch (e) { return null; } }).filter(Boolean)
		.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function get (kind, id) {
	if (!okId(id)) return null;
	const f = path.join(dirOf(kind), `${id}.json`);
	return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}
function put (kind, id, obj) {
	if (!okId(id)) throw new Error("Bad id");
	if (!obj || typeof obj !== "object") throw new Error("Bad data");
	obj.id = id;
	obj.updatedAt = obj.updatedAt || Date.now();
	fs.writeFileSync(path.join(dirOf(kind), `${id}.json`), JSON.stringify(obj));
	return obj;
}
function remove (kind, id) {
	if (!okId(id)) throw new Error("Bad id");
	const f = path.join(dirOf(kind), `${id}.json`);
	if (fs.existsSync(f)) fs.unlinkSync(f);
}

/** an uploaded picture (PNG / JPEG / WebP, checked by its bytes) → its URL */
function saveImage (buf, prefix) {
	const ext = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? ".png" : buf.slice(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? ".jpg" : buf.slice(8, 12).toString() === "WEBP" ? ".webp" : null;
	if (!ext) throw new Error("PNG, JPEG or WebP only");
	const d = path.join(DIR, "tokens"); fs.mkdirSync(d, {recursive: true});
	const name = `${String(prefix).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "img"}-${Date.now().toString(36)}${ext}`;
	fs.writeFileSync(path.join(d, name), buf);
	return `/libtokens/${name}`;
}
function imageFile (p) {
	const f = path.normalize(path.join(DIR, "tokens", path.basename(p)));
	return fs.existsSync(f) ? f : null;
}

/** the examples of ./examples (a campaign with its fights, maps, heroes and NPCs) copied into the library:
 *  when the library is empty (first start), or on request ("Restore the examples": the example files are rewritten) */
const EXAMPLES = path.join(__dirname, "..", "examples");
function seedExamples ({force = false} = {}) {
	// files copied once are remembered: an example the DM deleted does not come back at the next start
	const seenFile = path.join(DIR, ".seeded.json");
	let seen = [];
	try { seen = JSON.parse(fs.readFileSync(seenFile, "utf8")); } catch (e) { seen = []; }
	let n = 0;
	for (const kind of KINDS) {
		const src = path.join(EXAMPLES, kind);
		if (!fs.existsSync(src)) continue;
		for (const f of fs.readdirSync(src).filter(x => x.endsWith(".json"))) {
			const dst = path.join(dirOf(kind), f);
			const key = `${kind}/${f}`;
			if (!force && (fs.existsSync(dst) || seen.includes(key))) { if (!seen.includes(key)) seen.push(key); continue; }
			const o = JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
			o.updatedAt = Date.now();
			fs.writeFileSync(dst, JSON.stringify(o)); n++;
			if (!seen.includes(key)) seen.push(key);
		}
	}
	try { fs.mkdirSync(DIR, {recursive: true}); fs.writeFileSync(seenFile, JSON.stringify(seen)); } catch (e) { /* read-only library */ }
	return n;
}
const isEmpty = () => [...KINDS].every(k => !fs.existsSync(path.join(DIR, k)) || !fs.readdirSync(path.join(DIR, k)).some(f => f.endsWith(".json")));

module.exports = {list, get, put, remove, saveImage, imageFile, okId, DIR, seedExamples, isEmpty};
