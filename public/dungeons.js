/* Dungeon board: the party with its status (hit points, spent slots, hit dice… kept from fight to fight), the fights in
 * order (drag to reorder, ▷ to play one), the NPC folder, and the managers of characters, maps and fights. */
(function () {
	const {h, $, fill, uid, api, toast, nav, pickFile} = UI;
	$("#nav").replaceWith(nav("Dungeons"));

	let dungeons = []; let maps = []; let chars = []; let bestiary = null;
	let dg = null;
	const SZ = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};
	const SIZE_NAME = {T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan"};
	const here = () => `/dungeons.html?dungeon=${encodeURIComponent(dg.id)}`;
	const mapOf = f => f && maps.find(m => m.id === f.mapId);
	const charOf = id => chars.find(c => c.id === id);
	const npcOf = id => (dg?.npcs || []).find(n => n.id === id);
	const loadBestiary = async () => bestiary || (bestiary = await fetch("/api/monsters").then(r => r.json()).catch(() => []));
	const infoOf = (name, source) => bestiary?.find(b => b.name === name && b.source === source);

	/* ---------------- saving ---------------- */

	let saveT = null;
	function saveSoon () {
		setSaved("Saving…");
		clearTimeout(saveT);
		saveT = setTimeout(async () => {
			try { const r = await api.put("dungeons", dg); dg.status = r.status || dg.status; setSaved("Saved"); } catch (e) { setSaved("Not saved!"); toast(e.message); }
		}, 500);
	}
	function setSaved (t) { const el = $("#saved"); if (el) el.textContent = t; }

	/* ---------------- pictures: maps and tokens ---------------- */

	const layers = new Map();
	async function layerOf (m) {
		const key = `${m.id}:${m.updatedAt}`;
		if (!layers.has(key)) layers.set(key, (async () => DTMap.build(m, {theme: m.theme, propImgs: await DTMap.loadProps(m), grid: false, T: 32}))());
		return layers.get(key);
	}
	const tokens = new Map(); // key → Promise<{img, scale}|null>
	function tokenOf (e) {
		const npc = e.npc && npcOf(e.npc);
		const url = npc?.token || e.token;
		const key = url || `${e.monster}|${e.source}`;
		if (!tokens.has(key)) tokens.set(key, (async () => {
			let t = url ? {url, scale: null} : null;
			if (!t) {
				const info = infoOf(e.monster, e.source);
				t = await fetch(`/api/tokenfor?name=${encodeURIComponent(e.monster)}&type=${encodeURIComponent(info?.type || "")}&size=${info?.size || e.size || "M"}`).then(r => r.json()).catch(() => null);
			}
			if (!t) return null;
			const img = await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = t.url; });
			return img ? {img, scale: t.scale} : null;
		})());
		return tokens.get(key);
	}
	const sizeOf = e => SZ[(e.npc && npcOf(e.npc)?.size) || infoOf(e.monster, e.source)?.size || e.size || "M"] || 1;
	async function drawCreatures (g, f, ox, oy, s) {
		for (const e of f.enemies || []) {
			const n = sizeOf(e); const cx = ox + (e.x + n / 2) * s; const cy = oy + (e.y + n / 2) * s;
			const t = await tokenOf(e);
			if (t) { const R = s * (t.scale || n) / 2; g.drawImage(t.img, cx - R, cy - R, 2 * R, 2 * R); }
			else { g.fillStyle = e.side === "neutral" ? "#8a8a8a" : "#b33a2e"; g.beginPath(); g.arc(cx, cy, Math.max(2, s * n * .42), 0, 7); g.fill(); }
		}
	}
	/** small picture of a fight: its map and creatures */
	async function preview (cv, f) {
		const m = mapOf(f); const g = cv.getContext("2d");
		g.fillStyle = "#0d0b09"; g.fillRect(0, 0, cv.width, cv.height);
		if (!m) { g.fillStyle = "#a8977c"; g.font = "13px sans-serif"; g.fillText("Map missing", 12, 22); return; }
		const s = Math.min(cv.width / m.w, cv.height / m.h); const ox = (cv.width - m.w * s) / 2; const oy = (cv.height - m.h * s) / 2;
		g.drawImage(await layerOf(m), ox, oy, m.w * s, m.h * s);
		g.fillStyle = "rgba(79,143,214,.8)"; for (const [x, y] of m.partySpawns || []) g.fillRect(ox + x * s + s * .2, oy + y * s + s * .2, s * .6, s * .6);
		await drawCreatures(g, f, ox, oy, s);
	}

	/* ---------------- list of dungeons ---------------- */

	async function loadAll () {
		[dungeons, maps, chars] = await Promise.all([api.list("dungeons"), api.list("maps"), api.list("characters")]);
		loadBestiary();
	}
	function renderList () {
		dg = null; history.replaceState(null, "", "/dungeons.html");
		fill($("#page"),
			h("div", {class: "dlist"},
				h("h2", null, "Dungeons"),
				h("div", {class: "dlist__grid"},
					dungeons.map(d => h("div", {class: "dcard", on: {click: () => openBoard(d.id)}},
						h("div", {class: "dcard__name"}, d.name || "Untitled"),
						h("div", {class: "small muted"}, `${(d.fights || []).length} fights · ${(d.party || []).length} heroes · ${(d.npcs || []).length} NPCs`),
						h("div", {class: "dcard__party"}, (d.party || []).map(charOf).filter(Boolean).map(c => avatar(c, 30))),
						h("button", {class: "btn btn--sm dcard__del", title: "Delete", on: {click: async ev => { ev.stopPropagation(); if (!confirm(`Delete the dungeon “${d.name}”?`)) return; await api.del("dungeons", d.id); dungeons = await api.list("dungeons"); renderList(); }}}, "✕"))),
					h("div", {class: "dcard dcard--new"},
						h("div", {class: "dcard__name"}, "New dungeon"),
						h("input", {id: "ndName", placeholder: "Name", value: ""}),
						h("button", {class: "btn btn--primary", on: {click: async () => {
							const d = {id: uid(), name: $("#ndName").value.trim() || "New dungeon", description: "", party: [], fights: [], npcs: []};
							await api.put("dungeons", d); dungeons = await api.list("dungeons"); openBoard(d.id);
						}}}, "Create")))));
	}

	/* ---------------- the board ---------------- */

	async function openBoard (id) {
		const d = await api.get("dungeons", id);
		if (!d) { toast("Dungeon not found"); return renderList(); }
		dg = d; dg.fights = dg.fights || []; dg.party = dg.party || []; dg.npcs = dg.npcs || []; dg.status = dg.status || {};
		history.replaceState(null, "", here());
		renderBoard();
		loadBestiary().then(() => { if (dg?.id === d.id && !fm.active) renderFights(); });
	}
	const avatar = (c, size = 40) => c?.token || c?.portrait ? h("img", {class: "avatar", src: c.token || c.portrait, style: {width: `${size}px`, height: `${size}px`}})
		: h("div", {class: "avatar avatar--ph", style: {width: `${size}px`, height: `${size}px`}}, (c?.name || "?")[0]);

	function renderBoard () {
		fill($("#page"),
			h("div", {class: "board"},
				h("header", {class: "board__head"},
					h("input", {class: "board__title", value: dg.name || "", title: "Dungeon name", on: {input: e => { dg.name = e.target.value; saveSoon(); }}}),
					h("span", {id: "saved", class: "small muted"}),
					h("button", {class: "btn btn--sm", title: "The link players open to join this campaign with their hero", on: {click: copyLink}}, "Player link"),
					h("button", {class: "btn btn--sm", title: "A new player link: the old one stops working and the players in the game are sent out", on: {click: newLink}}, "↻ New link"),
					h("div", {id: "status", class: "status"}),
					h("button", {class: "btn board__exit", title: "Back to the dungeons", on: {click: async () => { await loadAll(); renderList(); }}}, h("span", {class: "board__exit-ico"}, "⎋"), "Exit")),
				h("div", {id: "guide"}),
				h("div", {class: "board__body"},
					h("section", {class: "board__fights"},
						h("div", {class: "board__h"}, h("h3", null, "Fights"), h("span", {class: "small muted"}, "Levels from top to bottom · drag ⋮⋮ to move a fight, also to another level · ▷ plays it with the party as it is now")),
						h("div", {id: "fights", class: "fights"})),
					h("aside", {class: "board__npcs"},
						h("div", {class: "board__h"}, h("h3", null, "NPC folder"), h("button", {class: "btn btn--sm", on: {click: () => npcEditor(null)}}, "+ New")),
						h("div", {id: "npcs"}))),
				h("footer", {class: "board__managers"},
					h("button", {class: "mgr", on: {click: charManager}}, h("b", null, "Character manager"), h("small", null, "the party: list, create, edit, delete")),
					h("button", {class: "mgr", on: {click: mapManager}}, h("b", null, "Maps manager"), h("small", null, "list, create, edit, delete")),
					h("button", {class: "mgr", on: {click: () => fightManager(0)}}, h("b", null, "Fight manager"), h("small", null, "creatures on each map: list, create, edit, delete")))));
		renderStatus(); renderFights(); renderNpcs(); renderOnline(); renderGuide();
	}
	const renderGuide = () => { const el = $("#guide"); if (el) fill(el, guide()); };

	/** the first steps, until the campaign is ready to play */
	function guide () {
		const steps = [
			{ok: dg.party.length > 0, text: "Choose the heroes", sub: "ready-made heroes, your characters, or let the players bring theirs with the link", act: charManager},
			{ok: dg.fights.length > 0, text: "Add a fight", sub: "pick a map and how hard it is: the creatures are chosen and placed for you", act: () => addFight(1)},
			{ok: dg.fights.some(f => f.enemies.length), text: "Check the creatures", sub: "move them on the map, swap them, add your NPCs", act: () => fightManager(0)},
			{ok: false, text: "Send the link and play", sub: "Player link above, then ▷ on a fight", act: copyLink},
		];
		if (steps[0].ok && steps[1].ok && steps[2].ok) return null;
		return h("div", {class: "guide"}, h("b", null, "Getting started"), steps.map((s0, i) => h("button", {class: `guide__s ${s0.ok ? "guide__s--ok" : ""}`, on: {click: s0.act}},
			h("span", {class: "guide__n"}, s0.ok ? "✓" : i + 1), h("span", null, h("b", null, s0.text), h("small", null, s0.sub)))));
	}

	/* ---- playing online (session server on Cloudflare) ---- */

	function renderOnline () {
		const old = $("#onlineBar"); if (old) old.remove();
		const s = dg.online; if (!s) return;
		const bar = h("div", {id: "onlineBar", class: "onbar"},
			h("span", {class: "onbar__dot"}), h("b", null, "Online session"), h("span", {class: "small muted"}, s.title || ""),
			h("button", {class: "btn btn--sm btn--primary", on: {click: () => { location.href = DTOnline.gameUrl(s, dg.id); }}}, "Open the game"),
			h("button", {class: "btn btn--sm", on: {click: async () => { const url = await DTOnline.playerLink(s); try { await navigator.clipboard.writeText(url); toast("Online player link copied"); } catch (e) { prompt("Online player link:", url); } }}}, "Player link"),
			h("button", {class: "btn btn--sm", title: "The old link stops working; the players in the game are sent out", on: {click: async () => {
				if (!confirm("Make a new online player link? The old one stops working and the players in the game are sent out.")) return;
				try { await DTOnline.newInvite(s, dg.id); const url = await DTOnline.playerLink(s); try { await navigator.clipboard.writeText(url); toast("New link copied"); } catch (e) { prompt("New online player link:", url); } } catch (e) { toast(e.message); }
			}}}, "↻ New link"),
			h("button", {class: "btn btn--sm", on: {click: async () => {
				if (!confirm("End the online session? The party's status is saved into the campaign, then the session is deleted from the server.")) return;
				try { await DTOnline.end(s, dg.id); } catch (e) { toast(e.message); }
				dg.online = null; await reloadStatus(); renderOnline(); toast("Online session ended");
			}}}, "End"));
		$(".board__head").after(bar);
		// a session the server deleted (unused for hours): forget it
		DTOnline.alive(s).then(ok => { if (!ok && dg.online === s) { fetch("/api/online/attach", {method: "POST", body: JSON.stringify({dungeon: dg.id, session: null})}); dg.online = null; renderOnline(); toast("The online session had expired"); } });
	}
	async function reloadStatus () {
		const d = await api.get("dungeons", dg.id); if (d) { dg.status = d.status || {}; dg.done = d.done || []; dg.online = d.online || null; }
		renderStatus(); renderFights();
	}
	async function playOnline (i) {
		const f = dg.fights[i];
		if (!f.enemies.length && !confirm("This fight has no creatures. Play it anyway?")) return;
		if (dg.online && !confirm("An online session is already open for this campaign. Start this fight in a new session? (The open one stays until you end it.)")) return;
		clearTimeout(saveT); await api.put("dungeons", dg);
		const box = h("div", {class: "mbox mbox--sm"}, h("div", {class: "mbox__head"}, h("h3", null, "Playing online")), h("p", {id: "onProg"}, "…"));
		const m = $("#modal"); fill(m, box); m.classList.remove("hidden");
		try {
			const s = await DTOnline.start(dg.id, f.id, t => { const p = $("#onProg"); if (p) p.textContent = t; });
			try { localStorage.setItem(`dm:online:${s.id}`, s.dmKey); } catch (e) { /* private mode */ }
			location.href = DTOnline.gameUrl(s, dg.id);
		} catch (e) {
			fill(box, h("div", {class: "mbox__head"}, h("h3", null, "Playing online")), h("p", null, e.message),
				h("div", {class: "btnrow"}, h("a", {class: "btn btn--primary", href: "/dm.html#online"}, "Online play settings"), h("button", {class: "btn", on: {click: closeModal}}, "Close")));
		}
	}

	/* ---- party status ---- */

	function renderStatus () {
		const box = $("#status"); if (!box) return;
		const party = dg.party.map(charOf).filter(Boolean);
		fill(box,
			party.length ? party.map(c => {
				const s = dg.status[c.id];
				const hp = s ? s.hp : null; const max = s ? s.maxHp : null;
				const pct = s ? Math.max(0, hp) / max : 1;
				const hd = s?.hitDice?.length ? s.hitDice.reduce((a, d) => a + d.max - d.used, 0) + "/" + s.hitDice.reduce((a, d) => a + d.max, 0) : null;
				return h("button", {class: `pg ${s?.dead ? "pg--dead" : hp != null && hp <= 0 ? "pg--down" : ""}`, title: "Status of this hero", on: {click: () => statusCard(c)}},
					avatar(c, 34),
					h("span", {class: "pg__txt"}, h("b", null, c.name || "Unnamed"),
						h("span", {class: "pg__bar"}, h("span", {style: {width: `${pct * 100}%`, background: pct > .5 ? "#4caf50" : pct > .25 ? "#d7a548" : "#c0392b"}})),
						h("small", null, s ? `${s.dead ? "dead" : `${hp}/${max} HP`}${s.temp ? ` +${s.temp}` : ""}${hd ? ` · HD ${hd}` : ""}` : "fresh")));
			}) : h("span", {class: "small muted"}, "No party yet: open the Character manager."),
			h("span", {class: "status__rest"},
				dg.resting === "short" ? h("span", {class: "small", style: "color:var(--gold)"}, "Short rest: click a hero to spend hit dice") : null,
				h("button", {class: "btn btn--sm", disabled: dg.resting === "short", title: "Short rest (1 hour): pact slots, Second Wind, Favored by the Gods come back; heroes can spend hit dice", on: {click: () => rest("short")}}, "Short rest"),
				h("button", {class: "btn btn--sm", title: "Long rest (8 hours): everything back, half of the hit dice", on: {click: () => rest("long")}}, "Long rest"),
				dg.resting ? h("button", {class: "btn btn--sm", on: {click: () => rest("end")}}, "End rest") : null));
	}
	async function boardCall (what, body) {
		const r = await fetch(`/api/dungeon/${dg.id}/${what}`, {method: "POST", body: JSON.stringify(body || {})});
		if (!r.ok) { toast(await r.text()); return null; }
		const j = await r.json(); dg.status = j.status || {}; dg.resting = j.resting; renderStatus(); return j;
	}
	async function rest (kind) {
		if (kind === "long" && !confirm("Long rest (8 hours) for the whole party? Hit points, spell slots and abilities come back, and half of the hit dice.")) return;
		await boardCall("rest", {kind});
		if (kind !== "end") toast(kind === "long" ? "Long rest taken" : "Short rest: pact slots, Second Wind and similar are back");
	}
	function statusCard (c) {
		const s = dg.status[c.id];
		const slots = s ? Object.entries(s.slots || {}).filter(([, v]) => v.max) : [];
		modal(h("div", {class: "mbox mbox--sm"},
			h("div", {class: "mbox__head"}, avatar(c, 48), h("h3", null, c.name), h("button", {class: "btn btn--sm", on: {click: closeModal}}, "✕")),
			!s ? h("p", null, "Not hurt and nothing spent: this hero starts the next fight fresh.") : [
				h("div", null, h("b", null, "Hit points: "), s.dead ? "dead" : `${s.hp} / ${s.maxHp}${s.temp ? ` (+${s.temp} temporary)` : ""}`),
				slots.length ? h("div", null, h("b", null, "Spell slots: "), slots.map(([k, v]) => `${k === "pact" ? `pact (level ${v.level})` : `level ${k}`} ${v.max - v.used}/${v.max}`).join(" · ")) : null,
				s.sorcery ? h("div", null, h("b", null, "Sorcery points: "), `${s.sorcery.max - (s.sorcery.used || 0)}/${s.sorcery.max}`) : null,
				s.hitDice?.length ? h("div", null, h("b", null, "Hit dice: "), s.hitDice.map(d => `d${d.faces} ${d.max - d.used}/${d.max}`).join(" · "),
					dg.resting === "short" && !s.dead ? h("div", {class: "btnrow"}, s.hitDice.filter(d => d.used < d.max).map(d => h("button", {class: "btn btn--sm", disabled: s.hp >= s.maxHp, on: {click: async () => {
						const r = await boardCall("hitdie", {charId: c.id, faces: d.faces});
						if (r) toast(`d${d.faces}: ${r.roll} ${s.conMod >= 0 ? "+" : "−"} ${Math.abs(s.conMod)} → +${r.gain} HP`);
						statusCard(c);
					}}}, `Spend d${d.faces}`))) : h("div", {class: "small muted"}, "Hit dice are spent during a short rest.")) : null,
				h("div", {class: "small muted", style: "margin-top:8px"}, `Last saved ${new Date(s.at).toLocaleString()}`),
				h("button", {class: "btn btn--sm", style: "margin-top:8px", title: "Forget the damage and the resources spent", on: {click: async () => { if (confirm(`Reset ${c.name} to full (as a fresh hero)?`)) { await boardCall("status", {charId: c.id}); closeModal(); } }}}, "Reset to fresh")]));
	}

	/* ---- fights ---- */

	/* ---- fights, by level: the fights of a level can be played in any order (or only some of them), then the next level ---- */

	/** every fight has a level (older dungeons: one fight per level, in their order); the fights stay sorted by level */
	function normLevels () {
		if (dg.fights.length && dg.fights.every(f => !f.level)) dg.fights.forEach((f, i) => { f.level = i + 1; });
		for (const f of dg.fights) f.level = Math.max(1, Math.round(f.level || 1));
		dg.fights.sort((x, y) => x.level - y.level); // stable: the order inside a level stays
		dg.levels = Math.max(dg.levels || 1, ...dg.fights.map(f => f.level), 1);
		dg.levelNames = dg.levelNames || {};
		dg.done = dg.done || [];
	}
	/** the first level that still has fights not won: where the party is */
	const currentLevel = () => { for (let l = 1; l <= dg.levels; l++) if (dg.fights.some(f => f.level === l && !dg.done.includes(f.id))) return l; return null; };
	/* ---- difficulty (DMG 2014) and the guided new fight ---- */
	const levelOf = c => (c?.classes || []).reduce((a, x) => a + (Number(x.level) || 0), 0) || 1;
	const fightParty = f => { const all = dg.party.map(charOf).filter(Boolean); return f?.party?.length ? all.filter(c => f.party.includes(c.id)) : all; };
	const crOfEnemy = e => { const n = e.npc ? npcOf(e.npc) : null; const b = infoOf(n ? n.monster : e.monster, n ? n.source : e.source) || bestiary?.find(m => m.name === (n ? n.monster : e.monster)); return b?.cr; };
	function fightDifficulty (f) {
		if (!bestiary || !window.DTEnc) return null;
		const crs = f.enemies.filter(e => (e.side || "enemy") === "enemy").map(crOfEnemy).filter(c => c != null);
		return DTEnc.difficulty(crs, fightParty(f).map(levelOf));
	}
	const DIFF_COL = {trivial: "#7a7a7a", easy: "#4caf50", medium: "#d7a548", hard: "#e07b39", deadly: "#c0392b"};
	const diffBadge = d => d ? h("span", {class: "diffb", style: {background: DIFF_COL[d.label]}, title: `${d.adj} adjusted XP (${d.base} XP) · the party's thresholds: easy ${d.th[0]}, medium ${d.th[1]}, hard ${d.th[2]}, deadly ${d.th[3]}`}, d.label) : null;

	/** a new fight, step by step: the map, how hard, which creatures; the creatures are chosen and placed by themselves */
	async function addFight (level) {
		await loadBestiary();
		const party = dg.party.map(charOf).filter(Boolean);
		const st = {mapId: maps[0]?.id || null, diff: "medium", theme: "goblins", group: [], name: ""};
		const back = encodeURIComponent(here());
		const draw = () => {
			const m = maps.find(x => x.id === st.mapId);
			const levels = party.map(levelOf);
			const d = st.group.length && levels.length ? DTEnc.difficulty(st.group.map(x => x.cr), levels) : null;
			const counts = {}; for (const x of st.group) counts[x.name] = (counts[x.name] || 0) + 1;
			modal(h("div", {class: "mbox wiz"},
				h("div", {class: "mbox__head"}, h("h3", null, `New fight · level ${level}`), h("button", {class: "btn btn--sm", on: {click: closeModal}}, "✕")),
				h("div", {class: "wiz__step"}, h("span", {class: "wiz__n"}, "1"), h("b", null, "Where"), h("span", {class: "small muted"}, " — pick a map")),
				maps.length ? h("div", {class: "wiz__maps"}, maps.map(mm => {
					const cv = h("canvas", {width: 150, height: 96});
					layerOf(mm).then(l => { const g = cv.getContext("2d"); const s = Math.min(150 / mm.w, 96 / mm.h); g.drawImage(l, (150 - mm.w * s) / 2, (96 - mm.h * s) / 2, mm.w * s, mm.h * s); });
					return h("button", {class: `wiz__map ${mm.id === st.mapId ? "on" : ""}`, on: {click: () => { st.mapId = mm.id; draw(); }}}, cv, h("small", null, mm.name));
				}), h("a", {class: "wiz__map wiz__map--new", href: `/maps.html?new=1&back=${back}`}, h("b", null, "+"), h("small", null, "Draw a new map")))
					: h("p", null, "No maps yet. ", h("a", {href: `/maps.html?new=1&back=${back}`}, "Draw the first one"), " (the map editor can make one for you)."),
				h("div", {class: "wiz__step"}, h("span", {class: "wiz__n"}, "2"), h("b", null, "How hard"),
					h("span", {class: "small muted"}, party.length ? ` — for ${party.map(c => `${c.name} (${levelOf(c)})`).join(", ")}` : " — add heroes to the party to measure it")),
				h("div", {class: "seg"}, DTEnc.LEVELS.map(l => h("button", {class: `seg__b ${st.diff === l ? "on" : ""}`, style: st.diff === l ? {background: DIFF_COL[l]} : null, on: {click: () => { st.diff = l; st.group = []; draw(); }}}, l))),
				h("div", {class: "wiz__step"}, h("span", {class: "wiz__n"}, "3"), h("b", null, "Who"), h("span", {class: "small muted"}, " — a group of creatures")),
				h("div", {class: "chips"}, Object.entries(DTEnc.THEMES).map(([k, t]) => h("button", {class: `chip ${st.theme === k ? "chip--on" : ""}`, on: {click: () => { st.theme = k; st.group = []; draw(); }}}, t.name))),
				h("div", {class: "wiz__gen"},
					h("button", {class: "btn", disabled: !party.length, title: party.length ? "" : "Add heroes to the party first", on: {click: () => { st.group = DTEnc.generate(bestiary, levels, st.diff, st.theme); if (!st.group.length) toast("No creature of this kind fits this party"); draw(); }}}, st.group.length ? "↻ Another group" : "Choose the creatures"),
					st.group.length ? h("span", null, Object.entries(counts).map(([n, k]) => `${k > 1 ? `${k}× ` : ""}${n}`).join(", "), " ", diffBadge(d)) : h("span", {class: "small muted"}, "or leave it empty and place them yourself")),
				h("label", {class: "field"}, "Name of the fight", h("input", {value: st.name, placeholder: `Fight ${dg.fights.length + 1}`, on: {input: e => { st.name = e.target.value; }}})),
				h("div", {class: "btnrow"},
					h("button", {class: "btn btn--primary", disabled: !m, on: {click: () => {
						const f = {id: uid(), name: st.name.trim() || `Fight ${dg.fights.length + 1}`, mapId: m.id, light: "map", level, enemies: st.group.length ? DTEnc.place(m, st.group) : []};
						if (st.group.length) f.description = `${d?.label || ""} fight: ${Object.entries(counts).map(([n, k]) => `${k > 1 ? `${k}× ` : ""}${n}`).join(", ")}`;
						dg.fights.push(f); normLevels(); saveSoon();
						fightManager(dg.fights.indexOf(f));
					}}}, st.group.length ? "Create and check the positions" : "Create and place the creatures"),
					h("button", {class: "btn", on: {click: closeModal}}, "Cancel"))));
		};
		draw();
	}

	function renderFights () {
		const box = $("#fights"); if (!box) return;
		normLevels();
		const party = dg.party.map(charOf).filter(Boolean);
		const cur = currentLevel();
		let drag = null; let grab = false;
		const clearMarks = () => box.querySelectorAll(".fcard--over, .lane--over").forEach(x => x.classList.remove("fcard--over", "fcard--after", "lane--over"));
		/** moves the dragged fight to a level, before another fight of it (or at its end) */
		const moveTo = (level, before) => {
			const f = dg.fights.find(x => x.id === drag); if (!f) return;
			dg.fights.splice(dg.fights.indexOf(f), 1); f.level = level;
			const j = before ? dg.fights.findIndex(x => x.id === before) : -1;
			if (j >= 0) dg.fights.splice(j, 0, f); else dg.fights.push(f);
			drag = null; normLevels(); saveSoon(); renderFights();
		};

		const card = f => {
			const i = dg.fights.indexOf(f);
			const done = dg.done.includes(f.id);
			const cv = h("canvas", {class: "fcard__prev", width: 260, height: 150});
			preview(cv, f);
			const counts = {}; for (const e of f.enemies) { const n = e.npc ? npcOf(e.npc)?.name || e.monster : e.monster; counts[n] = (counts[n] || 0) + 1; }
			const el = h("div", {class: `fcard ${done ? "fcard--done" : ""}`, draggable: "true"},
				h("div", {class: "fcard__top"},
					h("div", {class: "fcard__handle", title: "Drag to another place or level", on: {mousedown: () => { grab = true; }}}, "⋮⋮"),
					h("input", {class: "fcard__name", value: f.name || "", title: "Name of the fight", on: {input: e => { f.name = e.target.value; saveSoon(); }}}),
					h("button", {class: `fcard__done ${done ? "on" : ""}`, title: done ? "Won: click to mark it as not played" : "Mark as won (it is also marked by itself when the party wins it)", on: {click: () => {
						dg.done = done ? dg.done.filter(x => x !== f.id) : [...dg.done, f.id]; saveSoon(); renderFights();
					}}}, done ? "✓ won" : "✓")),
				h("div", {class: "fcard__pic"}, cv,
					h("button", {class: "fcard__play fcard__play--online", title: `Play “${f.name || "this fight"}” online (players connect from anywhere)`, on: {click: () => playOnline(i)}}, "Online"),
					h("button", {class: "fcard__play", title: `Play “${f.name || "this fight"}” on this server (players on your network)`, on: {click: () => play(i)}}, "▷")),
				h("div", {class: "small muted"}, `${mapOf(f)?.name || "missing map"} · ${(f.light || "map") === "map" ? (mapOf(f)?.light === "dark" ? "darkness" : "bright") : f.light === "dark" ? "darkness" : "bright"}`),
				h("div", {class: "small fcard__foes"}, diffBadge(fightDifficulty(f)), " ", Object.keys(counts).length ? Object.entries(counts).map(([n, k]) => `${k > 1 ? `${k}× ` : ""}${n}`).join(", ") : h("span", {class: "muted"}, "no creatures yet")),
				h("div", {class: "fcard__pgs"}, party.length ? party.map(c => {
					const on = !f.party?.length || f.party.includes(c.id);
					return h("button", {class: `pgchip ${on ? "pgchip--on" : ""}`, title: `${c.name}: ${on ? "takes part in this fight (click to leave out)" : "left out of this fight (click to add)"}`, on: {click: () => {
						const all = party.map(x => x.id);
						let cur2 = f.party?.length ? [...f.party] : [...all];
						cur2 = on ? cur2.filter(x => x !== c.id) : [...cur2, c.id];
						if (!cur2.length) { toast("At least one hero must take part"); return; }
						f.party = cur2.length === all.length ? [] : cur2;
						saveSoon(); renderFights();
					}}}, avatar(c, 20));
				}) : h("span", {class: "small muted"}, "no party")),
				h("div", {class: "btnrow"},
					h("button", {class: "btn btn--sm", on: {click: () => fightManager(i)}}, "Edit"),
					h("button", {class: "btn btn--sm", on: {click: () => { const c = JSON.parse(JSON.stringify(f)); c.id = uid(); c.name = `${f.name || "Fight"} (copy)`; dg.fights.splice(i + 1, 0, c); saveSoon(); renderFights(); }}}, "Duplicate"),
					// on phones (no drag & drop): move the fight to another level
					h("select", {class: "fcard__lvl", title: "Move to level", on: {change: e => { drag = f.id; moveTo(Number(e.target.value), null); }}},
						Array.from({length: dg.levels}, (_, k) => h("option", {value: k + 1, selected: (f.level || 1) === k + 1}, `Level ${k + 1}`))),
					h("button", {class: "btn btn--sm", on: {click: () => { if (confirm(`Delete “${f.name || "this fight"}”?`)) { dg.fights.splice(i, 1); dg.done = dg.done.filter(x => x !== f.id); saveSoon(); renderFights(); } }}}, "Delete")));
			el.addEventListener("dragstart", e => { if (!grab) { e.preventDefault(); return; } drag = f.id; el.classList.add("fcard--drag"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", f.id); });
			el.addEventListener("dragend", () => { grab = false; drag = null; el.classList.remove("fcard--drag"); clearMarks(); });
			el.addEventListener("dragover", e => {
				if (!drag) return; e.preventDefault(); e.stopPropagation();
				const r = el.getBoundingClientRect(); const after = e.clientX > r.left + r.width / 2;
				clearMarks(); el.classList.add("fcard--over"); el.classList.toggle("fcard--after", after);
			});
			el.addEventListener("drop", e => {
				e.preventDefault(); e.stopPropagation(); if (!drag) return;
				const r = el.getBoundingClientRect(); const after = e.clientX > r.left + r.width / 2;
				const same = dg.fights.filter(x => x.level === f.level && x.id !== drag);
				const next = after ? same[same.indexOf(f) + 1] : f;
				moveTo(f.level, next?.id || null);
			});
			return el;
		};

		const lanes = [];
		for (let l = 1; l <= dg.levels; l++) {
			const fs = dg.fights.filter(f => f.level === l);
			const won = fs.filter(f => dg.done.includes(f.id)).length;
			const lane = h("section", {class: `lane ${l === cur ? "lane--cur" : ""} ${fs.length && won === fs.length ? "lane--done" : ""}`},
				h("div", {class: "lane__head"},
					h("span", {class: "lane__num"}, `Level ${l}`),
					h("input", {class: "lane__name", value: dg.levelNames[l] || "", placeholder: "name this level (optional)", on: {input: e => { dg.levelNames[l] = e.target.value; saveSoon(); }}}),
					h("span", {class: "small muted"}, fs.length ? `${won}/${fs.length} won${l === cur ? " · the party is here" : ""}` : "empty"),
					h("span", {style: {marginLeft: "auto", display: "flex", gap: "4px"}},
						h("button", {class: "btn btn--sm", title: "A new fight on this level (guided)", on: {click: () => addFight(l)}}, "+ Fight"),
						dg.levels > 1 ? h("button", {class: "btn btn--sm", title: fs.length ? "Only an empty level can be removed" : "Remove this level", disabled: !!fs.length, on: {click: () => {
							for (const f of dg.fights) if (f.level > l) f.level--;
							const names = {}; for (const [k, v] of Object.entries(dg.levelNames)) { const n = Number(k); if (n < l) names[n] = v; else if (n > l) names[n - 1] = v; }
							dg.levelNames = names; dg.levels--; saveSoon(); renderFights();
						}}}, "✕") : null)),
				h("div", {class: "lane__cards"}, fs.map(card),
					!fs.length ? h("div", {class: "lane__empty"}, "Drop a fight here, or + Fight") : null));
			lane.addEventListener("dragover", e => { if (!drag) return; e.preventDefault(); clearMarks(); lane.classList.add("lane--over"); });
			lane.addEventListener("dragleave", e => { if (!lane.contains(e.relatedTarget)) lane.classList.remove("lane--over"); });
			lane.addEventListener("drop", e => { e.preventDefault(); if (drag) moveTo(l, null); });
			lanes.push(lane);
			if (l < dg.levels) lanes.push(h("div", {class: "lane__arrow"}, "▼"));
		}
		fill(box, lanes,
			h("div", {class: "lane lane--new"},
				h("button", {class: "btn", on: {click: () => { dg.levels++; saveSoon(); renderFights(); }}}, "+ Add a level"),
				h("span", {class: "small muted"}, "The fights of a level are alternatives or side paths: play them in any order, all or only some, then go on to the next level."),
				!maps.length ? h("button", {class: "btn btn--primary", on: {click: mapManager}}, "Draw a map first") : null));
	}

	async function copyLink () {
		const me = await fetch("/api/me").then(r => r.json()).catch(() => ({}));
		const base = /^(localhost|127\.|\[::1\])/.test(location.hostname) && me.lan?.length ? me.lan[0] : location.origin;
		const fresh = await api.get("dungeons", dg.id);     // the invite key may have been renewed on the DM home
		const link = `${base}/join/${dg.id}/${fresh?.invite || dg.invite || ""}`;
		try { await navigator.clipboard.writeText(link); toast(`Player link copied: ${link}`); } catch (e) { prompt("The link for the players:", link); }
	}
	async function newLink () {
		if (!confirm("Make a new player link?\n\nThe old link stops working and every player now in the game is sent out. Send the new link only to the players you want back.")) return;
		const r = await fetch(`/api/campaign/${encodeURIComponent(dg.id)}/invite`, {method: "POST"});
		const j = await r.json().catch(() => ({}));
		if (!r.ok) { toast(j.error || "Could not make a new link"); return; }
		dg.invite = j.invite;
		if (j.kicked) toast(`${j.kicked} player${j.kicked > 1 ? "s" : ""} sent out`);
		await copyLink();
	}
	async function play (i) {
		const f = dg.fights[i];
		if (!f.enemies.length && !confirm("This fight has no creatures. Play it anyway?")) return;
		clearTimeout(saveT); await api.put("dungeons", dg);
		const r = await fetch("/api/rooms", {method: "POST", body: JSON.stringify({dungeon: dg.id, fight: f.id})});
		if (!r.ok) { toast(await r.text()); return; }
		const j = await r.json();
		try { localStorage.setItem(`dm:${j.code}`, j.dmKey); } catch (e) { /* private mode */ }
		location.href = `/?room=${j.code}&dm=${j.dmKey}`;
	}

	/* ---- NPC folder ---- */

	function renderNpcs () {
		const box = $("#npcs"); if (!box) return;
		fill(box, dg.npcs.length ? dg.npcs.map(n => {
			const img = h("div", {class: "npc__img"});
			tokenOf({npc: n.id, monster: n.monster, source: n.source}).then(t => { if (t) img.append(h("img", {src: t.img.src})); else img.textContent = (n.name || "?")[0]; });
			const used = dg.fights.reduce((a, f) => a + f.enemies.filter(e => e.npc === n.id).length, 0);
			return h("div", {class: "npc", on: {click: () => npcEditor(n)}}, img,
				h("div", {class: "npc__txt"}, h("b", null, n.name), h("small", null, `${n.monster} · ${n.source}${used ? ` · in ${used} place${used > 1 ? "s" : ""}` : ""}`)));
		}) : h("p", {class: "small muted"}, "Named creatures of this dungeon (the Bone Priest, Captain Vex…): a stat block of the bestiary, a name and, if you want, your own token. Place them from the Fight manager."));
	}
	async function npcEditor (n) {
		const isNew = !n;
		const o = n ? JSON.parse(JSON.stringify(n)) : {id: uid(), name: "", monster: null, source: null, size: "M", token: null, side: "enemy", notes: ""};
		let q = o.monster || "";
		const list = h("div", {class: "spawnlist", style: "max-height:300px"});
		const prev = h("div", {class: "npc__img npc__img--big"});
		const refreshPrev = async () => { fill(prev); if (!o.monster && !o.token) { prev.textContent = "?"; return; } const t = o.token ? {img: Object.assign(new Image(), {src: o.token})} : await tokenOf({monster: o.monster, source: o.source}); if (t) prev.append(h("img", {src: t.img.src})); else prev.textContent = (o.name || o.monster || "?")[0]; };
		const renderList = async () => {
			await loadBestiary();
			const qq = q.trim().toLowerCase();
			const res = (qq ? bestiary.filter(m => m.name.toLowerCase().includes(qq)) : bestiary).slice(0, 150);
			fill(list, res.map(m => h("button", {class: `abtn ${o.monster === m.name && o.source === m.source ? "abtn--sel" : ""}`, on: {click: () => {
				o.monster = m.name; o.source = m.source; o.size = m.size; if (!o.name) { o.name = m.name; nameIn.value = m.name; }
				renderList(); refreshPrev();
			}}}, m.name, h("small", null, `CR ${m.cr ?? "?"} · ${m.type} · ${SIZE_NAME[m.size] || ""} · ${m.source}`))));
		};
		const nameIn = h("input", {value: o.name, placeholder: "e.g. Captain Vex", on: {input: e => { o.name = e.target.value; }}});
		modal(h("div", {class: "mbox"},
			h("div", {class: "mbox__head"}, h("h3", null, isNew ? "New NPC" : `NPC: ${o.name}`), h("button", {class: "btn btn--sm", on: {click: closeModal}}, "✕")),
			h("div", {class: "npced"},
				h("div", null,
					h("label", null, "Name", nameIn),
					h("label", null, "Stat block (from the bestiary)", h("input", {value: q, placeholder: "Search: bandit captain, mage, cult fanatic…", on: {input: e => { q = e.target.value; clearTimeout(npcEditor.t); npcEditor.t = setTimeout(renderList, 150); }}})),
					list),
				h("div", null,
					prev,
					h("div", {class: "btnrow"},
						h("button", {class: "btn btn--sm", on: {click: async () => { const f = await pickFile("image/png,image/webp,image/jpeg"); if (!f) return; try { o.token = await api.image(f, o.name || "npc", 512); refreshPrev(); } catch (e) { toast(e.message); } }}}, "Upload token…"),
						o.token ? h("button", {class: "btn btn--sm", on: {click: () => { o.token = null; refreshPrev(); }}}, "Use the art pack's") : null),
					h("div", {class: "small muted"}, o.token ? "Your own picture." : "Picture chosen from the art pack (or upload your own)."),
					h("label", null, "Usually", h("select", {on: {change: e => { o.side = e.target.value; }}}, [["enemy", "Enemy"], ["neutral", "Neutral"]].map(([v, l]) => h("option", {value: v, selected: o.side === v}, l)))),
					h("label", null, "Notes (for you)", h("textarea", {rows: 4, on: {input: e => { o.notes = e.target.value; }}}, o.notes || "")))),
			h("div", {class: "btnrow", style: "justify-content:flex-end"},
				!isNew ? h("button", {class: "btn", on: {click: () => {
					const used = dg.fights.reduce((a, f) => a + f.enemies.filter(e => e.npc === o.id).length, 0);
					if (!confirm(used ? `Delete ${o.name}? It is placed in ${used} fight(s) and will be removed from them.` : `Delete ${o.name}?`)) return;
					dg.npcs = dg.npcs.filter(x => x.id !== o.id); for (const f of dg.fights) f.enemies = f.enemies.filter(e => e.npc !== o.id);
					saveSoon(); closeModal(); renderNpcs(); renderFights();
				}}}, "Delete") : null,
				h("button", {class: "btn btn--primary", on: {click: () => {
					if (!o.monster) { toast("Choose a stat block"); return; }
					o.name = o.name.trim() || o.monster;
					const i = dg.npcs.findIndex(x => x.id === o.id); if (i >= 0) dg.npcs[i] = o; else dg.npcs.push(o);
					for (const [k] of tokens) if (k.includes(o.id)) tokens.delete(k);
					saveSoon(); closeModal(); renderNpcs(); renderFights();
				}}}, "Save"))));
		renderList(); refreshPrev();
	}

	/* ---------------- managers ---------------- */

	function modal (content) { const m = $("#modal"); fill(m, content); m.classList.remove("hidden"); m.onclick = e => { if (e.target === m) closeModal(); }; }
	function closeModal () { const m = $("#modal"); m.classList.add("hidden"); fill(m); if (dg) { renderStatus(); renderFights(); renderNpcs(); renderGuide(); } }
	window.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").classList.contains("hidden") && !fm.active) closeModal(); });

	let pregens = null;
	/** the level the party is at (for new ready-made heroes) */
	const pgLevel = () => { const ls = dg.party.map(charOf).filter(Boolean).map(levelOf); return ls.length ? Math.round(ls.reduce((a, b) => a + b, 0) / ls.length) : 1; };
	async function charManager () {
		chars = await api.list("characters");
		pregens = pregens || await fetch("/api/pregens").then(r => r.json()).catch(() => []);
		const back = encodeURIComponent(here());
		modal(h("div", {class: "mbox"},
			h("div", {class: "mbox__head"}, h("h3", null, "Character manager"), h("button", {class: "btn btn--sm", on: {click: closeModal}}, "✕")),
			h("div", {class: "pregen"},
				h("b", null, "Add a ready-made hero"), h("span", {class: "small muted"}, " — every class, any level, ready to play (choices, spells and equipment filled in)"),
				h("div", {class: "pregen__row"}, h("label", null, "Level ", (() => { const sel = h("select", {id: "pgLevel"}, Array.from({length: 20}, (_, k) => h("option", {value: k + 1, selected: k + 1 === pgLevel()}, k + 1))); return sel; })()),
					(pregens || []).map(p => h("button", {class: "chip", title: `${p.name}: ${p.race} ${p.cls} (${p.sub}). ${p.notes}`, on: {click: async () => {
						const lv = Number($("#pgLevel").value) || 1;
						const r = await fetch("/api/pregens", {method: "POST", body: JSON.stringify({key: p.key, level: lv})}).then(x => x.json()).catch(() => null);
						if (!r?.id) { toast("Could not make the hero"); return; }
						dg.party.push(r.id); saveSoon(); toast(`${r.name} (${p.cls} ${lv}) joins the party`); charManager();
					}}}, p.cls)))),
			h("div", {class: "small muted"}, "Or tick your characters (made with the 5etools Characters builder) to put them in this campaign's party."),
			h("div", {class: "mlist"}, chars.map(c => h("div", {class: "lrow"},
				h("label", {class: "chk", title: "In the party"}, h("input", {type: "checkbox", checked: dg.party.includes(c.id), on: {change: e => { if (e.target.checked) dg.party.push(c.id); else dg.party = dg.party.filter(x => x !== c.id); saveSoon(); }}})),
				avatar(c, 38),
				h("div", {class: "lrow__main"}, h("b", null, c.name || "Unnamed"), h("div", {class: "small muted"}, `${(c.classes || []).map(x => `${x.name} ${x.level}`).join(" / ") || "no class yet"}${c.token ? " · token ✓" : " · no token"}`)),
				h("button", {class: "btn btn--sm", title: "Top-down token for the battle map", on: {click: async () => { const f = await pickFile("image/png,image/webp,image/jpeg"); if (!f) return; try { c.token = await api.image(f, c.name || "pc", 512); await api.put("characters", c); toast("Token saved"); charManager(); } catch (e) { toast(e.message); } }}}, "Token…"),
				h("a", {class: "btn btn--sm", href: `/characters.html?view=${encodeURIComponent(c.id)}&back=${back}`}, "Sheet"),
				h("a", {class: "btn btn--sm", href: `/characters.html?edit=${encodeURIComponent(c.id)}&back=${back}`}, "Edit"),
				h("button", {class: "btn btn--sm", on: {click: async () => { if (!confirm(`Delete ${c.name}? It is removed from every dungeon's party.`)) return; await api.del("characters", c.id); dg.party = dg.party.filter(x => x !== c.id); saveSoon(); charManager(); }}}, "Delete")))),
			h("div", {class: "btnrow"}, h("a", {class: "btn btn--primary", href: `/characters.html?new=1&back=${back}`}, "+ Create a character"), h("a", {class: "btn", href: `/characters.html?back=${back}`}, "Import / all characters…"))));
	}

	async function mapManager () {
		maps = await api.list("maps");
		const back = encodeURIComponent(here());
		modal(h("div", {class: "mbox"},
			h("div", {class: "mbox__head"}, h("h3", null, "Maps manager"), h("button", {class: "btn btn--sm", on: {click: closeModal}}, "✕")),
			h("div", {class: "mgrid"}, maps.map(m => {
				const cv = h("canvas", {width: 220, height: 140});
				layerOf(m).then(l => { const g = cv.getContext("2d"); const s = Math.min(220 / m.w, 140 / m.h); g.drawImage(l, (220 - m.w * s) / 2, (140 - m.h * s) / 2, m.w * s, m.h * s); });
				const used = dg.fights.filter(f => f.mapId === m.id).length;
				return h("div", {class: "mtile"}, cv, h("b", null, m.name), h("div", {class: "small muted"}, `${m.w}×${m.h}${used ? ` · used by ${used} fight${used > 1 ? "s" : ""} here` : ""}`),
					h("div", {class: "btnrow"},
						h("a", {class: "btn btn--sm", href: `/maps.html?map=${encodeURIComponent(m.id)}&back=${back}`}, "Edit"),
						h("button", {class: "btn btn--sm", on: {click: async () => { await api.put("maps", {...JSON.parse(JSON.stringify(m)), id: uid(), name: `${m.name} (copy)`}); mapManager(); }}}, "Duplicate"),
						h("button", {class: "btn btn--sm", on: {click: async () => { if (!confirm(used ? `Delete “${m.name}”? ${used} fight(s) of this dungeon use it.` : `Delete “${m.name}”?`)) return; await api.del("maps", m.id); mapManager(); }}}, "Delete")));
			})),
			h("div", {class: "btnrow"}, h("a", {class: "btn btn--primary", href: `/maps.html?new=1&back=${back}`}, "+ Draw a new map"))));
	}

	/* ---------------- fight manager: creatures on the map of each fight ---------------- */

	const fm = {active: false, fi: 0, sel: -1, pick: null, tab: "bestiary", q: "", side: "enemy", drag: null, hover: null, view: {s: 32, ox: 20, oy: 20}, layer: null, open: new Set()};
	async function fightManager (i) {
		fm.active = true; fm.fi = Math.max(0, Math.min(i, dg.fights.length - 1)); fm.sel = -1;
		await loadBestiary();
		modal(h("div", {class: "fm"},
			h("div", {class: "fm__head"}, h("h3", null, "Fight manager"), h("span", {class: "small muted"}, "Pick a creature on the right, click the map to place it · drag to move · right-click or Del to remove · wheel: zoom"),
				h("button", {class: "btn btn--sm", style: "margin-left:auto", on: {click: () => { fm.active = false; closeModal(); }}}, "Done")),
			h("div", {class: "fm__body"},
				h("div", {id: "fmList", class: "fm__list"}),
				h("div", {class: "fm__stage", id: "fmStage"}, h("canvas", {id: "fmCv"})),
				h("div", {id: "fmTools", class: "fm__tools"}))));
		setupCanvas(); fmRender(); await fmLayer();
	}
	const fmFight = () => dg.fights[fm.fi];
	async function fmLayer () { const m = mapOf(fmFight()); fm.layer = m ? await layerOf(m) : null; fmFit(); fmDraw(); }
	function fmFit () {
		const m = mapOf(fmFight()); const st = $("#fmStage"); if (!m || !st) return;
		const r = st.getBoundingClientRect();
		fm.view.s = Math.max(6, Math.min(64, Math.floor(Math.min((r.width - 30) / m.w, (r.height - 30) / m.h))));
		fm.view.ox = Math.round((r.width - m.w * fm.view.s) / 2); fm.view.oy = Math.round((r.height - m.h * fm.view.s) / 2);
	}
	function setupCanvas () {
		const cv = $("#fmCv"); const st = $("#fmStage");
		const size = () => { const r = st.getBoundingClientRect(); cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio; cv.style.width = `${r.width}px`; cv.style.height = `${r.height}px`; fmDraw(); };
		new ResizeObserver(size).observe(st); size();
		const cellOf = e => { const r = cv.getBoundingClientRect(); const fx = (e.clientX - r.left - fm.view.ox) / fm.view.s; const fy = (e.clientY - r.top - fm.view.oy) / fm.view.s; return {x: Math.floor(fx), y: Math.floor(fy), fx, fy}; };
		const at = (fx, fy) => { const f = fmFight(); if (!f) return -1; for (let i = f.enemies.length - 1; i >= 0; i--) { const e = f.enemies[i]; const n = sizeOf(e); if (fx >= e.x && fx < e.x + n && fy >= e.y && fy < e.y + n) return i; } return -1; };
		const BLOCK = new Set(["#", "p", "T", "W"]);
		const free = (m, x, y, n, skip = -1) => {
			for (let yy = y; yy < y + n; yy++) for (let xx = x; xx < x + n; xx++) if (xx < 0 || yy < 0 || xx >= m.w || yy >= m.h || BLOCK.has(m.tiles[yy][xx])) return false;
			return !fmFight().enemies.some((e, i) => i !== skip && x < e.x + sizeOf(e) && e.x < x + n && y < e.y + sizeOf(e) && e.y < y + n);
		};
		cv.addEventListener("contextmenu", e => { e.preventDefault(); const c = cellOf(e); const i = at(c.fx, c.fy); if (i >= 0) { fmFight().enemies.splice(i, 1); fm.sel = -1; saveSoon(); fmRender(); fmDraw(); } });
		cv.addEventListener("mousedown", e => {
			const f = fmFight(); const m = mapOf(f); if (!m) return;
			if (e.button !== 0) { fm.drag = {pan: true, x: e.clientX, y: e.clientY, ox: fm.view.ox, oy: fm.view.oy}; return; }
			const c = cellOf(e); const i = at(c.fx, c.fy);
			if (i >= 0) { fm.sel = i; const en = f.enemies[i]; fm.drag = {i, dx: c.x - en.x, dy: c.y - en.y}; fmRender(); fmDraw(); return; }
			if (fm.pick) {
				const n = SZ[fm.pick.size] || 1;
				if (!free(m, c.x, c.y, n)) { toast("Not there: walls, deep water, trees, pillars or another creature"); return; }
				const e2 = fm.pick.npc ? {npc: fm.pick.npc, monster: fm.pick.name, source: fm.pick.source, size: fm.pick.size, x: c.x, y: c.y, side: fm.pick.side || "enemy"}
					: {monster: fm.pick.name, source: fm.pick.source, size: fm.pick.size, x: c.x, y: c.y, side: fm.side};
				f.enemies.push(e2); fm.sel = f.enemies.length - 1; saveSoon(); fmRender(); fmDraw();
			} else fm.drag = {pan: true, x: e.clientX, y: e.clientY, ox: fm.view.ox, oy: fm.view.oy};
		});
		cv.addEventListener("mousemove", e => {
			const c = cellOf(e);
			if (!fm.hover || fm.hover[0] !== c.x || fm.hover[1] !== c.y) { fm.hover = [c.x, c.y]; fmDraw(); }
			if (!fm.drag) return;
			if (fm.drag.pan) { fm.view.ox = fm.drag.ox + e.clientX - fm.drag.x; fm.view.oy = fm.drag.oy + e.clientY - fm.drag.y; fmDraw(); return; }
			const f = fmFight(); const m = mapOf(f); const en = f.enemies[fm.drag.i];
			const nx = c.x - fm.drag.dx; const ny = c.y - fm.drag.dy;
			if ((nx !== en.x || ny !== en.y) && free(m, nx, ny, sizeOf(en), fm.drag.i)) { en.x = nx; en.y = ny; fmDraw(); fm.moved = true; }
		});
		window.addEventListener("mouseup", () => { if (fm.drag && !fm.drag.pan && fm.moved) { saveSoon(); fm.moved = false; } fm.drag = null; });
		DTTouch.attach(cv, {view: () => fm.view, redraw: () => fmDraw(), oneFinger: "mouse", minS: 5, maxS: 120});
		cv.addEventListener("wheel", e => {
			e.preventDefault(); const r = cv.getBoundingClientRect(); const mx = e.clientX - r.left; const my = e.clientY - r.top;
			const ns = Math.max(5, Math.min(120, fm.view.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
			fm.view.ox = mx - (mx - fm.view.ox) * ns / fm.view.s; fm.view.oy = my - (my - fm.view.oy) * ns / fm.view.s; fm.view.s = ns; fmDraw();
		}, {passive: false});
	}
	window.addEventListener("keydown", e => {
		if (!fm.active || ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
		if ((e.key === "Delete" || e.key === "Backspace") && fm.sel >= 0) { fmFight().enemies.splice(fm.sel, 1); fm.sel = -1; saveSoon(); fmRender(); fmDraw(); }
		if (e.key === "Escape") { if (fm.pick) { fm.pick = null; fmRender(); } else { fm.active = false; closeModal(); } }
	});
	let fmPending = false;
	function fmDraw () { if (fmPending) return; fmPending = true; requestAnimationFrame(() => { fmPending = false; fmDrawNow(); }); }
	async function fmDrawNow () {
		const cv = $("#fmCv"); if (!cv) return;
		const g = cv.getContext("2d"); g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
		const f = fmFight(); const m = mapOf(f);
		g.fillStyle = "#a8977c"; g.font = "15px Georgia";
		if (!f) { g.fillText("No fights yet: add one on the left.", 30, 40); return; }
		if (!m || !fm.layer) { g.fillText("The map of this fight is missing: choose another one on the right.", 30, 40); return; }
		const s = fm.view.s; const X = x => fm.view.ox + x * s; const Y = y => fm.view.oy + y * s;
		g.drawImage(fm.layer, fm.view.ox, fm.view.oy, m.w * s, m.h * s);
		g.strokeStyle = "rgba(0,0,0,.18)"; g.lineWidth = 1; g.beginPath();
		for (let x = 0; x <= m.w; x++) { g.moveTo(X(x), Y(0)); g.lineTo(X(x), Y(m.h)); } for (let y = 0; y <= m.h; y++) { g.moveTo(X(0), Y(y)); g.lineTo(X(m.w), Y(y)); } g.stroke();
		for (const [x, y] of m.partySpawns || []) { g.fillStyle = "rgba(79,143,214,.35)"; g.fillRect(X(x) + 2, Y(y) + 2, s - 4, s - 4); g.fillStyle = "#cfe3ff"; g.font = `bold ${Math.max(9, s * .35)}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("P", X(x + .5), Y(y + .5)); }
		await drawCreatures(g, f, fm.view.ox, fm.view.oy, s);
		f.enemies.forEach((e, i) => {
			const n = sizeOf(e);
			g.strokeStyle = i === fm.sel ? "#ffd36b" : e.side === "neutral" ? "#bbb" : "#e0675b"; g.lineWidth = i === fm.sel ? 2.5 : 1.2;
			g.setLineDash(i === fm.sel ? [5, 3] : []); g.strokeRect(X(e.x) + 1, Y(e.y) + 1, n * s - 2, n * s - 2); g.setLineDash([]);
			if (s >= 22) { const label = e.name || (e.npc && npcOf(e.npc)?.name) || e.monster; g.font = `${Math.max(9, s * .26)}px sans-serif`; const w = g.measureText(label).width + 6; g.fillStyle = "#000a"; g.fillRect(X(e.x + n / 2) - w / 2, Y(e.y + n) - 2, w, s * .3); g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "top"; g.fillText(label, X(e.x + n / 2), Y(e.y + n) - 1); }
		});
		if (fm.hover && fm.pick) { const n = SZ[fm.pick.size] || 1; g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.strokeRect(X(fm.hover[0]), Y(fm.hover[1]), n * s, n * s); }
	}
	function fmRender () {
		const list = $("#fmList"); const tools = $("#fmTools"); if (!list) return;
		const f = fmFight();
		fill(list,
			h("b", null, "Fights"),
			dg.fights.map((x, i) => [i === 0 || dg.fights[i - 1].level !== x.level ? h("div", {class: "fm__lvl"}, `Level ${x.level || 1}${dg.levelNames?.[x.level] ? ` · ${dg.levelNames[x.level]}` : ""}`) : null, h("div", {class: `lrow ${i === fm.fi ? "lrow--on" : ""}`},
				h("div", {class: "lrow__main", on: {click: () => { fm.fi = i; fm.sel = -1; fmRender(); fmLayer(); }}}, h("b", null, x.name || "Fight"), h("div", {class: "small muted"}, `${mapOf(x)?.name || "missing map"} · ${x.enemies.length}`)),
				h("button", {class: "btn btn--sm", title: "Delete", on: {click: () => { if (!confirm(`Delete “${x.name || `fight ${i + 1}`}”?`)) return; dg.fights.splice(i, 1); fm.fi = Math.max(0, Math.min(fm.fi, dg.fights.length - 1)); saveSoon(); fmRender(); fmLayer(); }}}, "✕"))]),
			maps.length ? h("div", {class: "btnrow"}, h("select", {id: "fmNewMap", style: "flex:1;min-width:0"}, maps.map(m => h("option", {value: m.id}, m.name))),
				h("button", {class: "btn btn--sm", title: "A new fight on the level of the selected one", on: {click: () => { const f = {id: uid(), name: `Fight ${dg.fights.length + 1}`, mapId: $("#fmNewMap").value, light: "map", level: fmFight()?.level || 1, enemies: []}; dg.fights.push(f); normLevels(); fm.fi = dg.fights.indexOf(f); fm.sel = -1; saveSoon(); fmRender(); fmLayer(); }}}, "+ Add")) : null);
		if (!f) { fill(tools, h("p", {class: "small muted"}, "Add a fight on the left.")); return; }
		const sel = f.enemies[fm.sel];
		const pickBtn = (m, npc) => h("button", {class: `abtn ${fm.pick && (npc ? fm.pick.npc === npc.id : !fm.pick.npc && fm.pick.name === m.name && fm.pick.source === m.source) ? "abtn--sel" : ""}`,
			on: {click: () => { fm.pick = npc ? {npc: npc.id, name: npc.monster, source: npc.source, size: npc.size, side: npc.side} : m; fmRender(); }}},
			npc ? npc.name : m.name, h("small", null, npc ? `${npc.monster} · ${npc.source}` : `CR ${m.cr ?? "?"} · ${SIZE_NAME[m.size] || ""} · ${m.source}`));
		const bestList = h("div", {class: "spawnlist"});
		const fd = fightDifficulty(f);
		fill(tools,
			h("div", {class: "card"},
				h("div", {class: "small"}, "Difficulty for the party: ", fd ? diffBadge(fd) : h("span", {class: "muted"}, f.enemies.length ? "add heroes to the party to measure it" : "no creatures yet"), fd ? h("span", {class: "muted"}, ` ${fd.adj} XP (hard from ${fd.th[2]}, deadly from ${fd.th[3]})`) : null),
				h("div", {class: "row2"},
					h("label", null, "Name", h("input", {value: f.name || "", on: {input: e => { f.name = e.target.value; saveSoon(); }}})),
					h("label", null, "Level", h("select", {on: {change: e => { f.level = Number(e.target.value); normLevels(); fm.fi = dg.fights.indexOf(f); saveSoon(); fmRender(); }}},
						Array.from({length: (dg.levels || 1) + 1}, (_, k) => k + 1).map(l => h("option", {value: l, selected: (f.level || 1) === l}, l > (dg.levels || 1) ? `${l} (new)` : `${l}${dg.levelNames?.[l] ? ` · ${dg.levelNames[l]}` : ""}`))))),
				h("div", {class: "row2"},
					h("label", null, "Map", h("select", {on: {change: e => { f.mapId = e.target.value; saveSoon(); fmRender(); fmLayer(); }}}, maps.map(m => h("option", {value: m.id, selected: m.id === f.mapId}, m.name)))),
					h("label", null, "Light", h("select", {on: {change: e => { f.light = e.target.value; saveSoon(); }}}, [["map", "As the map"], ["bright", "Bright"], ["dark", "Darkness"]].map(([v, l]) => h("option", {value: v, selected: (f.light || "map") === v}, l)))))),
			sel ? h("div", {class: "card"},
				h("div", null, h("b", null, sel.npc ? npcOf(sel.npc)?.name || sel.monster : sel.monster), h("span", {class: "muted small"}, ` ${sel.npc ? "NPC folder" : sel.source}`)),
				h("div", {class: "row2"},
					h("label", null, "Name in this fight", h("input", {value: sel.name || "", placeholder: (sel.npc && npcOf(sel.npc)?.name) || sel.monster, on: {input: e => { sel.name = e.target.value || undefined; saveSoon(); fmDraw(); }}})),
					h("label", null, "Side", h("select", {on: {change: e => { sel.side = e.target.value; saveSoon(); fmDraw(); }}}, [["enemy", "Enemy"], ["neutral", "Neutral"]].map(([v, l]) => h("option", {value: v, selected: (sel.side || "enemy") === v}, l))))),
				h("button", {class: "btn btn--sm", on: {click: () => { f.enemies.splice(fm.sel, 1); fm.sel = -1; saveSoon(); fmRender(); fmDraw(); }}}, "Remove")) : null,
			h("div", {class: "tabs"},
				h("button", {class: `tab ${fm.tab === "bestiary" ? "tab--on" : ""}`, on: {click: () => { fm.tab = "bestiary"; fmRender(); }}}, "Bestiary"),
				h("button", {class: `tab ${fm.tab === "npc" ? "tab--on" : ""}`, on: {click: () => { fm.tab = "npc"; fmRender(); }}}, `NPC folder (${dg.npcs.length})`)),
			h("div", {class: "small muted"}, fm.pick ? `Click the map to place: ${fm.pick.npc ? npcOf(fm.pick.npc)?.name : fm.pick.name} (Esc to stop)` : "Pick a creature, then click the map."),
			fm.tab === "npc" ? h("div", {class: "spawnlist"}, dg.npcs.length ? dg.npcs.map(n => pickBtn(null, n)) : h("div", {class: "small muted"}, "No NPCs yet: make them in the NPC folder of the board."))
				: [h("div", {class: "btnrow"}, h("input", {placeholder: "Filter by name", value: fm.q, style: "flex:1", on: {input: e => { fm.q = e.target.value; clearTimeout(fmRender.t); fmRender.t = setTimeout(() => fillBest(bestList, pickBtn), 150); }}}),
					h("select", {style: "width:auto", on: {change: e => { fm.side = e.target.value; }}}, h("option", {value: "enemy", selected: fm.side === "enemy"}, "Enemy"), h("option", {value: "neutral", selected: fm.side === "neutral"}, "Neutral"))),
					bestList]);
		if (fm.tab !== "npc") fillBest(bestList, pickBtn);
	}
	function fillBest (el, pickBtn) {
		const q = fm.q.trim().toLowerCase();
		const list = q ? bestiary.filter(m => m.name.toLowerCase().includes(q)) : bestiary;
		const groups = new Map(); for (const m of list) { if (!groups.has(m.type)) groups.set(m.type, []); groups.get(m.type).push(m); }
		fill(el, [...groups].map(([type, ms]) => {
			const d = h("details", {class: "spawngrp", open: !!q || fm.open.has(type)}, h("summary", null, `${type[0].toUpperCase()}${type.slice(1)}`, h("small", null, ` ${ms.length}`)), ms.slice(0, 400).map(m => pickBtn(m)));
			d.addEventListener("toggle", () => { if (!q) d.open ? fm.open.add(type) : fm.open.delete(type); });
			return d;
		}));
	}

	/* ---------------- start ---------------- */

	// back from a game, the characters or the maps: refresh the party's status and the lists
	document.addEventListener("visibilitychange", async () => {
		if (document.hidden || !dg) return;
		const d = await api.get("dungeons", dg.id); if (d) { dg.status = d.status || {}; dg.resting = d.resting; dg.done = d.done || []; }
		[maps, chars] = await Promise.all([api.list("maps"), api.list("characters")]);
		if (!fm.active && $("#modal").classList.contains("hidden")) renderBoard(); else renderStatus();
	});
	loadAll().then(() => {
		const id = new URLSearchParams(location.search).get("dungeon");
		if (id) openBoard(id); else renderList();
	});
})();
