/* D&D Tactics: the extension's storage API, backed by the game server's library (./library/characters) instead of
 * chrome.storage / Google Drive. Same functions as src/store.js of the 5etools Characters extension. */
(function () {
	const CS = globalThis.CS5E;
	const ls = {get: k => { try { return JSON.parse(localStorage.getItem(`cs5e:${k}`) || "null"); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(`cs5e:${k}`, JSON.stringify(v)); } catch (e) { /* full */ } }};
	const clean = c => { const o = CS.clone(c); delete o._dirty; delete o._syncDirty; delete o._driveId; delete o._driveModified; return o; };
	let cache = null;
	const S = (CS.store = {
		auth: {signedIn: false, user: null},
		listeners: new Set(),
		onChange (fn) { S.listeners.add(fn); return () => S.listeners.delete(fn); },
		emit (what) { for (const fn of S.listeners) { try { fn(what); } catch (e) { console.error(e); } } },
		async getSettings () { return {edition: "classic", hoverDelay: true, roll20: false, cloud: "server", ...(ls.get("settings") || {})}; },
		async setSettings (s) { ls.set("settings", s); },
		async getUi () { return ls.get("ui") || {}; },
		async setUi (v) { ls.set("ui", v); },
		async authStatus () { return S.auth; },
		async signIn () { throw new Error("Not available here"); },
		async signOut () { return S.auth; },
		redirectUrl: async () => "",
		roll20: async () => ({sent: false}),
		notifySettings: async () => null,
		cloud: () => "server",
		async all () {
			if (!cache) { const list = await fetch("/api/lib/characters").then(r => r.json()); cache = Object.fromEntries(list.map(c => [c.id, c])); }
			return cache;
		},
		async list () { return Object.values(await S.all()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); },
		async getLocal (id) { return (await S.all())[id] || null; },
		async saveLocal (char) {
			const c = clean(char);
			const r = await fetch(`/api/lib/characters/${encodeURIComponent(c.id)}`, {method: "PUT", body: JSON.stringify(c)});
			if (!r.ok) throw new Error("Could not save on the game server");
			(await S.all())[c.id] = c;
		},
		async save (char, {touch = true} = {}) { if (touch) char.updatedAt = Date.now(); await S.saveLocal(char); S.emit("saved"); return char; },
		async pushChrome () { return null; },
		async pushDrive () { return null; },
		async remove (char) { await fetch(`/api/lib/characters/${encodeURIComponent(char.id)}`, {method: "DELETE"}); delete (await S.all())[char.id]; },
		async sync () { cache = null; S.emit("list"); return {pulled: 0, pushed: 0}; },
		syncUsage: null, syncError: null,
	});
})();
