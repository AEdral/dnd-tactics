/* DM login: one password for the Dungeon Master of this server, chosen the first time ("Login as DM").
 * Stored as a scrypt hash in library/dm.json; sessions are random tokens in an HttpOnly cookie. Players never log in:
 * they join a campaign with its link. */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const FILE = path.join(__dirname, "..", "library", "dm.json");
const COOKIE = "dt_dm";
const DAYS = 30;

function read () { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { return {}; } }
function write (o) { fs.mkdirSync(path.dirname(FILE), {recursive: true}); fs.writeFileSync(FILE, JSON.stringify(o)); }
const hash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString("hex");

/** a password set with the DM_PASSWORD environment variable wins over the saved one */
const hasPassword = () => !!process.env.DM_PASSWORD || !!read().hash;
function setPassword (pw) {
	if (String(pw || "").length < 4) throw new Error("Choose at least 4 characters");
	const o = read(); o.salt = crypto.randomBytes(16).toString("hex"); o.hash = hash(pw, o.salt); o.sessions = {}; write(o);
}
function check (pw) {
	if (process.env.DM_PASSWORD) return crypto.timingSafeEqual(Buffer.from(hash(pw, "env")), Buffer.from(hash(process.env.DM_PASSWORD, "env")));
	const o = read(); if (!o.hash) return false;
	return crypto.timingSafeEqual(Buffer.from(hash(pw, o.salt)), Buffer.from(o.hash));
}
function newSession () {
	const o = read(); o.sessions = o.sessions || {};
	const now = Date.now();
	for (const [k, t] of Object.entries(o.sessions)) if (t < now) delete o.sessions[k];
	const tok = crypto.randomBytes(24).toString("hex");
	o.sessions[tok] = now + DAYS * 864e5; write(o);
	return tok;
}
const cookieOf = req => Object.fromEntries(String(req.headers.cookie || "").split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf("="); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
function isDm (req) {
	const tok = cookieOf(req)[COOKIE]; if (!tok) return false;
	const t = read().sessions?.[tok];
	return !!t && t > Date.now();
}
function endSession (req) { const tok = cookieOf(req)[COOKIE]; const o = read(); if (tok && o.sessions) { delete o.sessions[tok]; write(o); } }
const setCookie = tok => `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

module.exports = {hasPassword, setPassword, check, newSession, isDm, endSession, setCookie, clearCookie};
