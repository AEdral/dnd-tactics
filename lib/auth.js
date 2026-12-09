/* Dungeon Master accounts: a user name and a password each, made with "Create a DM account" on the start page.
 * The e-mail (optional) is the one used to ask for access to a session server (online play).
 * Stored in library/accounts.json (passwords as scrypt hashes); sessions are random tokens in an HttpOnly cookie.
 * Each DM sees their own campaigns and maps plus the shared ones (the examples); characters are shared by everybody.
 * Players never log in: they join a campaign with its invite link.
 * DM_SIGNUP=off (environment) closes the sign-up once the first account exists. */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DIR = require("./library").DIR;
const FILE = path.join(DIR, "accounts.json");
const OLD = path.join(DIR, "dm.json");           // v0.12–0.14: one password for the whole server
const COOKIE = "dt_dm";
const DAYS = 30;

const hash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString("hex");
function read () {
	let o;
	try { o = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { o = {users: {}, sessions: {}}; }
	o.users ||= {}; o.sessions ||= {};
	// the old single DM password becomes the account "dm" (same password)
	if (!Object.keys(o.users).length && fs.existsSync(OLD)) {
		try { const d = JSON.parse(fs.readFileSync(OLD, "utf8")); if (d.hash) { o.users.dm = {salt: d.salt, hash: d.hash, created: Date.now()}; write(o); } } catch (e) { /* ignore */ }
	}
	return o;
}
function write (o) { fs.mkdirSync(DIR, {recursive: true}); fs.writeFileSync(FILE, JSON.stringify(o)); }

const norm = u => String(u || "").trim().toLowerCase();
const okName = u => /^[a-z0-9][a-z0-9_.-]{2,23}$/.test(u);
const count = () => Object.keys(read().users).length;
const signupOpen = () => count() === 0 || !/^(off|no|false|0|closed)$/i.test(process.env.DM_SIGNUP || "");

function checkPassword (pw) { if (String(pw || "").length < 6) throw new Error("The password needs at least 6 characters"); }
const okEmail = e => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
function register (user, pw, email = "") {
	const u = norm(user);
	if (!signupOpen()) throw new Error("New DM accounts are closed on this server");
	if (!okName(u)) throw new Error("User name: 3–24 letters, digits, . _ or -");
	checkPassword(pw);
	email = String(email || "").trim();
	if (!okEmail(email)) throw new Error("That e-mail address doesn't look right");
	const o = read();
	if (o.users[u]) throw new Error("That user name is taken");
	const salt = crypto.randomBytes(16).toString("hex");
	o.users[u] = {salt, hash: hash(pw, salt), email, created: Date.now()}; write(o);
	return u;
}
function check (user, pw) {
	const a = read().users[norm(user)];
	const h = hash(pw || "", a ? a.salt : "x");
	return !!a && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(a.hash));
}
function setPassword (user, pw) {
	checkPassword(pw);
	const o = read(); const a = o.users[norm(user)]; if (!a) throw new Error("No such account");
	a.salt = crypto.randomBytes(16).toString("hex"); a.hash = hash(pw, a.salt);
	for (const [k, s] of Object.entries(o.sessions)) if (s.user === norm(user)) delete o.sessions[k];   // logs out the other devices
	write(o);
}
/** the account's e-mail: the address used when this DM asks for access to a session server */
const emailOf = user => read().users[norm(user)]?.email || "";
function setEmail (user, email) {
	email = String(email || "").trim(); if (!okEmail(email)) throw new Error("That e-mail address doesn't look right");
	const o = read(); const a = o.users[norm(user)]; if (!a) throw new Error("No such account"); a.email = email; write(o);
}
function newSession (user) {
	const o = read(); const now = Date.now();
	for (const [k, s] of Object.entries(o.sessions)) if (!s || s.exp < now) delete o.sessions[k];
	const tok = crypto.randomBytes(24).toString("hex");
	o.sessions[tok] = {user: norm(user), exp: now + DAYS * 864e5}; write(o);
	return tok;
}
const cookieOf = req => Object.fromEntries(String(req.headers.cookie || "").split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf("="); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
/** the DM logged in with this request, or null */
function userOf (req) {
	const tok = cookieOf(req)[COOKIE]; if (!tok) return null;
	const o = read(); const s = o.sessions[tok];
	return s && s.exp > Date.now() && o.users[s.user] ? s.user : null;
}
function endSession (req) { const tok = cookieOf(req)[COOKIE]; const o = read(); if (tok && o.sessions[tok]) { delete o.sessions[tok]; write(o); } }
const setCookie = tok => `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

module.exports = {register, emailOf, setEmail, check, setPassword, newSession, userOf, endSession, setCookie, clearCookie, count, signupOpen, norm};
