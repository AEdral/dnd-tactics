/* Behold client: lobby, top-down canvas map, initiative, action bar, DM tools. */
"use strict";
(function () {
	const $ = s => document.querySelector(s);
	const h = (tag, attrs = {}, ...kids) => {
		const el = document.createElement(tag);
		for (const [k, v] of Object.entries(attrs || {})) {
			if (v == null || v === false) continue;
			if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
			else if (k === "class") el.className = v;
			else if (k === "style") el.style.cssText = v;
			else if (k in el && k !== "list") el[k] = v; else el.setAttribute(k, v);
		}
		for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
		return el;
	};
	const rc = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(x => x != null && x !== false && x !== ""));
	const fmt = n => (n >= 0 ? `+${n}` : `${n}`);
	const ord = n => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || "th"}`;
	const CONDS = ["prone", "poisoned", "frightened", "restrained", "paralyzed", "stunned", "blinded", "charmed", "grappled", "incapacitated", "invisible"];

	/* ====================== lobby ====================== */

	const params = new URLSearchParams(location.search);
	// playing online: the game runs on the session server (Cloudflare); the DM's app is this server, the players use
	// the page on GitHub Pages (window.DT_PLAY). Links: DM /?online=<id>&dm=<key>&srv=<server>&dungeon=<id>,
	// players …/play/?srv=<server>&s=<id>&k=<invite>
	const ONLINE = params.get("srv") && (params.get("online") || params.get("s")) ? {server: params.get("srv").replace(/\/+$/, ""), id: params.get("online") || params.get("s"),
		dmKey: params.get("dm") || null, invite: params.get("k") || null, dungeon: params.get("dungeon") || null} : null;
	const PLAY = !!window.DT_PLAY;
	const store = {
		get: k => { try { return JSON.parse(localStorage.getItem(`dndt:${k}`)); } catch (e) { return null; } },
		set: (k, v) => { try { localStorage.setItem(`dndt:${k}`, JSON.stringify(v)); } catch (e) { /* private mode */ } },
	};
	// the title screen: the DM logs in (or creates an account); players never need one, they come with a link
	const bg = window.DTTitle ? DTTitle.control($("#titleBg"), params.get("scene")) : null;
	if (bg) $("#titleScene").replaceChildren(DTTitle.button(bg));
	let dmTab = "login"; let me0 = {};
	const setTab = t => {
		dmTab = t;
		$("#dmEmail").classList.toggle("hidden", t !== "register");
		$("#dmPw2").classList.toggle("hidden", t !== "register");
		$("#dmPw").placeholder = t === "register" ? "Password (at least 6 characters)" : "Password";
		$("#dmPw").autocomplete = t === "register" ? "new-password" : "current-password";
		$("#dmGo").textContent = t === "register" ? "Create the account" : "Enter";
		$("#dmAlt").textContent = t === "register" ? "I have an account" : "Create a DM account";
		$("#dmErr").textContent = "";
	};
	$("#dmAlt").onclick = () => setTab(dmTab === "register" ? "login" : "register");
	fetch("/api/me").then(r => r.json()).then(m => {
		me0 = m;
		if (m.version) $("#titleVer").textContent = `v${m.version}`;
		if (m.dm) {
			$("#dmText").textContent = `Welcome back, ${m.user}`;
			$("#dmFields").classList.add("hidden"); $("#dmAlt").classList.add("hidden"); $("#dmOut").classList.remove("hidden");
			$("#dmGo").textContent = "Continue";
		} else if (!m.accounts) { setTab("register"); $("#dmText").textContent = "First time here: create your Dungeon Master account."; $("#dmAlt").classList.add("hidden"); }
		if (!m.dm && !m.signup) $("#dmAlt").classList.add("hidden");
		if (!m.dm) $("#dmUser").focus();
	}).catch(() => {});
	$("#dmOut").onclick = async () => { await fetch("/api/dm/logout", {method: "POST"}); location.reload(); };
	$("#dmForm").onsubmit = async e => {
		e.preventDefault();
		const next = params.get("next") && params.get("next").startsWith("/") ? params.get("next") : "/dm.html";
		if (!me0.dm) {
			if (dmTab === "register" && $("#dmPw").value !== $("#dmPw2").value) { $("#dmErr").textContent = "The two passwords are different"; return; }
			const r = await fetch(`/api/dm/${dmTab === "register" ? "register" : "login"}`, {method: "POST", body: JSON.stringify({user: $("#dmUser").value, password: $("#dmPw").value, email: $("#dmEmail").value})});
			if (!r.ok) { $("#dmErr").textContent = (await r.json().catch(() => ({}))).error || "Login failed"; $("#dmPw").select(); return; }
		}
		location.href = next;
	};
	// a player arriving with a quick-battle link: only their name, then into the game
	$("#joinName").value = store.get("name") || "";
	if (params.get("room") && !params.get("dm") && !params.get("campaign")) {
		$("#joinCode").value = params.get("room").toUpperCase(); $("#codeShow").textContent = $("#joinCode").value;
		$("#codeBox").classList.remove("hidden"); $("#dmForm").classList.add("hidden"); $("#joinName").focus();
	}
	$("#codeBox").onsubmit = e => {
		e.preventDefault();
		const name = $("#joinName").value.trim() || "Player";
		store.set("name", name);
		const c = $("#joinCode").value.trim().toUpperCase();
		history.replaceState(null, "", `/?room=${c}`);
		connect(c, "player", null, name);
	};

	/* ====================== connection ====================== */

	let ws = null; let S = null; let me = null; let retry = 0;
	let conn = {room: null, dmKey: null};
	function connect (room, role, dmKey, name) {
		conn = {room, dmKey};
		const pid = store.get(`pid:${room}`);
		ws = new WebSocket(ONLINE ? `${ONLINE.server.replace(/^http/, "ws")}/s/${ONLINE.id}/ws` : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`);
		const invite = ONLINE ? ONLINE.invite : params.get("campaign") ? (store.get(`campaign:${params.get("campaign")}`) || {}).key : undefined;
		ws.onopen = () => { retry = 0; ws.send(JSON.stringify({t: "hello", room, role, dmKey, name, playerId: pid, invite})); };
		ws.onmessage = ev => {
			if (ev.data === "pong") return;
			const m = JSON.parse(ev.data);
			if (m.t === "welcome") {
				store.set(`pid:${room}`, m.playerId); $("#lobby").classList.add("hidden"); $("#game").classList.remove("hidden"); resize();
				// a character chosen on the join page: it goes to the DM
				if (bringChar && role === "player") { ws.send(JSON.stringify({t: "offer", char: bringChar})); bringChar = null; }
			}
			else if (m.t === "error") { toast(m.msg); if (!S) $("#lobbyErr").textContent = m.msg; }
			else if (m.t === "state") onState(m);
			else if (m.t === "kicked") {
				// the DM made a new invite link: this player is out until they come back with it
				ws.onclose = null; S = null;
				try { const k = `dndt:campaign:${m.campaign}`; const c = JSON.parse(localStorage.getItem(k) || "{}"); delete c.key; localStorage.setItem(k, JSON.stringify(c)); } catch (e) { /* private mode */ }
				$("#game").classList.add("hidden"); $("#lobby").classList.remove("hidden");
				document.querySelector("#lobby .landing__in").replaceChildren(h("div", {class: "camp", style: "max-width:520px;margin:0 auto;text-align:center;align-items:center"},
					h("h1", null, "You are out of this campaign"),
					h("p", {class: "muted"}, "The DM made a new invite link, so the old one doesn't work any more. If you should be playing, ask the DM for the new link."),
					PLAY ? null : h("a", {class: "bigbtn", href: "/"}, "← Home")));
			}
			else if (m.t === "ended") {
				// the online session is over (the DM ended it, or nobody used it for hours)
				ws.onclose = null; S = null;
				$("#game").classList.add("hidden"); $("#lobby").classList.remove("hidden");
				document.querySelector("#lobby .landing__in").replaceChildren(h("div", {class: "camp", style: "max-width:520px;margin:0 auto;text-align:center;align-items:center"},
					h("h1", null, "The online session is over"),
					h("p", {class: "muted"}, m.why === "expired" ? "Nobody played for a long time, so the session was closed." : "The DM ended the session. Thanks for playing!"),
					!PLAY && ONLINE?.dungeon ? h("a", {class: "bigbtn", href: `/dungeons.html?dungeon=${encodeURIComponent(ONLINE.dungeon)}`}, "← Campaign board") : null));
			}
			else if (m.t === "moved") {
				// the campaign went on to another fight: follow it with the same name and hero
				toast("The DM started another fight: joining it…");
				const q = new URLSearchParams(location.search); q.set("room", m.room);
				history.replaceState(null, "", `/?${q}`);
				try { ws.onclose = null; ws.close(); } catch (e) { /* gone */ }
				S = null; claimed.clear(); connect(m.room, role, dmKey, name);
			}
		};
		ws.onclose = () => { if (S) { toast("Connection lost, reconnecting…"); setTimeout(() => connect(room, role, dmKey, name), Math.min(5000, 500 * ++retry)); } };
	}
	// online, what needs the DM's app (5etools data, library, art pack) is done here and sent to the session as a new state
	const ONLINE_OPS = new Set(["spawn", "import", "nextFight", "reset"]);
	const send = obj => {
		if (ONLINE && me?.role === "dm" && ONLINE_OPS.has(obj.t)) { onlineOp(obj); return true; }
		return ws?.readyState === 1 && ws.send(JSON.stringify(obj));
	};
	async function onlineOp (obj) {
		toast(obj.t === "nextFight" ? "Preparing the next fight…" : obj.t === "reset" ? "Restarting the fight…" : "Working…");
		try { await DTOnline.op(ONLINE, {...obj, op: obj.t, dungeon: ONLINE.dungeon}); return true; }
		catch (e) { toast(e.message); return false; }
	}
	// keep-alive: the session server answers without waking up
	if (ONLINE) setInterval(() => { if (ws?.readyState === 1) ws.send("ping"); }, 30000);
	const cmd = c => send({t: "cmd", cmd: {uid: S.current, ...c}});
	const dmCmd = c => send({t: "cmd", cmd: {t: "dm", ...c}});

	let toastT = null;
	function toast (msg) { const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 3200); }

	/* ====================== state ====================== */

	let abFilter = null; // the pill chosen in the action bar: "move" | "action" | "bonus" | "reaction"
	let mode = null; // {kind: "attack"|"spell"|"special"|"help", ...}
	let selected = null; let hover = null; let lastLog = -1;
	const anim = new Map(); // uid -> {x, y} displayed position
	const floaters = [];

	let mapKey = null;
	const claimed = new Set();
	function onState (m) {
		const first = !S;
		const prevCur = S?.current;
		S = m; me = m.you;
		window.__dt = {S: m, view: () => view, walks: () => walks, anim: () => anim, send, fx: f => { queueFx(f); draw(); }}; // handy for debugging and tests
		// a new map (next fight of a dungeon, reset): fit and redraw it
		const mk = `${S.map.w}x${S.map.h}|${S.map.tiles.join("")}|${JSON.stringify(S.map.props || [])}|${S.scenario?.theme}`;
		if (S.mapArt && !window.DTMapArt) window.DTMapArt = S.mapArt;   // an online game brings its map textures
		if (first || mk !== mapKey) { mapKey = mk; if (!first) { anim.clear(); visCache = {key: null, set: null}; } fitView(); buildMapLayer(); }
		syncSoon();
		if (prevCur !== S.current) { mode = null; abFilter = null; if (!first && S.phase === "combat" && iControl()) closeDrawers(); }
		if (mode && !S.options) mode = null;
		// joined from a campaign: take control of my hero as soon as it is on the map
		const camp = params.get("campaign") && store.get(`campaign:${params.get("campaign")}`);
		if (camp?.charId && me.role !== "dm") {
			const mine = S.units.find(u => u.libraryId === camp.charId && u.side === "party");
			if (mine && !mine.owner && !claimed.has(mine.id)) { claimed.add(mine.id); send({t: "claim", uid: mine.id}); }
		}
		// floating numbers from the new log lines
		for (const l of S.log) {
			if (l.i <= lastLog) continue;
			if (!first && (l.kind === "dmg" || l.kind === "heal") && l.to) {
				const n = (l.text.match(/(\d+)/) || [])[1];
				const u = S.units.find(x => x.id === l.to);
				if (u && n) floaters.push({x: u.x + u.size / 2, y: u.y, text: (l.kind === "heal" ? "+" : "-") + (l.text.match(/takes (\d+)|regains (\d+)/)?.slice(1).find(Boolean) || n), color: l.kind === "heal" ? "#8fe08f" : "#ff8a75", t: performance.now()});
			}
			if (!first && l.fx) queueFx(l.fx);
			else if (!first && l.kind === "cond" && l.to) queueFx({type: "cond", to: l.to});
			if (!first && l.kind === "miss" && l.to) { const u = S.units.find(x => x.id === l.to); if (u) floaters.push({x: u.x + u.size / 2, y: u.y, text: "miss", color: "#cfc3ad", t: performance.now()}); }
		}
		lastLog = S.log.length ? S.log[S.log.length - 1].i : lastLog;
		renderUi();
		if (!first) draw();
	}

	const unitById = id => S.units.find(u => u.id === id);
	const cur = () => unitById(S.current);
	const iControl = () => S.options && S.options.uid === S.current;

	/* ====================== panels ====================== */

	let offersSeen = null; let offersOpen = false;
	function renderUi () {
		const dm = me.role === "dm";
		$("#scName").textContent = S.scenario.name; $("#dgInfo").textContent = "";
		$("#roundInfo").textContent = S.phase === "combat" ? `· Round ${S.round}` : S.phase === "ended" ? (S.winner === "party" ? "· Victory" : "· Defeat") : "· Setup";
		$("#roomInfo").textContent = `${ONLINE ? "Online game" : `Game ${S.room}`} · ${dm ? "DM" : me.name}`;
		$("#btnNewLink").classList.toggle("hidden", !(ONLINE && dm)); $("#btnEndOnline").classList.toggle("hidden", !(ONLINE && dm));
		$("#dmTools").classList.toggle("hidden", !dm); $("#dmQuick").classList.toggle("hidden", !dm);
		$("#btnInvite").classList.toggle("hidden", !dm);
		// the heroes the players brought: a button for the DM while some wait; a player sees their own waiting
		const offers = S.offers || [];
		$("#btnOffers").classList.toggle("hidden", !(dm && offers.length));
		$("#btnOffers").textContent = `Heroes waiting (${offers.length})`;
		$("#importFile").closest("label").firstChild.textContent = dm ? "Import character" : "Bring my character";
		if (offersSeen !== null) for (const o of offers) if (!offersSeen.has(o.id)) toast(dm ? `${o.byName} brought ${o.char.name}: Heroes waiting to place them` : `${o.name} waits for the DM to place them on the map`);
		offersSeen = new Set(offers.map(o => o.id));
		if (offersOpen && dm) offersPanel();
		$("#btnStart").classList.toggle("hidden", S.phase !== "setup");
		// dungeon: fight n of m, rests between fights, next fight
		const dg = S.dungeon;
		$("#dgTools").classList.toggle("hidden", !dg || !dm); $("#btnNext").classList.toggle("hidden", !dg || !dm);
		if (dg) {
			$("#scName").textContent = `${dg.name} · ${dg.fight}`;
			$("#dgInfo").textContent = `Level ${dg.level || dg.index + 1}${dg.levels ? `/${dg.levels}` : ""}${dg.levelName ? ` · ${dg.levelName}` : ""}`;
			$("#dgBoard").href = `/dungeons.html?dungeon=${encodeURIComponent(dg.id)}`;
			const calm = S.phase !== "combat";
			$("#btnShort").disabled = !calm || S.rest?.kind === "short"; $("#btnLong").disabled = !calm;
			$("#btnEndRest").classList.toggle("hidden", !S.rest);
			$("#btnNext").disabled = false; $("#btnNext").textContent = "Next fight ▶";
		}
		$("#btnPause").textContent = S.paused ? "Resume AI" : "Pause AI";
		$("#btnPause").classList.toggle("btn--on", S.paused);
		$("#btnConfirm").classList.toggle("btn--on", !!S.confirm); $("#btnConfirm").textContent = S.confirm ? "Confirm turns: on" : "Confirm turns";
		{ const ub = $("#btnUndo"); const tg = S.undo; ub.disabled = !tg; ub.textContent = tg ? (tg.current ? "↶ Undo turn" : "↶ Previous turn") : "↶ Undo"; ub.title = tg ? (tg.current ? `Undo what happened in ${tg.name}'s turn: back to its start` : `Nothing done yet in this turn: back to the start of ${tg.name}'s turn (round ${tg.round})`) : "Nothing to undo"; }
		const c = cur();
		$("#turnBanner").textContent = S.phase === "combat" && c && S.awaiting === c.id ? `${c.name} has finished — ${dm ? "End turn when you're ready" : "the DM is telling what happens…"}` :
			S.phase === "combat" && c ? `${c.name}'s turn${c.auto && !S.paused ? " (auto)" : c.owner === me.id ? " — your turn!" : ""}` : S.phase === "ended" ? (S.winner === "party" ? "Victory!" : "The party has fallen") : "Waiting for the DM to start the combat";
		renderOrder(); renderActions(); renderInfo(); renderLog();
		hintText();
	}

	function hpBar (u) {
		if (u.hp == null) return h("div", {class: "ord__sub"}, u.status);
		return h("div", null, h("div", {class: "bar"}, h("i", {style: `width:${Math.max(0, 100 * u.hp / u.maxHp)}%;background:${u.hp / u.maxHp < .35 ? "var(--red)" : u.hp / u.maxHp < .7 ? "var(--gold)" : "var(--green)"}`})));
	}

	/* turn order: tokens over the map (translucent bar), name under each; a click selects */
	const picOf = u => u.token?.url || (typeof u.token === "string" ? u.token : null) || u.portrait || null;
	function tokenPic (u, cls = "") {
		const src = picOf(u);
		return src ? h("img", {class: `pic ${cls}`, src, alt: "", draggable: false}) : h("span", {class: `pic pic--ph ${cls}`}, (u.name || "?")[0]);
	}
	const statusOf = u => u.dead ? "dead" : u.hp != null ? (u.hp <= 0 ? "down" : u.hp <= u.maxHp / 2 ? "bloodied" : "healthy") : (u.status || "healthy");
	let lastCurShown = null;
	function renderOrder () {
		const list = S.phase === "setup" ? S.units : S.order.map(unitById).filter(Boolean);
		const sel = unitById(selected);
		rc($("#order"), list.map(u => {
			const pct = u.hp != null ? Math.max(0, u.hp / u.maxHp) : null;
			return h("button", {class: `tb side-${u.side} ${u.id === S.current && S.phase === "combat" ? "tb--cur" : ""} ${sel?.id === u.id ? "tb--sel" : ""} ${u.dead || statusOf(u) === "down" ? "tb--down" : ""}`,
				"data-uid": u.id, title: `${u.name}${u.initiative != null ? ` · initiative ${u.initiative}` : ""}${u.ownerName ? ` · ${u.ownerName}` : ""}${u.auto ? " · automatic" : ""}`,
				on: {click: () => { selected = u.id; spawning = false; renderInfo(); renderOrder(); draw(); showDetails(true); }}},
				h("span", {class: "tb__pic"}, tokenPic(u), u.initiative != null && S.phase !== "setup" ? h("span", {class: "tb__ini"}, u.initiative) : null, u.owner === me.id ? h("span", {class: "tb__me", title: "Your hero"}, "★") : null),
				h("span", {class: "tb__bar"}, h("i", {style: `width:${pct != null ? pct * 100 : ({healthy: 100, bloodied: 45, down: 0, dead: 0})[statusOf(u)]}%;background:${pct != null ? (pct < .35 ? "var(--red)" : pct < .7 ? "var(--gold)" : "var(--green)") : ({healthy: "var(--green)", bloodied: "var(--gold)"})[statusOf(u)] || "var(--red)"}`})),
				h("span", {class: "tb__name"}, u.name));
		}));
		// keep the creature whose turn it is in view
		if (S.current !== lastCurShown) {
			lastCurShown = S.current;
			const el = $(`#order [data-uid="${S.current}"]`);
			if (el) el.scrollIntoView({inline: "center", block: "nearest", behavior: "smooth"});
		}
	}

	const slotName = (u, k) => k === "free" ? "Free" : k === "pact" ? `Pact (${ord(u.slots.pact.level)})` : ord(Number(k));
	const META_INFO = {careful: "allies auto-succeed on the save", distant: "double range", empowered: "reroll low damage dice", extended: "double duration", heightened: "1st target: disadvantage on the save", quickened: "cast as a bonus action", subtle: "no components: can't be counterspelled", twinned: "a second target", seeking: "reroll a missed spell attack", transmuted: "change the damage type"};

	function spellMax (m) {
		const sp = m.sp; const u = cur();
		if (sp.beams) return sp.maxTargets;
		const lvl = m.slot && m.slot !== "free" ? (m.slot === "pact" ? u.slots.pact.level : Number(m.slot)) : sp.level;
		let n = sp.maxTargets;
		if (sp.perLevel && lvl > sp.perLevel.from) n += lvl - sp.perLevel.from;
		if (m.meta.includes("twinned")) n += 1;
		return n;
	}
	const needsPoint = sp => (!!sp.area && (!sp.area.self || ["cone", "line"].includes(sp.area.shape))) || ["mistyStep", "summon", "conjure"].includes(sp.fx);
	const noTarget = sp => !needsPoint(sp) && (sp.target === "self" || (sp.area && sp.area.self));

	const VARIANT_INFO = {Avenger: "ranged: Radiant Bow, 150 ft.", Defender: "melee: Radiant Mace, +2 AC, gives temporary HP", Chaos: "", Mercy: "", Wrath: ""};
	function sendCast () {
		const m = mode;
		if (m.sp.variants && !m.variant) { toast(`Choose the form first: ${m.sp.variants.join(" or ")}`); renderActions(); return; }
		cmd({t: "cast", key: m.sp.key, slot: m.slot || undefined, meta: m.meta, targets: m.chosen, point: m.point, transmute: m.transmute, variant: m.variant});
		mode = null;
	}

	function castPanel (o) {
		const m = mode; const sp = m.sp; const u = cur();
		const max = spellMax(m);
		const sorc = o.sorcery;
		const metaCost = mg => mg === "twinned" ? Math.max(1, m.slot && m.slot !== "free" ? (m.slot === "pact" ? u.slots.pact.level : Number(m.slot)) : sp.level) : ({heightened: 3, quickened: 2, seeking: 2}[mg] || 1);
		const used = m.meta.reduce((a, mg) => a + metaCost(mg), 0);
		const slotBtns = [...(sp.free ? [{key: "free", label: `Free (${sp.free})`}] : []), ...sp.slots.map(sl => ({key: sl.key, label: `${slotName(u, sl.key)} · ${sl.left}`}))];
		const metaOk = mg => {
			if (mg === "twinned" && !sp.single) return false;
			if (mg === "quickened" && (sp.time !== "action" || !S.budget.bonus || (sp.level > 0 && S.budget.castLeveled === "action"))) return false;
			if (mg === "transmuted" && !["acid", "cold", "fire", "lightning", "poison", "thunder"].includes(sp.dmgType)) return false;
			if (mg === "careful" && !(sp.area || sp.save)) return false;
			if (mg === "seeking" && !sp.attack) return false;
			return true;
		};
		const toggleMeta = mg => { const on = m.meta.includes(mg); m.meta = on ? m.meta.filter(x => x !== mg) : [...m.meta.filter(x => x === "empowered" || mg === "empowered"), mg]; if (!on && mg === "quickened") { /* fine */ } m.chosen = m.chosen.slice(0, spellMax(m)); renderActions(); draw(); };
		const chosen = m.chosen.map((id, i) => h("span", {class: "cond cond--btn cond--on", title: "Remove", on: {click: () => { m.chosen.splice(i, 1); renderActions(); draw(); }}}, `${unitById(id)?.name || "?"} ×`));
		const instr = noTarget(sp) ? "Press Cast." : needsPoint(sp) ? (sp.fx === "mistyStep" ? "Click the square to teleport to (30 ft.)." : sp.fx === "summon" ? "Click where the creature appears." : "Click on the map to place the area.") : `Click ${max > 1 ? `up to ${max} creatures${sp.beams ? " (click the same creature again for another beam)" : ""}` : "the target"}.`;
		return h("div", {class: "castp"},
			h("div", {class: "castp__h"}, h("b", null, sp.name), h("span", {class: "muted small"}, ` ${sp.level ? `${ord(sp.level)} level` : "cantrip"} · ${m.meta.includes("quickened") ? "bonus action" : sp.time}${sp.concentration ? " · concentration" : ""}`)),
			sp.level > 0 && slotBtns.length ? h("div", {class: "abtns"}, h("span", {class: "small muted"}, "Slot:"), slotBtns.map(sb => h("button", {class: `abtn ${String(m.slot) === String(sb.key) ? "abtn--sel" : ""}`, on: {click: () => { m.slot = sb.key; m.chosen = m.chosen.slice(0, spellMax(m)); renderActions(); }}}, sb.label))) : null,
			// Quickened Spell is asked every time: cast with the action or, for 2 SP, as a bonus action
			sorc && o.metamagic.some(mg => mg.id === "quickened") && metaOk("quickened") ? h("div", {class: "castp__ask"}, h("span", null, "Cast with:"),
				sp.quickOnly ? null : h("button", {class: `abtn ${!m.meta.includes("quickened") ? "abtn--sel" : ""}`, on: {click: () => { if (m.meta.includes("quickened")) toggleMeta("quickened"); }}}, "Action"),
				h("button", {class: `abtn ${m.meta.includes("quickened") ? "abtn--sel" : ""}`, disabled: !m.meta.includes("quickened") && sorc.left - used < 2, on: {click: () => { if (!m.meta.includes("quickened")) toggleMeta("quickened"); }}},
					"Bonus action", h("small", null, `Quickened Spell · 2 SP (${sorc.left - used} left)`))) : null,
			sp.variants ? h("div", {class: `castp__ask ${m.variant ? "" : "castp__ask--todo"}`}, h("span", null, sp.variantType ? "Damage type:" : sp.fx === "summon" ? "Form:" : "Choose:"), sp.variants.map(v => h("button", {class: `abtn ${m.variant === v ? "abtn--sel" : ""}`, on: {click: () => { m.variant = v; renderActions(); }}}, v, h("small", null, VARIANT_INFO[v] || "")))) : null,
			sorc && o.metamagic.some(mg => mg.id !== "quickened" && metaOk(mg.id)) ? h("div", {class: "abtns"}, h("span", {class: "small muted"}, `Metamagic (${sorc.left - used} SP left):`),
				o.metamagic.filter(mg => mg.id !== "quickened" && metaOk(mg.id)).map(mg => h("button", {class: `abtn ${m.meta.includes(mg.id) ? "abtn--sel" : ""}`, title: META_INFO[mg.id] || "", disabled: !m.meta.includes(mg.id) && sorc.left - used < metaCost(mg.id),
					on: {click: () => toggleMeta(mg.id)}}, `${mg.id[0].toUpperCase()}${mg.id.slice(1)}`, h("small", null, `${metaCost(mg.id)} SP · ${META_INFO[mg.id] || ""}`)))) : null,
			m.meta.includes("transmuted") ? h("div", {class: "abtns"}, "Damage type:", ["acid", "cold", "fire", "lightning", "poison", "thunder"].filter(x => x !== sp.dmgType).map(ty => h("button", {class: `abtn ${m.transmute === ty ? "abtn--sel" : ""}`, on: {click: () => { m.transmute = ty; renderActions(); }}}, ty))) : null,
			h("div", {class: "small"}, instr, " ", max > 1 ? h("b", null, `${m.chosen.length}/${max}`) : null),
			chosen.length ? h("div", {class: "conds"}, chosen) : null,
			h("div", {class: "abtns ve-mt"},
				!needsPoint(sp) ? h("button", {class: "btn btn--primary btn--sm", disabled: !noTarget(sp) && !m.chosen.length && sp.supported, on: {click: sendCast}}, "Cast") : null,
				h("button", {class: "btn btn--sm", on: {click: () => { mode = null; renderActions(); draw(); }}}, "Cancel")),
			sp.supported ? null : h("div", {class: "small muted"}, "No automation for this spell: the DM resolves its effect."));
	}

	/* the action bar at the bottom: who acts and what is left (the pills filter the bar), then the groups of actions */
	function renderActions () {
		const box = $("#actions");
		const c = cur();
		const cast = $("#castbox");
		if (mode?.kind !== "spell") cast.classList.add("hidden");
		const idle = (title, txt, u) => { box.classList.add("abar--idle"); rc(box, h("div", {class: "abar__who"}, h("div", {class: "abar__name"}, u ? tokenPic(u, "pic--sm") : null, h("h3", null, title)), h("p", {class: "muted small"}, txt))); };
		if (!c || S.phase !== "combat") {
			return idle(S.phase === "setup" ? "Setup" : "Combat over", S.phase === "setup" ? (me.role === "dm" ? "Drag tokens to place them, set which creatures are automatic, then Start combat. Players join with the player link." : "Select your hero on the map or in the turn order, then “Play this hero” in its details.") : "Use Reset to play again.");
		}
		const o = S.options;
		if (!iControl() || !o) return idle(c.name, S.awaiting === c.id ? "Has finished its turn: the DM is telling what happens…" : c.auto && !S.paused ? "Acting automatically…" : `Waiting for ${c.ownerName || "the DM"}.`, c);
		// "confirm turns": the automatic creature has acted and waits for the DM; what it did, to narrate it
		if (S.awaiting === c.id) {
			box.classList.remove("abar--idle");
			let from = -1;
			for (let i = S.log.length - 1; i >= 0; i--) if (S.log[i].kind === "turn" && /^— /.test(S.log[i].text || "")) { from = i; break; }
			const lines = logGroups(S.log.slice(from + 1).filter(l => l.text && !/ has finished: the DM ends the turn\.$/.test(l.text)));
			rc(box,
				h("div", {class: "abar__who"},
					h("div", {class: "abar__name"}, tokenPic(c, "pic--sm"), h("h3", null, c.name)),
					h("div", {class: "abar__wait"}, "Has finished its turn. Read what happened, tell the table, then end the turn."),
					h("button", {class: "btn btn--primary endturn endturn--go", on: {click: () => { mode = null; cmd({t: "end"}); }}}, "End turn ▶")),
				h("div", {class: "abar__groups"}, h("div", {class: "agrp agrp--story"}, h("div", {class: "agrp__t"}, `What ${c.name} did`),
					lines.length ? h("div", {class: "story log"}, lines.map(logEntry)) : h("p", {class: "small muted"}, "Nothing: it waited."))));
			return;
		}
		box.classList.remove("abar--idle");
		const b = S.budget;
		const sel = (k, id) => mode && mode.kind === k && mode.id === id ? "abtn--sel" : "";
		// every button says what it costs: the pills show only those
		const items = []; // {g: group, el, tags: [...]}
		const add = (g, tags, el) => items.push({g, el, tags: [].concat(tags)});
		if (b.action || b.attacksLeft > 0) for (const a of o.attacks) add("Attacks", "action", h("button", {class: `abtn ${sel("attack", a.id)}`, on: {click: () => setMode({kind: "attack", id: a.id, targets: a.targets})}}, a.name, h("small", null, `${fmt(a.toHit)} · ${a.damage}`)));
		if (o.basic.haste) {
			for (const a of o.attacks) add("Haste action", "action", h("button", {class: `abtn ${sel("hasteAttack", a.id)}`, on: {click: () => setMode({kind: "hasteAttack", id: a.id, targets: a.targets})}}, a.name, h("small", null, `${fmt(a.toHit)} · haste`)));
			add("Haste action", ["action", "move"], h("button", {class: "abtn", on: {click: () => cmd({t: "dash", haste: true})}}, "Dash", h("small", null, "haste")));
			add("Haste action", ["action", "move"], h("button", {class: "abtn", on: {click: () => cmd({t: "disengage", haste: true})}}, "Disengage", h("small", null, "haste")));
		}
		for (const su of o.sustained.filter(x => x.enabled)) add("Ongoing spells", su.time === "action" ? "action" : "bonus", h("button", {class: `abtn abtn--spell ${sel("sustain", su.id)}`, on: {click: () => su.auto ? cmd({t: "sustain", id: su.id}) : setMode({kind: "sustain", id: su.id, targets: su.targets, point: su.point})}}, su.name, h("small", null, `${su.time === "action" ? "action" : "bonus action"}${su.point ? " · click the map" : ""}`)));
		// bonus attacks granted this turn (Martial Arts, Flurry of Blows, Frenzy)
		if (o.bonusAtk) for (const a of o.bonusAtk.attacks) add(o.bonusAtk.name, "bonus", h("button", {class: `abtn ${sel("bonusAttack", a.id)}`, on: {click: () => setMode({kind: "bonusAttack", id: a.id, targets: a.targets})}}, a.name, h("small", null, `${o.bonusAtk.n} left`)));
		// class features: Rage, Action Surge, Ki, Lay on Hands, Channel Divinity, Wild Shape...
		for (const f of (o.features || []).filter(x => x.enabled)) {
			const tags = f.time === "bonus" ? "bonus" : f.time === "action" ? "action" : ["action", "bonus"];
			const when = f.time === "bonus" ? "bonus action" : f.time === "action" ? "action" : "free";
			if (f.variants?.length) {
				const grp = f.id === "wildShape" ? `Wild Shape (${when}${f.sub ? ` · ${f.sub}` : ""})` : "Class features";
				for (const v of f.variants) {
					const fm = (f.forms || []).find(x => x.name === v);
					add(grp, tags, h("button", {class: "abtn abtn--feat", on: {click: () => cmd({t: "feature", id: f.id, variant: v})}}, f.id === "wildShape" || v === f.name ? v : `${f.name}: ${v}`, h("small", null, fm ? `CR ${fm.cr} · ${fm.hp} HP · AC ${fm.ac}` : [when, f.sub].filter(Boolean).join(" · "))));
				}
				continue;
			}
			add("Class features", tags, h("button", {class: `abtn abtn--feat ${sel("feature", f.id)}`, on: {click: () => f.target ? setMode({kind: "feature", id: f.id, targets: f.targets}) : cmd({t: "feature", id: f.id})}}, f.name, h("small", null, [when, f.sub].filter(Boolean).join(" · "))));
		}
		// what happens on a hit: Divine Smite, Stunning Strike (kept in the hero's settings)
		if ((b.action || b.attacksLeft > 0 || o.bonusAtk) && o.riders && (o.riders.smite || o.riders.stun) && c.policy) {
			const setP = p => send({t: "cmd", cmd: {t: "policy", uid: c.id, policy: p}});
			const pick = (k, val, label, cur0) => h("button", {class: `abtn abtn--mini ${cur0 === val ? "abtn--sel" : ""}`, on: {click: () => setP({[k]: val})}}, label);
			const sm = c.policy.smite ?? "crit"; const stn = c.policy.stun ?? true;
			add("On hit", ["action", "bonus"], h("div", {class: "onhit"},
				o.riders.smite ? h("div", {class: "onhit__row"}, h("span", null, "Divine Smite:"), pick("smite", "off", "Never", sm), pick("smite", "crit", "Critical hits", sm), pick("smite", "always", "Every hit", sm)) : null,
				o.riders.stun ? h("div", {class: "onhit__row"}, h("span", null, "Stunning Strike (1 ki):"), pick("stun", false, "Off", stn), pick("stun", true, "On", stn)) : null));
		}
		for (const sp of o.spells) {
			const g = sp.level ? `${ord(sp.level)} level` : "Cantrips";
			if (sp.time === "reaction") { add("Reactions", "reaction", h("span", {class: "abtn abtn--spell abtn--info", title: "Cast automatically when it applies: set it below"}, sp.name, h("small", null, "reaction"))); continue; }
			if (!(sp.enabled || mode?.id === sp.key)) continue;
			const tag = sp.quickOnly || sp.time === "bonus" ? "bonus" : "action";
			add(g, tag, h("button", {class: `abtn abtn--spell ${sel("spell", sp.key)}`, title: sp.supported ? "" : "No automation: the DM resolves the effect",
				on: {click: () => setMode({kind: "spell", id: sp.key, sp, targets: sp.targets, chosen: [], meta: sp.quickOnly ? ["quickened"] : [], slot: sp.free ? "free" : sp.slots[0]?.key || null, variant: sp.variants && sp.fx !== "summon" ? sp.variants[0] : null})}},
				sp.name, h("small", null, [sp.quickOnly ? "bonus (quickened)" : sp.time === "bonus" ? "bonus" : sp.time, sp.range ? `${sp.range} ft.` : sp.area ? "self" : "", sp.area ? `${sp.area.size}-ft ${sp.area.shape}` : "", sp.concentration ? "C" : "", sp.free ? `free ×${sp.free}` : "", sp.supported ? "" : "manual"].filter(Boolean).join(" · "))));
		}
		for (const sp of o.specials.filter(x => x.enabled)) add("Special", "action", h("button", {class: `abtn ${sel("special", sp.id)}`, disabled: !sp.ready, on: {click: () => setMode({kind: "special", id: sp.id, sp, targets: sp.targets})}},
			sp.name, h("small", null, [sp.dc ? `DC ${sp.dc} ${sp.save?.toUpperCase()}` : "", sp.damage, sp.ready ? "" : "recharging"].filter(Boolean).join(" · "))));
		const B = o.basic;
		const basic = (on, tags, label, sub, fn, k) => { if (on) add("Actions", tags, h("button", {class: `abtn ${k ? sel(k, k) : ""}`, on: {click: fn}}, label, sub ? h("small", null, sub) : null)); };
		basic(B.dash, ["action", "move"], "Dash", "", () => cmd({t: "dash"}));
		basic(B.disengage, ["action", "move"], "Disengage", "", () => cmd({t: "disengage"}));
		basic(B.dodge, "action", "Dodge", "", () => cmd({t: "dodge"}));
		basic(B.help, "action", "Help", "", () => setMode({kind: "help", id: "help", step: 1}), "help");
		basic(B.shake, "action", "Shake awake", "", () => setMode({kind: "shake", id: "shake"}), "shake");
		basic(B.escape, "action", "Escape grapple", "", () => cmd({t: "escape"}));
		basic(B.bonusDash, ["bonus", "move"], "Dash", "bonus action", () => cmd({t: "dash", bonus: true}));
		basic(B.bonusDisengage, ["bonus", "move"], "Disengage", "bonus action", () => cmd({t: "disengage", bonus: true}));
		basic(B.secondWind, "bonus", "Second Wind", "bonus action", () => cmd({t: "secondWind"}));
		basic(B.feline, "move", "Feline Agility", "double speed this turn", () => cmd({t: "feline"}));
		basic(B.stand, "move", "Stand up", "half movement", () => cmd({t: "stand"}));
		if (B.font && b.bonus && o.sorcery) {
			for (const [k] of Object.entries(c.slots || {}).filter(([k2, s2]) => s2.used < s2.max && k2 !== "pact")) add("Font of Magic", "bonus", h("button", {class: "abtn", on: {click: () => cmd({t: "font", mode: "toPoints", slot: k})}}, `${ord(Number(k))} slot → ${k} SP`, h("small", null, "bonus action")));
			for (const [lv, cst] of [[1, 2], [2, 3], [3, 5], [4, 6], [5, 7]].filter(([, x]) => o.sorcery.left >= x)) add("Font of Magic", "bonus", h("button", {class: "abtn", on: {click: () => cmd({t: "font", mode: "toSlot", level: lv})}}, `${cst} SP → ${ord(lv)} slot`, h("small", null, "bonus action")));
		}
		const actionLeft = b.action || b.attacksLeft > 0;
		const filters = [["move", b.move > 0, `Move ${b.move} ft`], ["action", actionLeft, b.attacksLeft > 0 && !b.action ? `Attacks ${b.attacksLeft}` : "Action"], ["bonus", b.bonus, "Bonus"], ["reaction", !b.reactionUsed, "Reaction"]];
		const pill = ([k, on, txt]) => h("button", {class: `pill ${on ? "pill--on" : "pill--off"} ${abFilter === k ? "pill--sel" : ""}`, title: abFilter === k ? "Show everything again" : `Show only what uses: ${k}`,
			on: {click: () => { abFilter = abFilter === k ? null : k; renderActions(); }}}, txt);
		const shown = items.filter(it => !abFilter || it.tags.includes(abFilter));
		const groups = [...new Set(shown.map(it => it.g))];
		const own = c.owner === me.id || me.role === "dm";
		const slotTxt = Object.entries(c.slots || {}).filter(([, s2]) => s2.max).map(([k, s2]) => h("span", null, slotName(c, k), " ", h("b", null, `${s2.max - s2.used}/${s2.max}`)));
		const extra = abFilter === "move" ? h("div", {class: "abar__note"}, b.move > 0 ? `${DTTouch.isTouch() ? "Tap" : "Click"} a lit square on the map to move: ${b.move} ft left.` : "No movement left this turn.")
			: abFilter === "reaction" ? h("div", {class: "agrp"}, h("div", {class: "agrp__t"}, "Reactions (automatic)"), own && c.policy ? reactionsBox(c) : h("p", {class: "small muted"}, "—"))
			: null;
		rc(box,
			h("div", {class: "abar__who"},
				h("div", {class: "abar__name"}, tokenPic(c, "pic--sm"), h("h3", null, c.name)),
				h("div", {class: "econ"}, filters.map(pill),
					b.hasteAction ? h("span", {class: "pill pill--on"}, "Haste action") : null,
					o.sorcery ? h("span", {class: `pill ${o.sorcery.left > 0 ? "pill--on" : "pill--off"}`}, `SP ${o.sorcery.left}/${o.sorcery.max}`) : null,
					(o.res || []).filter(r => r.max < 99).map(r => h("span", {class: `pill ${r.left > 0 ? "pill--on" : "pill--off"}`, title: r.name}, `${r.name} ${r.left}/${r.max}`)),
					c.form ? h("span", {class: "pill pill--on", title: "Wild Shape"}, c.form) : null,
					c.concentration ? h("span", {class: "pill pill--on", title: "Concentration"}, `◉ ${c.concentration}`) : null),
				slotTxt.length ? h("div", {class: "slots"}, "Slots: ", slotTxt.map((x, i) => [i ? " · " : "", x])) : null,
				!actionLeft ? h("div", {class: "small muted"}, b.bonus ? "Action used: what's left this turn." : "Action and bonus action used: you can still move, or end the turn.") : null,
				h("button", {class: "btn btn--primary endturn", on: {click: () => { mode = null; abFilter = null; cmd({t: "end"}); }}}, "End turn")),
			h("div", {class: "abar__groups"},
				extra,
				groups.map(g => h("div", {class: "agrp"}, h("div", {class: "agrp__t"}, g), h("div", {class: "abtns"}, shown.filter(it => it.g === g).map(it => it.el)))),
				!groups.length && !extra ? h("div", {class: "abar__note"}, abFilter ? `Nothing left that uses: ${abFilter}.` : "Nothing left to do: move, or end the turn.") : null));
		// the spell being cast: its options float over the map
		if (mode?.kind === "spell") { rc(cast, castPanel(o)); cast.classList.remove("hidden"); }
	}

	const needsPointSafe = m => m.kind === "spell" && needsPoint(m.sp);
	function setMode (m) { mode = mode && mode.kind === m.kind && mode.id === m.id ? null : m; renderActions(); hintText(); draw(); }

	let spawning = false; // the "Add creature" list stays open while the game updates
	/* the details of the selected creature: the DM sees everything; a player sees all of their own hero,
	 * and of the others the name, how they look (description) and how they are doing */
	const fluffs = new Map();
	function fluffOf (ref) {
		const k = `${ref.name}|${ref.source}`;
		if (!fluffs.has(k)) {
			fluffs.set(k, null);
			fetch(`/api/fluff?name=${encodeURIComponent(ref.name)}&source=${encodeURIComponent(ref.source || "MM")}`).then(r => r.json()).catch(() => [])
				.then(list => { fluffs.set(k, list); if (!spawning) renderInfo(); });
		}
		return fluffs.get(k);
	}
	let descOpen = false;
	function descBox (u, dm) {
		let paras = null; let from = "";
		if (u.desc) { paras = String(u.desc).split(/\n{2,}/).map(t => ({text: t})); from = u.descByDm ? "by the DM" : u.descSrc === "bestiary" ? "from the bestiary" : u.kind === "pc" ? "from the character sheet" : ""; }
		else if (u.ref) { paras = fluffOf(u.ref); from = "from the bestiary"; }
		const body = paras === null && u.ref && !u.desc ? h("p", {class: "small muted"}, "Loading…")
			: paras?.length ? [...(descOpen ? paras : paras.slice(0, 2)).map(p => h("p", null, p.name ? h("b", null, `${p.name}. `) : null, p.text)),
				paras.length > 2 ? h("button", {class: "linkbtn small", on: {click: () => { descOpen = !descOpen; renderInfo(); }}}, descOpen ? "Less" : `More (${paras.length - 2})`) : null]
				: h("p", {class: "small muted"}, "No description.");
		const edit = dm ? (() => {
			const ta = h("textarea", {rows: 3, placeholder: u.ref ? "Your own description for the players (empty: the bestiary text)" : "Your own description for the players"}, u.descByDm ? u.desc : "");
			return h("details", {class: "dmdesc"}, h("summary", null, "Write the description for the players"), ta,
				h("div", {class: "dmrow"}, h("button", {class: "btn btn--sm", on: {click: () => dmCmd({op: "desc", uid: u.id, value: ta.value})}}, "Save"),
					u.descByDm ? h("button", {class: "btn btn--sm", on: {click: () => dmCmd({op: "desc", uid: u.id, value: ""})}}, u.ref ? "Back to the bestiary text" : "Remove") : null));
		})() : null;
		return h("div", {class: "desc"}, h("div", {class: "grp__t"}, "Description", from ? h("span", {class: "muted"}, ` · ${from}`) : null), body, edit,
			dm && u.dmNote ? h("div", {class: "dmnote"}, h("div", {class: "grp__t"}, "Your notes (NPC folder)"), h("p", null, u.dmNote)) : null);
	}
	function renderInfo () {
		if (spawning) return;
		const box = $("#info");
		const u = unitById(selected) || cur();
		if (!u) { rc(box, h("p", {class: "muted small"}, "Select a creature on the map or in the turn order.")); return; }
		const dm = me.role === "dm";
		const mineU = u.owner === me.id;
		const full = dm || (mineU && u.hp != null);
		const st = statusOf(u);
		const sideTxt = u.side === "party" ? (u.ownerName ? `Played by ${u.ownerName}` : u.kind === "pc" ? "Hero · nobody plays it" : "Ally") : u.side === "neutral" ? "Neutral" : "Enemy";
		const head = h("div", {class: "det__head"}, tokenPic(u, "pic--lg"),
			h("div", {class: "det__txt"}, h("h3", null, u.name),
				h("div", {class: "small muted"}, [sideTxt, full ? u.classes : null, dm && u.cr != null ? `CR ${u.cr}` : null].filter(Boolean).join(" · ")),
				h("div", {class: "det__chips"}, h("span", {class: `chip chip--${st}`}, st), u.concentration ? h("span", {class: "chip"}, `◉ ${u.concentration}`) : null, u.hidden && dm ? h("span", {class: "chip"}, "hidden") : null)));
		const conds = dm ? h("div", {class: "conds"}, CONDS.map(cn => h("span", {class: `cond cond--btn ${u.conditions.includes(cn) ? "cond--on" : ""}`, on: {click: () => dmCmd({op: "cond", uid: u.id, name: cn, on: !u.conditions.includes(cn)})}}, cn)))
			: u.conditions.length ? h("div", {class: "conds"}, u.conditions.map(cn => h("span", {class: "cond"}, cn))) : null;
		const claim = !dm && u.side === "party" && u.kind === "pc" && !u.owner && !u.dead ? h("button", {class: "btn btn--primary", style: "width:100%;margin-top:8px", on: {click: () => send({t: "claim", uid: u.id})}}, "Play this hero") : null;
		if (!full) { rc(box, h("div", {class: "card"}, head, conds, claim, descBox(u, false))); return; }
		const stats = u.mods ? h("div", {class: "stats"}, ["str", "dex", "con", "int", "wis", "cha"].map(a => h("div", null, a.toUpperCase(), h("b", null, fmt(u.mods[a]))))) : null;
		const hpIn = h("input", {type: "number", value: u.hp ?? 0});
		rc(box, h("div", {class: "card"},
			head,
			h("div", {class: "det__nums"}, h("div", null, h("small", null, "HP"), h("b", null, `${u.hp}/${u.maxHp}`), u.temp ? h("small", null, ` +${u.temp}`) : null), h("div", null, h("small", null, "AC"), h("b", null, u.ac)), h("div", null, h("small", null, "Speed"), h("b", null, `${u.speed} ft`))),
			u.hitDice ? h("div", {class: "small hd"}, "Hit dice: ", u.hitDice.map(d => `d${d.faces} ${d.max - d.used}/${d.max}`).join(" · "),
				S.rest?.kind === "short" && (dm || mineU) && !u.dead ? u.hitDice.filter(d => d.used < d.max).map(d => h("button", {class: "btn btn--sm", style: "margin-left:6px", disabled: u.hp >= u.maxHp,
					title: u.hp >= u.maxHp ? "Hit points are full" : `Roll d${d.faces} + CON and regain that many HP`, on: {click: () => send({t: "hitDie", uid: u.id, faces: d.faces})}}, `Spend d${d.faces}`)) : null) : null,
			u.hp != null && u.hp <= 0 && u.kind === "pc" && !u.dead ? h("div", {class: "small"}, `Death saves: ${u.death.s} ✓ / ${u.death.f} ✗${u.stable ? " (stable)" : ""}`) : null,
			stats, conds,
			dm ? h("div", {class: "dmrow"}, "HP", hpIn, h("button", {class: "btn btn--sm", on: {click: () => dmCmd({op: "hp", uid: u.id, value: hpIn.value})}}, "Set"),
				h("button", {class: `btn btn--sm ${u.auto ? "btn--on" : ""}`, on: {click: () => dmCmd({op: "auto", uid: u.id, value: !u.auto})}}, u.auto ? "Auto: on" : "Auto: off"),
				h("button", {class: "btn btn--sm", on: {click: () => dmCmd({op: "hide", uid: u.id, value: !u.hidden})}}, u.hidden ? "Reveal" : "Hide"),
				u.side === "party" ? h("select", {style: "width:auto", on: {change: e => send({t: "claim", uid: u.id, owner: e.target.value || null})}},
					h("option", {value: ""}, "DM / nobody"), Object.entries(S.players).map(([pid, p]) => h("option", {value: pid, selected: u.owner === pid}, p.name))) : null,
				h("button", {class: "btn btn--sm", on: {click: () => { if (confirm(`Remove ${u.name}?`)) dmCmd({op: "remove", uid: u.id}); }}}, "Remove"),
				h("button", {class: `btn btn--sm ${dmVision ? "btn--on" : ""}`, title: "Show what this creature can see", on: {click: () => { dmVision = !dmVision; renderInfo(); draw(); }}}, "Vision"),
				h("button", {class: "btn btn--sm", on: {click: () => tokenPicker(u)}}, "Token…"),
				h("button", {class: "btn btn--sm", title: "Use your own picture for this creature, in this game only", on: {click: () => uploadToken(u)}}, "Upload…"),
				u.tokenCustom ? h("button", {class: "btn btn--sm", title: "Back to the original token / portrait", on: {click: () => dmCmd({op: "tokenReset", uid: u.id})}}, "Default") : null) : null,
			canTurn(u) ? h("div", {class: "dmrow"}, "Facing",
				h("button", {class: "btn btn--sm", title: "Turn left (Q)", on: {click: () => turnUnit(unitById(u.id), -45)}}, "⟲"),
				h("button", {class: "btn btn--sm", title: "Turn right (E)", on: {click: () => turnUnit(unitById(u.id), 45)}}, "⟳"),
				h("span", {class: "small muted"}, "Q / E · Shift + wheel")) : null,
			dm ? h("div", {class: "dmrow"}, "Size",
				h("select", {style: "width:auto", on: {change: e => dmCmd({op: "size", uid: u.id, value: e.target.value})}}, [["T", "Tiny"], ["S", "Small"], ["M", "Medium"], ["L", "Large"], ["H", "Huge"], ["G", "Gargantuan"]].map(([k, l]) => h("option", {value: k, selected: (u.sizeCat || ({1: "M", 2: "L", 3: "H", 4: "G"})[u.size]) === k}, l))),
				u.token ? h("span", {class: "small muted"}, "Token") : null,
				u.token ? h("input", {type: "range", min: 25, max: 300, step: 5, value: Math.round((u.tokenScale || 1) * 100), style: "width:110px", title: "Token size",
					on: {input: e => { const x = unitById(u.id); if (x) { x.tokenScale = Number(e.target.value) / 100; draw(); } }, change: e => dmCmd({op: "tokenScale", uid: u.id, value: Number(e.target.value) / 100})}}) : null) : null,
			descBox(u, dm),
			dm && u.statblock ? statBlock(u.statblock) : null,
			(mineU || dm) && u.policy ? reactionsBox(u) : null,
			mineU && !dm ? h("div", {class: "dmrow"}, h("button", {class: "btn btn--sm", on: {click: () => send({t: "release", uid: u.id})}}, "Release hero")) : null));
	}

	/* ---------- 5e stat block (DM) ---------- */
	const tagTxt = t => String(t ?? "").replace(/\{@(\w+)\s*([^}]*)\}/g, (m, tag, body) => {
		const p = body.split("|");
		if (tag === "atk") return ({mw: "Melee Weapon Attack:", rw: "Ranged Weapon Attack:", "mw,rw": "Melee or Ranged Weapon Attack:", ms: "Melee Spell Attack:", rs: "Ranged Spell Attack:"})[p[0]] || "Attack:";
		if (tag === "hit") return `+${p[0]}`;
		if (tag === "h") return "Hit: ";
		if (tag === "recharge") return `(Recharge ${p[0] || 6}${p[0] && p[0] !== "6" ? "–6" : ""})`;
		if (tag === "dc") return `DC ${p[0]}`;
		return p[2] || p[0];
	});
	const ents = e => { if (e == null) return ""; if (typeof e === "string") return tagTxt(e); if (Array.isArray(e)) return e.map(ents).join(" "); if (e.items) return e.items.map(x => (x.name ? `${x.name}. ` : "") + ents(x.entry || x.entries || "")).join(" "); return (e.name ? `${e.name}. ` : "") + ents(e.entries || e.entry || ""); };
	const SZ = {T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan"};
	const AL = {L: "lawful", N: "neutral", C: "chaotic", G: "good", E: "evil", U: "unaligned", A: "any alignment"};
	const ALS = {"L,NX,C,NY,E": "any non-good alignment", "NX,C,G,NY,E": "any non-lawful alignment", "L,NX,C,NY,G": "any non-evil alignment", "L,NX,C,G,NY": "any non-evil alignment", "L,NX,NY,C,G": "any non-evil alignment", "L,NX,C,E": "any evil alignment", "L,NX,C,G": "any good alignment", "C,G,NY,E": "any chaotic alignment", "L,G,NY,E": "any lawful alignment", "NX,NY,N": "neutral", "N": "neutral"};
	const alignTxt = a => {
		if (!a?.length) return "";
		if (a.some(x => typeof x === "object")) return a.map(x => typeof x === "object" ? (x.special || `${alignTxt(x.alignment)}${x.chance ? ` (${x.chance}%)` : ""}`) : alignTxt([x])).join(" or ");
		const k = a.join(","); if (ALS[k]) return ALS[k];
		if (a.includes("A")) return "any alignment";
		if (a.includes("U")) return "unaligned";
		return [...new Set(a.map(x => ({L: "lawful", C: "chaotic", G: "good", E: "evil", N: "neutral", NX: "neutral", NY: "neutral"})[x] || x))].join(" ");
	};
	const modS = n => { const m = Math.floor((n - 10) / 2); return `${n} (${m >= 0 ? "+" : ""}${m})`; };
	function statBlock (m) {
		const type = typeof m.type === "object" ? `${m.type.type}${m.type.tags ? ` (${m.type.tags.map(t => t.tag || t).join(", ")})` : ""}` : m.type;
		const al = alignTxt(m.alignment);
		const ac = (m.ac || []).map(a => typeof a === "number" ? a : `${a.ac}${a.from ? ` (${tagTxt(a.from.join(", "))})` : ""}`).join(", ");
		const spd = Object.entries(m.speed || {}).filter(([k]) => k !== "canHover").map(([k, v]) => `${k === "walk" ? "" : `${k} `}${typeof v === "object" ? v.number : v} ft.`).join(", ");
		const kv = (o) => Object.entries(o || {}).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} ${v}`).join(", ");
		const list = a => (a || []).map(x => typeof x === "string" ? x : x.special || [x.note, ...(x.resist || x.immune || x.vulnerable || [])].filter(Boolean).join(" ")).join(", ");
		const line = (k, v) => v ? h("div", null, h("b", null, `${k} `), v) : null;
		const sect = (title, arr) => arr?.length ? [h("div", {class: "sb__h"}, title), ...arr.map(x => h("p", null, x.name ? h("b", null, h("i", null, `${tagTxt(x.name)}. `)) : null, ents(x.entries || x.headerEntries || [])))] : null;
		const spells = (m.spellcasting || []).map(sc => h("p", null, h("b", null, h("i", null, `${sc.name}. `)), ents(sc.headerEntries),
			sc.will ? h("div", null, `At will: ${sc.will.map(tagTxt).join(", ")}`) : null,
			sc.daily ? Object.entries(sc.daily).map(([k, v]) => h("div", null, `${k.replace("e", "")}/day each: ${v.map(tagTxt).join(", ")}`)) : null,
			sc.spells ? Object.entries(sc.spells).map(([lv, v]) => h("div", null, `${lv === "0" ? "Cantrips (at will)" : `${ord(Number(lv))} level${v.slots ? ` (${v.slots} slots)` : ""}`}: ${v.spells.map(tagTxt).join(", ")}`)) : null));
		return h("details", {class: "sb", open: true}, h("summary", null, "Stat block"),
			h("div", {class: "sb__name"}, m.name), h("div", {class: "sb__sub"}, `${(m.size || []).map(x => SZ[x]).join("/")} ${type}${al ? `, ${al}` : ""}`),
			h("div", {class: "sb__rule"}),
			line("Armor Class", ac), line("Hit Points", m.hp ? `${m.hp.average ?? ""} ${m.hp.formula ? `(${m.hp.formula})` : m.hp.special || ""}` : ""), line("Speed", spd),
			h("div", {class: "sb__rule"}),
			h("div", {class: "sb__abil"}, ["str", "dex", "con", "int", "wis", "cha"].map(a => h("div", null, h("b", null, a.toUpperCase()), modS(m[a] ?? 10)))),
			h("div", {class: "sb__rule"}),
			line("Saving Throws", kv(m.save)), line("Skills", kv(m.skill)), line("Damage Vulnerabilities", list(m.vulnerable)), line("Damage Resistances", list(m.resist)), line("Damage Immunities", list(m.immune)),
			line("Condition Immunities", list(m.conditionImmune)), line("Senses", [...(m.senses || []), `passive Perception ${m.passive ?? "—"}`].map(tagTxt).join(", ")),
			line("Languages", (m.languages || []).join(", ") || "—"), line("Challenge", typeof m.cr === "object" ? m.cr.cr : m.cr),
			h("div", {class: "sb__rule"}),
			sect(null, m.trait)?.slice(1), spells,
			sect("Actions", m.action), sect("Bonus Actions", m.bonus), sect("Reactions", m.reaction), sect("Legendary Actions", m.legendary),
			h("div", {class: "small muted"}, `${m.source}${m.page ? ` p. ${m.page}` : ""}`));
	}

	/* ---------- add a creature from the bestiary (DM): every monster, grouped by type, filter by name ---------- */
	let bestiary = null; let spawnSide = "enemy"; let spawnOpen = new Set();
	async function spawnDialog () {
		const box = $("#info");
		spawning = false;
		const inp = h("input", {placeholder: "Filter by name (e.g. owlbear, bandit captain)", style: "width:100%;flex:1"});
		const res = h("div", {class: "spawnlist"}, h("div", {class: "muted small"}, "Loading the bestiary… (the first time can take a minute)"));
		const side = h("select", {style: "width:auto", on: {change: e => { spawnSide = e.target.value; }}}, [["enemy", "Enemy"], ["party", "Ally"], ["neutral", "Neutral"]].map(([v, l]) => h("option", {value: v, selected: spawnSide === v}, l)));
		rc(box, h("h3", null, "Add creature"), h("div", {class: "dmrow"}, inp), h("div", {class: "dmrow"}, "Side", side, h("button", {class: "btn btn--sm", on: {click: () => { spawning = false; renderInfo(); }}}, "Close")),
			h("div", {class: "small muted"}, "Click a creature to add it (near the square under the mouse, or the map centre)."), res);
		inp.focus(); spawning = true;
		if (!bestiary) bestiary = await fetch("/api/monsters").then(r => r.json()).catch(() => []);
		const show = () => {
			const q = inp.value.trim().toLowerCase();
			const list = q ? bestiary.filter(m => m.name.toLowerCase().includes(q)) : bestiary;
			const groups = new Map();
			for (const m of list) { if (!groups.has(m.type)) groups.set(m.type, []); groups.get(m.type).push(m); }
			rc(res, list.length ? [...groups].map(([type, ms]) => {
				const d = h("details", {class: "spawngrp", open: !!q || spawnOpen.has(type)},
					h("summary", null, `${type[0].toUpperCase()}${type.slice(1)}`, h("small", null, ` ${ms.length}`)),
					ms.map(m => h("button", {class: "abtn", on: {click: () => { send({t: "spawn", name: m.name, source: m.source, side: spawnSide, x: hover?.[0], y: hover?.[1]}); toast(`${m.name} added`); }}},
						m.name, h("small", null, `CR ${m.cr ?? "?"} · ${({T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan"})[m.size] || ""} · ${m.source}`))));
				d.addEventListener("toggle", () => { if (!q) d.open ? spawnOpen.add(type) : spawnOpen.delete(type); });
				return d;
			}) : h("div", {class: "muted small"}, "No creature with that name."));
		};
		let t = null;
		inp.oninput = () => { clearTimeout(t); t = setTimeout(show, 150); };
		show();
	}

	/* the DM's own picture for one creature of this game: shrunk to 512 px in the browser, then sent to the server */
	function uploadToken (u) {
		const inp = h("input", {type: "file", accept: "image/png,image/jpeg,image/webp", style: "display:none"});
		document.body.append(inp);
		inp.onchange = async () => {
			const f = inp.files[0]; inp.remove(); if (!f) return;
			try {
				const im = await createImageBitmap(f);
				const k = Math.min(1, 512 / Math.max(im.width, im.height));
				const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
				c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
				const blob = await new Promise(r => c.toBlob(r, "image/png"));
				if (ONLINE) { const url = await DTOnline.picture(ONLINE, blob); dmCmd({op: "token", uid: u.id, value: url, custom: true}); toast(`New token for ${u.name}`); return; }
				const r = await fetch(`/api/upload?room=${encodeURIComponent(conn.room)}&key=${encodeURIComponent(conn.dmKey || "")}&uid=${encodeURIComponent(u.id)}`, {method: "POST", body: blob});
				if (!r.ok) throw new Error(await r.text());
				toast(`New token for ${u.name}`);
			} catch (e) { toast(`Upload failed: ${e.message}`); }
		};
		inp.click();
	}

	async function tokenPicker (u) {
		const q = prompt("Search the art pack for a token (e.g. goblin, skeleton archer):", u.name.replace(/ \d+$/, ""));
		if (!q) return;
		const res = await fetch(`/api/assets/search?q=${encodeURIComponent(q)}`).then(r => r.json());
		if (!res.length) { toast("No image found in the art pack."); return; }
		const box = $("#info");
		rc(box, h("h3", null, `Token for ${u.name}`), h("div", {class: "tokgrid"}, res.map(r => h("img", {src: r.url, title: r.name, on: {click: async () => { dmCmd({op: "token", uid: u.id, value: ONLINE ? await DTOnline.picture(ONLINE, r.url) : r.url}); renderInfo(); }}}))),
			h("button", {class: "btn btn--sm", on: {click: renderInfo}}, "Cancel"));
	}

	function reactionsBox (u) {
		const pol = u.policy;
		const set = p => send({t: "cmd", cmd: {t: "policy", uid: u.id, policy: p}});
		const chk = (k, label, show = true) => show ? h("label", {class: "chk"}, h("input", {type: "checkbox", checked: !!pol[k], on: {change: e => set({[k]: e.target.checked})}}), label) : null;
		const hasCs = (u.spells || []).some(sp => /^Counterspell/.test(sp.name)); const hasSh = (u.spells || []).some(sp => /^Shield\|/.test(sp.key));
		return h("div", {class: "react"}, h("div", {class: "grp__t"}, "Reactions (automatic)"),
			chk("opportunity", "Opportunity attacks"),
			chk("shield", "Shield when it turns a hit into a miss", hasSh),
			hasCs ? h("label", {class: "chk"}, "Counterspell enemy spells of level ", h("select", {style: "width:auto;padding:1px 4px", on: {change: e => set({counterspell: Number(e.target.value)})}},
				[[0, "never"], [1, "1+"], [2, "2+"], [3, "3+"], [4, "4+"], [5, "5+"], [6, "6+"]].map(([v, l]) => h("option", {value: v, selected: Number(pol.counterspell || 0) === v}, l)))) : null,
			chk("favored", "Favored by the Gods on a failed save / missed attack", !!u.favored),
			chk("uncanny", "Uncanny Dodge: halve the damage of a hit", !!u.cf?.uncannyDodge),
			chk("deflect", "Deflect Missiles against ranged weapon hits", !!u.cf?.deflect),
			chk("cutting", "Cutting Words when it turns a hit into a miss", !!u.cf?.cuttingWords),
			chk("rebuke", "Hellish Rebuke against who damages you", (u.spells || []).some(sp => /^Hellish Rebuke\|/.test(sp.key))),
			u.cf?.smite ? h("label", {class: "chk"}, "Divine Smite ", h("select", {style: "width:auto;padding:1px 4px", on: {change: e => set({smite: e.target.value})}},
				[["off", "never"], ["crit", "on critical hits"], ["always", "on every hit"]].map(([v, l]) => h("option", {value: v, selected: (pol.smite ?? "crit") === v}, l)))) : null,
			chk("stun", "Stunning Strike on every melee hit (1 ki)", !!u.cf?.stunning));
	}

	/* the combat log: newest first. Every action is one entry: a sentence in plain words (what happened), and under it
	 * all the data (rolls, damage, saves). Turns are blocks with their header. */
	function logGroups (lines) {
		const items = []; const byEv = new Map();
		for (const l of lines) {
			if (!l.text) continue;
			if (l.ev != null) {
				let g = byEv.get(l.ev);
				if (!g) { g = {ev: l.ev, sum: null, lines: []}; byEv.set(l.ev, g); items.push(g); }
				if (l.kind === "sum") g.sum = l; else g.lines.push(l);
			} else items.push({line: l});
		}
		return items;
	}
	function logEntry (it) {
		if (it.line) return h("div", {class: `lg-line k-${it.line.kind || "text"}`}, it.line.text.trim());
		const det = it.lines.filter(l => l.text.trim() && (!it.sum || l.text.trim() !== it.sum.text.trim()));
		const kinds = it.lines.map(l => l.kind);
		const tone = kinds.includes("death") ? "death" : kinds.includes("crit") ? "crit" : "";
		return h("div", {class: `lg-ev ${tone ? `lg-ev--${tone}` : ""}`},
			h("div", {class: "lg-sum"}, it.sum ? it.sum.text : det[0]?.text.trim() || ""),
			det.length ? h("div", {class: "lg-det"}, det.map(l => h("div", {class: `k-${l.kind || "text"}`}, l.text.trim()))) : null);
	}
	function renderLog () {
		const box = $("#log");
		const atTop = box.scrollTop < 20;
		// blocks: a turn (its header) and what happened in it; the newest block and entry first
		const blocks = []; let cur = {head: null, items: []};
		for (const it of logGroups(S.log)) {
			const k = it.line?.kind;
			if (k === "turn" && /^— /.test(it.line.text) || k === "header") { if (cur.head || cur.items.length) blocks.push(cur); cur = {head: it.line, items: []}; }
			else cur.items.push(it);
		}
		if (cur.head || cur.items.length) blocks.push(cur);
		rc(box, ...blocks.reverse().map(b => h("div", {class: "lg-block"},
			b.head ? h("div", {class: `lg-head k-${b.head.kind}`}, b.head.text.replace(/^— | —$/g, ""), b.head.kind === "turn" && b.head.round ? h("span", {class: "lg-round"}, `round ${b.head.round}`) : null) : null,
			...b.items.slice().reverse().map(logEntry))));
		if (atTop) box.scrollTop = 0;
	}

	function hintText () {
		const touch = DTTouch.isTouch();
		let t = touch ? "Pinch: zoom · drag: pan" : "Wheel: zoom · right-drag: pan";
		if (mode?.kind === "attack") t = `${touch ? "Tap" : "Click"} a highlighted creature to attack${touch ? "" : " · Esc to cancel"}`;
		else if (mode?.kind === "spell") t = (needsPoint(mode.sp) ? "Click on the map" : noTarget(mode.sp) ? "Press Cast" : "Click highlighted creatures") + " · Esc to cancel";
		else if (mode?.kind === "special") t = (mode.sp.area ? "Click where to place the area" : "Click a highlighted creature") + " · Esc to cancel";
		else if (mode?.kind === "sustain" && mode.point) t = "Click a square on the map · Esc to cancel";
		else if (["sustain", "hasteAttack", "feature", "bonusAttack"].includes(mode?.kind)) t = "Click a highlighted creature · Esc to cancel";
		else if (mode?.kind === "shake") t = "Click the creature to shake awake";
		else if (mode?.kind === "help") t = mode.step === 1 ? "Click the ally you help" : "Click the enemy";
		else if (iControl()) t = `${touch ? "Tap" : "Click"} a lit square to move · ` + t;
		else if (me?.role === "dm" && S?.phase === "setup") t = "Drag tokens to place them · " + t;
		$("#hint").textContent = t;
	}

	/* ====================== map rendering ====================== */

	const cv = $("#map"); const ctx = cv.getContext("2d");
	let view = {s: 40, ox: 20, oy: 20};
	let mapLayer = null;
	function resize () { const r = cv.getBoundingClientRect(); cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio; draw(); }
	window.addEventListener("resize", resize);
	// the action bar and the panels change size with what they show: the map follows
	new ResizeObserver(() => { if (S) resize(); }).observe(document.querySelector(".center"));
	function fitView () {
		const r = cv.getBoundingClientRect();
		const s = Math.max(16, Math.min((r.width - 20) / S.map.w, (r.height - 20) / S.map.h));
		view = {s, ox: (r.width - s * S.map.w) / 2, oy: (r.height - s * S.map.h) / 2};
	}
	const toCell = (px, py) => [Math.floor((px - view.ox) / view.s), Math.floor((py - view.oy) / view.s)];

	// the map is drawn once by maprender.js (shared with the map editor), then reused every frame
	let artImgs = null;
	async function buildMapLayer () {
		if (!artImgs) artImgs = await DTMap.loadArt();
		if (Object.values(artImgs).some(l => l.length) || S.units.some(u => u.token)) $("#credit").classList.remove("hidden");
		const propImgs = await DTMap.loadProps(S.map);
		mapLayer = DTMap.build(S.map, {theme: S.scenario.theme, artImgs, propImgs});
		draw();
	}
	const rand = DTMap.rand;

	const portraits = new Map();
	// pictures are shrunk once to at most 512 px (FA art can be 4000 px and several MB) and kept as canvases the GPU reuses;
	// the grey version for the dead is made once too (ctx.filter is very slow)
	const TEX = 512;
	const imgOf = (src, gray = false) => {
		if (!src) return null;
		let e = portraits.get(src);
		if (!e) {
			e = {ready: false, img: null, gray: null}; portraits.set(src, e);
			const im = new Image();
			if (/^https?:/.test(src)) im.crossOrigin = "anonymous";   // pictures of an online session (other server)
			im.onload = () => {
				const k = Math.min(1, TEX / Math.max(im.naturalWidth, im.naturalHeight));
				const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
				const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(im, 0, 0, c.width, c.height);
				e.img = c; e.ready = true; draw();
			};
			im.src = src;
		}
		if (!e.ready) return null;
		if (!gray) return e.img;
		if (!e.gray) {
			const c = document.createElement("canvas"); c.width = e.img.width; c.height = e.img.height;
			const g = c.getContext("2d"); g.drawImage(e.img, 0, 0);
			try { const d = g.getImageData(0, 0, c.width, c.height); const a = d.data; for (let i = 0; i < a.length; i += 4) { const v = (a[i] * .3 + a[i + 1] * .59 + a[i + 2] * .11) * .55; a[i] = a[i + 1] = a[i + 2] = v; } g.putImageData(d, 0, 0); } catch (err) { /* keep colour */ }
			e.gray = c;
		}
		return e.gray;
	};
	const portrait = (u, gray) => imgOf(u.portrait, gray);
	const tokenImg = (u, gray) => imgOf(u.token?.url || (typeof u.token === "string" ? u.token : null), gray);

	function areaCells (area, origin, point) {
		const out = [];
		const sz = area.size / 5;
		for (let y = 0; y < S.map.h; y++) for (let x = 0; x < S.map.w; x++) {
			const px = x + .5; const py = y + .5;
			let inside = false;
			if (area.shape === "sphere" || area.shape === "cylinder") inside = Math.hypot(px - (point[0] + .5), py - (point[1] + .5)) <= sz + .01;
			else if (area.shape === "cube") inside = x >= point[0] && x < point[0] + sz && y >= point[1] && y < point[1] + sz;
			else {
				const [ox, oy] = origin; const vx = point[0] + .5 - ox; const vy = point[1] + .5 - oy; const vl = Math.hypot(vx, vy) || 1;
				const wx = px - ox; const wy = py - oy; const along = (wx * vx + wy * vy) / vl; const across = Math.abs(wx * vy - wy * vx) / vl;
				inside = area.shape === "cone" ? along > 0 && along <= sz + .01 && across <= along / 2 + .35 : along > 0 && along <= sz + .01 && across <= (area.width || 5) / 10 + .15;
			}
			if (inside) out.push([x, y]);
		}
		return out;
	}

	// draw() asks for a frame; many calls in the same frame (mouse, state, pictures loading) cost one redraw
	let framePending = false;
	function draw () { if (framePending) return; framePending = true; requestAnimationFrame(() => { framePending = false; drawNow(); }); }
	function drawNow () {
		window.__dtFrames = (window.__dtFrames || 0) + 1;
		if (!S || !mapLayer) return;
		const dpr = devicePixelRatio;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, cv.width, cv.height);
		ctx.imageSmoothingEnabled = true;
		const s = view.s;
		ctx.drawImage(mapLayer, view.ox, view.oy, S.map.w * s, S.map.h * s);
		const c = cur();
		const X = x => view.ox + x * s; const Y = y => view.oy + y * s;
		// reachable squares
		if (iControl() && !mode && S.options?.move) {
			for (const [x, y, cost] of S.options.move) { ctx.fillStyle = cost > (S.budget.move - (S.budget.speed || 0) * 0) ? "rgba(255,255,255,.05)" : "rgba(120,190,255,.16)"; ctx.fillRect(X(x) + 1, Y(y) + 1, s - 2, s - 2); }
			if (hover) { const m = S.options.move.find(([x, y]) => x === hover[0] && y === hover[1]); if (m) { ctx.strokeStyle = "#9fd0ff"; ctx.lineWidth = 2; ctx.strokeRect(X(m[0]) + 1, Y(m[1]) + 1, s - 2, s - 2); ctx.fillStyle = "#fff"; ctx.font = `${Math.max(10, s * .28)}px sans-serif`; ctx.fillText(`${m[2]} ft`, X(m[0]) + 3, Y(m[1]) + s * .32); } }
		}
		// area template
		if (mode && mode.sp && !mode.sp.area && needsPointSafe(mode) && hover && c) {
			ctx.strokeStyle = "rgba(160,210,255,.6)"; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.arc(X(c.x + c.size / 2), Y(c.y + c.size / 2), ((mode.sp.range || 30) / 5 + c.size / 2) * s, 0, 7); ctx.stroke(); ctx.setLineDash([]);
			ctx.fillStyle = "rgba(160,210,255,.35)"; ctx.fillRect(X(hover[0]), Y(hover[1]), s, s);
		}
		if (mode && mode.sp?.area && hover && c) {
			const area = mode.sp.area;
			const self = area.self || mode.kind === "special" && ["cone", "line"].includes(area.shape);
			const origin = [c.x + c.size / 2, c.y + c.size / 2];
			const pt = area.shape === "sphere" && area.self ? [c.x, c.y] : hover;
			const cellsIn = areaCells(area, origin, pt);
			ctx.fillStyle = "rgba(255,110,40,.38)"; ctx.strokeStyle = "rgba(255,170,90,.9)"; ctx.lineWidth = 1;
			for (const [x, y] of cellsIn) { ctx.fillRect(X(x), Y(y), s, s); ctx.strokeRect(X(x) + .5, Y(y) + .5, s - 1, s - 1); }
			if (!self && mode.sp.range) { ctx.strokeStyle = "rgba(255,200,120,.5)"; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.arc(X(origin[0]), Y(origin[1]), (mode.sp.range / 5 + c.size / 2) * s, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
		}
		// units
		const now = performance.now();
		const sorted = [...S.units].sort((a, b) => (a.dead ? -1 : 0) - (b.dead ? -1 : 0));
		let moving = false;
		for (const u of sorted) {
			const dsp = displayOf(u, now);
			if (dsp) { anim.set(u.id, {x: dsp.x, y: dsp.y}); moving = true; }
			else {
				// no walk queued (the DM dragged it, setup...): a short glide
				const a = anim.get(u.id) || {x: u.x, y: u.y};
				const nx = a.x + (u.x - a.x) * 0.25; const ny = a.y + (u.y - a.y) * 0.25;
				const done = Math.abs(nx - u.x) < .02 && Math.abs(ny - u.y) < .02;
				anim.set(u.id, done ? {x: u.x, y: u.y} : {x: nx, y: ny});
				if (!done) moving = true;
			}
			const p = anim.get(u.id);
			ctx.save(); if (dsp && dsp.alpha < 1) ctx.globalAlpha = Math.max(0, dsp.alpha);
			const cx = X(p.x + u.size / 2); const cy = Y(p.y + u.size / 2); const r = s * u.size * .42;
			const chosenN = mode?.chosen ? mode.chosen.filter(i => i === u.id).length : 0;
			const targetable = mode?.targets?.includes(u.id) || (mode?.kind === "help" && (mode.step === 1 ? u.side === c?.side && u.id !== c.id : u.side !== c?.side));
			if (u.dead) { ctx.globalAlpha = .45; }
			const col = u.side === "party" ? "#3d79c2" : u.side === "enemy" ? "#b33a2e" : "#8a8a8a";
			const hasArt = !portrait(u) && tokenImg(u);
			// no side-coloured ring: art tokens stand on their own (they bring their shadow); discs and portraits get a soft shadow only
			if (!hasArt) { ctx.fillStyle = "rgba(0,0,0,.45)"; ctx.beginPath(); ctx.arc(cx + 2, cy + 3, r, 0, 7); ctx.fill(); }
			if (!hasArt && !portrait(u)) { ctx.fillStyle = u.dead ? "#333" : "#1b1712"; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); }
			const im = portrait(u); const tk = !im ? tokenImg(u) : null;
			if (im) { ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.clip(); ctx.drawImage(u.dead ? portrait(u, true) : im, cx - r, cy - r, 2 * r, 2 * r); ctx.restore(); }
			else if (tk) {
				// art-pack token: drawn at its own scale (FA "ScaleNNN" art overflows the creature's squares), resizable by the DM,
				// and turned to where the creature faces (the art looks down, towards the bottom of the map, at 0°)
				const R = s * (u.token?.scale || u.size) * (u.tokenScale || 1) * .5;
				const ang = facingOf(u, dsp, now);
				ctx.save();
				ctx.translate(cx, cy); if (ang) ctx.rotate(ang * Math.PI / 180);
				ctx.drawImage(u.dead ? tokenImg(u, true) : tk, -R, -R, 2 * R, 2 * R); ctx.restore();
			}
			else { ctx.fillStyle = u.dead ? "#777" : u.side === "party" ? "#9cc3f0" : u.side === "enemy" ? "#f0a198" : "#efe3cc"; ctx.font = `bold ${Math.max(10, r * .8)}px Georgia`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(u.dead ? "×" : u.name.split(/\s+/).map(w => w[0]).filter(ch => /[A-Za-z]/.test(ch)).slice(0, 2).join("") + (u.name.match(/ (\d+)$/)?.[1] || ""), cx, cy + 1); }
			if (u.id === S.current) { ctx.strokeStyle = "#ffd36b"; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
			if (u.id === selected) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, r + 3, 0, 7); ctx.stroke(); }
			if (targetable) { ctx.strokeStyle = "#ff6b4a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, 7); ctx.stroke(); }
			if (chosenN) { ctx.fillStyle = "#ffd36b"; ctx.beginPath(); ctx.arc(cx + r * .8, cy - r * .8, Math.max(7, s * .18), 0, 7); ctx.fill(); ctx.fillStyle = "#000"; ctx.font = `bold ${Math.max(9, s * .22)}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(chosenN), cx + r * .8, cy - r * .8 + 1); }
			// hp bar and conditions
			if (!u.dead) {
				const frac = u.hp != null ? Math.max(0, u.hp / u.maxHp) : u.status === "healthy" ? 1 : u.status === "bloodied" ? .45 : 0;
				ctx.fillStyle = "#000a"; ctx.fillRect(cx - r, cy + r + 2, 2 * r, 4);
				ctx.fillStyle = frac < .35 ? "#c2473a" : frac < .7 ? "#d7a548" : "#5aa35a"; ctx.fillRect(cx - r, cy + r + 2, 2 * r * frac, 4);
				if (u.conditions.length) { ctx.fillStyle = "#e6c06b"; ctx.font = `${Math.max(9, s * .22)}px sans-serif`; ctx.textAlign = "center"; ctx.fillText(u.conditions.map(cn => cn[0].toUpperCase()).join(""), cx, cy - r - 4); }
				if (u.hidden) { ctx.fillStyle = "#fff9"; ctx.font = `${Math.max(9, s * .22)}px sans-serif`; ctx.fillText("hidden", cx, cy - r - 4); }
			}
			ctx.globalAlpha = 1; ctx.restore();
			if (s >= 26 && (hover && hover[0] >= u.x && hover[0] < u.x + u.size && hover[1] >= u.y && hover[1] < u.y + u.size)) {
				ctx.font = "12px sans-serif"; ctx.textAlign = "center"; const w = ctx.measureText(u.name).width + 10;
				ctx.fillStyle = "#000c"; ctx.fillRect(cx - w / 2, cy - r - 24, w, 16); ctx.fillStyle = "#fff"; ctx.fillText(u.name, cx, cy - r - 12);
			}
		}
		// lingering areas
		for (const z of S.zones || []) {
			const o = unitById(z.owner); if (!o) continue;
			if (z.kind === "spiritGuardians") { const p = anim.get(o.id) || o; ctx.fillStyle = "rgba(255,230,140,.10)"; ctx.strokeStyle = "rgba(255,230,140,.5)"; ctx.beginPath(); ctx.arc(X(p.x + o.size / 2), Y(p.y + o.size / 2), (3 + o.size / 2) * s, 0, 7); ctx.fill(); ctx.stroke(); }
			if (z.point && z.area && !["stinkingCloud", "spiritGuardians"].includes(z.kind)) {
				const col = {fire: "255,120,40", radiant: "255,235,150", slashing: "210,210,230", piercing: "120,200,90", poison: "150,190,60", cold: "120,170,255", bludgeoning: "120,90,160", lightning: "160,200,255"}[z.type] || "180,160,255";
				ctx.fillStyle = `rgba(${col},.08)`; ctx.strokeStyle = `rgba(${col},.4)`; ctx.setLineDash([5, 4]);
				if (z.area.shape === "cube") { const n = z.area.size / 5; ctx.fillRect(X(z.point.x), Y(z.point.y), n * s, n * s); ctx.strokeRect(X(z.point.x), Y(z.point.y), n * s, n * s); }
				else { ctx.beginPath(); ctx.arc(X(z.point.x + .5), Y(z.point.y + .5), (z.area.size / 5 + .5) * s, 0, 7); ctx.fill(); ctx.stroke(); }
				ctx.setLineDash([]);
			}
			if (z.kind === "stinkingCloud" && z.point) { ctx.fillStyle = "rgba(150,190,60,.10)"; ctx.beginPath(); ctx.arc(X(z.point.x + .5), Y(z.point.y + .5), (z.area.size / 5 + .5) * s, 0, 7); ctx.fill(); }
		}
		// vision: squares the viewer's characters can't see are darker (never black)
		const vis = visibleCells();
		if (vis) {
			// one pixel per square, drawn scaled up in a single call
			if (shade.set !== vis) {
				const W = S.map.w; const H = S.map.h;
				const c = shade.cv || document.createElement("canvas"); c.width = W; c.height = H;
				const g = c.getContext("2d"); const d = g.createImageData(W, H);
				for (let i = 0; i < W * H; i++) if (!vis.has(i)) { d.data[i * 4] = 5; d.data[i * 4 + 1] = 5; d.data[i * 4 + 2] = 15; d.data[i * 4 + 3] = 140; }
				g.putImageData(d, 0, 0); shade.cv = c; shade.set = vis;
			}
			ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(shade.cv, X(0), Y(0), S.map.w * s, S.map.h * s); ctx.restore();
		}
		if (drawFx(now)) moving = true;
		if (turning) { moving = true; turning = false; }
		// floating numbers
		for (let i = floaters.length - 1; i >= 0; i--) {
			const f = floaters[i]; const age = (now - f.t) / 1400;
			if (age > 1) { floaters.splice(i, 1); continue; }
			ctx.globalAlpha = 1 - age; ctx.fillStyle = f.color; ctx.font = `bold ${Math.max(12, s * .45)}px Georgia`; ctx.textAlign = "center";
			ctx.fillText(f.text, X(f.x), Y(f.y) - age * s * 1.2); ctx.globalAlpha = 1; moving = true;
		}
		if (moving) draw();
	}

	/* ====================== line of sight ====================== */

	const OPAQUE = new Set(["#", "p"]); // same as the rules engine: trees and creatures give cover, they don't block sight
	let visCache = {key: null, set: null};
	const shade = {cv: null, set: null};
	function viewers () {
		if (!S) return [];
		if (me.role === "dm") { const u = unitById(selected); return u && dmVision ? [u] : []; }
		const mine = S.units.filter(u => u.owner === me.id && !u.dead && (u.hp == null || u.hp > 0));
		return mine.length ? mine : S.units.filter(u => u.side === "party" && !u.dead && (u.hp == null || u.hp > 0));
	}
	function visibleCells () {
		const vs = viewers();
		if (!vs.length) return null;
		const key = vs.map(u => `${u.id}:${u.x},${u.y},${u.vision}`).join("|");
		if (visCache.key === key) return visCache.set;
		const set = new Set(); const W = S.map.w; const H = S.map.h;
		const tileAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? "#" : S.map.tiles[y][x];
		for (const u of vs) {
			const R = (u.vision || 60) / 5; const cx = u.x + u.size / 2; const cy = u.y + u.size / 2;
			for (let y = Math.max(0, Math.floor(cy - R - 1)); y <= Math.min(H - 1, Math.ceil(cy + R)); y++) for (let x = Math.max(0, Math.floor(cx - R - 1)); x <= Math.min(W - 1, Math.ceil(cx + R)); x++) {
				if (Math.hypot(x + .5 - cx, y + .5 - cy) > R + .5) continue;
				// walk the line from the eyes to the square: opaque squares block what lies behind them
				const n = Math.ceil(Math.hypot(x + .5 - cx, y + .5 - cy) * 3); let ok = true;
				for (let i = 1; i < n; i++) { const px = Math.floor(cx + (x + .5 - cx) * i / n); const py = Math.floor(cy + (y + .5 - cy) * i / n); if ((px !== x || py !== y) && !(px >= u.x && px < u.x + u.size && py >= u.y && py < u.y + u.size) && OPAQUE.has(tileAt(px, py))) { ok = false; break; } }
				if (ok) set.add(y * W + x);
			}
		}
		visCache = {key, set};
		return set;
	}
	let dmVision = false;

	/* ====================== spell and attack animations ====================== */

	const FXC = {fire: "#ff7a2a", cold: "#9fe0ff", lightning: "#fff36b", force: "#c58bff", radiant: "#ffe590", necrotic: "#7fd17a", acid: "#a6f03c", poison: "#7ccf3a", thunder: "#dfe6ff", psychic: "#ff7ad9", heal: "#8fe08f", magic: "#d9b8ff", piercing: "#efe6d6", slashing: "#efe6d6", bludgeoning: "#efe6d6"};
	const fxq = []; let fxNext = 0;
	function queueFx (f) {
		const now = performance.now();
		const t0 = Math.max(now, fxNext);
		const dur = f.type === "move" ? Math.min(2600, 170 * (f.path.length - 1)) : {bolt: 520, arrow: 380, slash: 360, touch: 420, area: 900, heal: 900, cast: 600, teleport: 1100, shield: 700, summon: 900, cond: 600}[f.type] || 600;
		const e = {...f, t0, dur, color: FXC[f.dmg] || (f.type === "heal" ? FXC.heal : FXC.magic)};
		if (f.type === "move" || f.type === "teleport") { if (!walks.has(f.to)) walks.set(f.to, []); walks.get(f.to).push(e); }
		if (f.type !== "move") fxq.push(e);
		fxNext = t0 + (["cast", "cond"].includes(f.type) ? 160 : ["move", "teleport"].includes(f.type) ? dur : dur * .7);
	}
	let turning = false;
	const shownFacing = new Map(); // uid -> angle on screen (turns smoothly towards the target angle)
	function facingOf (u, dsp, now) {
		let target = u.facing || 0;
		if (dsp?.dir != null) target = dsp.dir;
		let a = shownFacing.has(u.id) ? shownFacing.get(u.id) : target;
		let d = ((target - a) % 360 + 540) % 360 - 180;
		a = Math.abs(d) < 1 ? target : a + d * .25; if (Math.abs(d) >= 1) turning = true;
		shownFacing.set(u.id, a);
		return a;
	}
	/* where a unit is drawn now: walking along its path square by square, or fading out and in when it teleports */
	const walks = new Map(); // uid -> queued move/teleport animations
	function displayOf (u, now) {
		const q = walks.get(u.id);
		while (q?.length && now > q[0].t0 + q[0].dur) q.shift();
		if (!q?.length) { walks.delete(u.id); return null; }
		const w = q[0];
		const k = Math.max(0, (now - w.t0) / w.dur);
		if (w.type === "teleport") return k < .5 ? {x: w.a.x, y: w.a.y, alpha: 1 - k * 2} : {x: w.b.x, y: w.b.y, alpha: (k - .5) * 2};
		const n = w.path.length - 1; const f = k * n; const i = Math.min(n - 1, Math.floor(f)); const t = f - i;
		const ease = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // a little step per square
		const a = w.path[i]; const b = w.path[i + 1];
		return {x: a[0] + (b[0] - a[0]) * (.35 * t + .65 * ease), y: a[1] + (b[1] - a[1]) * (.35 * t + .65 * ease), alpha: 1, dir: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI - 90};
	}
	const posOf = id => { const u = unitById(id); if (!u) return null; const a = anim.get(u.id) || u; return [a.x + u.size / 2, a.y + u.size / 2, u.size]; };
	function drawFx (now) {
		const s = view.s; const X = x => view.ox + x * s; const Y = y => view.oy + y * s;
		let active = false;
		for (let i = fxq.length - 1; i >= 0; i--) {
			const f = fxq[i]; const k = (now - f.t0) / f.dur;
			if (k < 0) { active = true; continue; }
			if (k > 1) { fxq.splice(i, 1); continue; }
			active = true;
			const a = f.from ? posOf(f.from) : null; const b = f.to ? posOf(f.to) : null;
			// particles (fx.js): started once, when the effect's turn in the queue comes
			if (!f.started && f.type !== "teleport") { f.started = true; const d = window.DTFx ? DTFx.start(f, a, b, f.t0) : 0; if (d > f.dur) f.dur = d; }
			ctx.save(); ctx.globalCompositeOperation = "lighter";
			if (f.type === "teleport" && f.a && f.b) {
				// silvery mist: swirls in where the creature vanishes, then bursts where it reappears
				const sz = (b?.[2] || 1);
				for (const [pt, out] of [[f.a, true], [f.b, false]]) {
					const kk = out ? Math.min(1, k * 1.6) : Math.max(0, (k - .4) / .6); if (kk <= 0) continue;
					const cx0 = X(pt.x + sz / 2); const cy0 = Y(pt.y + sz / 2);
					const g3 = ctx.createRadialGradient(cx0, cy0, 0, cx0, cy0, s * sz * (out ? .9 - kk * .5 : .3 + kk * .6));
					g3.addColorStop(0, `rgba(235,240,255,${(out ? kk : 1 - kk) * .9})`); g3.addColorStop(1, "rgba(160,170,255,0)");
					ctx.globalAlpha = 1; ctx.fillStyle = g3; ctx.beginPath(); ctx.arc(cx0, cy0, s * sz, 0, 7); ctx.fill();
					for (let j = 0; j < 14; j++) {
						const ang = j / 14 * 6.28 + (out ? kk * 4 : -kk * 2); const rr = s * sz * (out ? .9 * (1 - kk) + .1 : .15 + kk * .8) * (.6 + .4 * rand(j, 5));
						ctx.globalAlpha = (out ? 1 - kk * .6 : 1 - kk) * .85; ctx.fillStyle = j % 3 ? "#dfe6ff" : "#b8c4ff";
						ctx.beginPath(); ctx.arc(cx0 + Math.cos(ang) * rr, cy0 + Math.sin(ang) * rr - (out ? 0 : kk * s * .2), s * (.05 + .05 * rand(5, j)), 0, 7); ctx.fill();
					}
				}
				// a faint streak between the two points
				if (k > .3 && k < .7) { ctx.globalAlpha = (1 - Math.abs(k - .5) * 5) * .5; ctx.strokeStyle = "#cfd8ff"; ctx.lineWidth = 2; ctx.setLineDash([3, 6]); ctx.beginPath(); ctx.moveTo(X(f.a.x + sz / 2), Y(f.a.y + sz / 2)); ctx.lineTo(X(f.b.x + sz / 2), Y(f.b.y + sz / 2)); ctx.stroke(); ctx.setLineDash([]); }
			}
			ctx.restore();
		}
		if (window.DTFx && DTFx.draw(ctx, now, view, (S.zones || []).filter(z => z.point || z.kind === "spiritGuardians"), posOf)) active = true;
		return active;
	}

	/* ====================== input ====================== */

	let drag = null; let pan = null;
	cv.addEventListener("contextmenu", e => e.preventDefault());
	cv.addEventListener("wheel", e => {
		e.preventDefault();
		if (e.shiftKey) { const u = unitById(selected); if (canTurn(u)) { turnUnit(u, (e.deltaY || e.deltaX) > 0 ? 15 : -15); return; } }
		const r = cv.getBoundingClientRect(); const mx = e.clientX - r.left; const my = e.clientY - r.top;
		const ns = Math.max(12, Math.min(90, view.s * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
		view.ox = mx - (mx - view.ox) * ns / view.s; view.oy = my - (my - view.oy) * ns / view.s; view.s = ns; draw();
	}, {passive: false});
	cv.addEventListener("mousedown", e => {
		const r = cv.getBoundingClientRect(); const [x, y] = toCell(e.clientX - r.left, e.clientY - r.top);
		if (e.button === 2 || e.button === 1) { pan = {x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy}; return; }
		const u = unitAt(x, y);
		if (me.role === "dm" && S.phase !== "combat" && u && !mode) { drag = {uid: u.id}; return; }
	});
	window.addEventListener("mousemove", e => {
		if (pan) { view.ox = pan.ox + e.clientX - pan.x; view.oy = pan.oy + e.clientY - pan.y; draw(); return; }
		const r = cv.getBoundingClientRect();
		if (e.target !== cv && !drag) return;
		const c = toCell(e.clientX - r.left, e.clientY - r.top);
		if (!hover || c[0] !== hover[0] || c[1] !== hover[1]) { hover = c; draw(); }
	});
	window.addEventListener("mouseup", e => {
		if (pan) { pan = null; return; }
		if (drag) {
			const r = cv.getBoundingClientRect(); const [x, y] = toCell(e.clientX - r.left, e.clientY - r.top);
			const u = unitById(drag.uid);
			if (!u || u.x !== x || u.y !== y) dmCmd({op: "place", uid: drag.uid, x, y});
			drag = null;
		}
	});
	cv.addEventListener("click", e => {
		if (!S) return;
		const r = cv.getBoundingClientRect(); const [x, y] = toCell(e.clientX - r.left, e.clientY - r.top);
		const u = unitAt(x, y);
		if (mode) {
			const c = cur();
			if (mode.kind === "attack" && u && mode.targets.includes(u.id)) { cmd({t: "attack", attack: mode.id, target: u.id}); if (!(S.budget.attacksLeft > 1) && !S.budget.action) mode = null; return; }
			if (mode.kind === "spell") {
				const sp = mode.sp;
				if (needsPoint(sp)) { mode.point = {x, y}; sendCast(); return; }
				if (noTarget(sp)) return;
				if (u && (mode.targets.includes(u.id) || (mode.meta.includes("distant") && sp.farTargets?.includes(u.id)))) {
					const max = spellMax(mode);
					if (!sp.beams && mode.chosen.includes(u.id)) { mode.chosen = mode.chosen.filter(i => i !== u.id); renderActions(); draw(); return; }
					mode.chosen.push(u.id);
					if (max === 1 || mode.chosen.length >= max) { sendCast(); return; }
					renderActions(); draw();
				}
				return;
			}
			if (mode.kind === "special") {
				if (mode.sp.area) { send({t: "cmd", cmd: {uid: S.current, t: "special", id: mode.id, point: {x, y}}}); mode = null; return; }
				if (u && mode.targets.includes(u.id)) { send({t: "cmd", cmd: {uid: S.current, t: "special", id: mode.id, targets: [u.id]}}); mode = null; }
				return;
			}
			if (mode.kind === "sustain" && mode.point) { cmd({t: "sustain", id: mode.id, point: {x, y}}); mode = null; return; }
			if (mode.kind === "sustain" && u && mode.targets.includes(u.id)) { cmd({t: "sustain", id: mode.id, targets: [u.id]}); mode = null; return; }
			if (mode.kind === "feature" && u && mode.targets.includes(u.id)) { cmd({t: "feature", id: mode.id, targets: [u.id]}); mode = null; return; }
			if (mode.kind === "bonusAttack" && u && mode.targets.includes(u.id)) { const left = S.options?.bonusAtk?.n || 0; cmd({t: "attack", attack: mode.id, target: u.id, bonusAtk: true}); if (left <= 1) mode = null; return; }
			if (mode.kind === "hasteAttack" && u && mode.targets.includes(u.id)) { cmd({t: "attack", attack: mode.id, target: u.id, haste: true}); mode = null; return; }
			if (mode.kind === "shake" && u) { cmd({t: "shake", target: u.id}); mode = null; return; }
			if (mode.kind === "help" && u) {
				if (mode.step === 1 && u.side === c.side && u.id !== c.id) { mode.ally = u.id; mode.step = 2; hintText(); draw(); return; }
				if (mode.step === 2 && u.side !== c.side) { cmd({t: "help", ally: mode.ally, target: u.id}); mode = null; return; }
			}
			return;
		}
		if (u) { selected = u.id; spawning = false; renderInfo(); renderOrder(); draw(); if (!(iControl() && u.id === S.current)) showDetails(true); }
		if (iControl() && S.options.move.some(([mx, my]) => mx === x && my === y)) cmd({t: "move", x, y});
	});
	// phones and tablets: one finger pans, two fingers zoom, a tap is a click, the DM drags tokens during setup
	DTTouch.attach(cv, {view: () => view, redraw: () => draw(), minS: 12, maxS: 90, isDragging: () => !!drag});
	/* turning a token: Q / E (45°, with Shift 15°), Shift + mouse wheel, or the buttons on the card */
	const canTurn = u => u && !u.dead && (me.role === "dm" || u.owner === me.id) && (portrait(u) ? false : !!tokenImg(u));
	function turnUnit (u, by) {
		if (!canTurn(u)) return;
		const deg = (((u.facing || 0) + by) % 360 + 360) % 360;
		u.facing = deg; draw();
		send({t: "face", uid: u.id, deg});
	}
	window.addEventListener("keydown", e => {
		if (document.activeElement && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
		if (e.key === "q" || e.key === "Q" || e.key === "e" || e.key === "E") { const u = unitById(selected) || (iControl() ? cur() : null); if (u) turnUnit(u, (e.key.toLowerCase() === "q" ? -1 : 1) * (e.shiftKey ? 15 : 45)); }
	});
	window.addEventListener("keydown", e => { if (e.key === "Escape") { mode = null; renderActions(); hintText(); draw(); } if (e.key === " " && iControl() && document.activeElement === document.body) { e.preventDefault(); cmd({t: "end"}); } });
	function unitAt (x, y) { return [...S.units].reverse().find(u => !u.dead && x >= u.x && x < u.x + u.size && y >= u.y && y < u.y + u.size) || S.units.find(u => x >= u.x && x < u.x + u.size && y >= u.y && y < u.y + u.size); }

	/* ====================== panels: the log (left), the details (right); on phones both slide in ====================== */

	const small = () => matchMedia("(max-width: 820px)").matches;
	const game = $("#game");
	try { if (localStorage.getItem("dndt:nolog") === "1") game.classList.add("game--nolog"); } catch (e) { /* private mode */ }
	function closeDrawers () { game.classList.remove("game--log-open", "game--det-open"); $("#scrim").classList.add("hidden"); }
	function toggleLog () {
		if (small()) { const open = !game.classList.contains("game--log-open"); closeDrawers(); if (open) { game.classList.add("game--log-open"); $("#scrim").classList.remove("hidden"); const l = $("#log"); l.scrollTop = 0; } return; }
		game.classList.toggle("game--nolog");
		try { localStorage.setItem("dndt:nolog", game.classList.contains("game--nolog") ? "1" : "0"); } catch (e) { /* private mode */ }
		requestAnimationFrame(resize);
	}
	/** on phones: the details of the selected creature slide in from the right */
	function showDetails (open = true) {
		if (!small()) return;
		closeDrawers();
		if (open) { game.classList.add("game--det-open"); $("#scrim").classList.remove("hidden"); }
	}
	$("#btnLog").onclick = toggleLog; $("#btnLogClose").onclick = toggleLog;
	$("#btnDetails").onclick = () => showDetails(!game.classList.contains("game--det-open"));
	$("#btnDetClose").onclick = closeDrawers; $("#scrim").onclick = closeDrawers;
	$("#btnMenu").onclick = e => { e.stopPropagation(); $(".top").classList.toggle("top--open"); };
	document.addEventListener("click", e => { if (!e.target.closest(".top")) $(".top").classList.remove("top--open"); });
	// a tool of the menu opens its dialog in the details panel
	document.querySelector(".top").addEventListener("click", e => {
		const b = e.target.closest("button, label"); if (!b) return;
		$(".top").classList.remove("top--open");
		if (["btnLibChar", "btnSpawn", "btnNext"].includes(b.id)) setTimeout(() => showDetails(true), 0);
	});

	/* ====================== top bar ====================== */

	$("#btnStart").onclick = () => dmCmd({op: "start"});
	$("#btnShort").onclick = () => { if (confirm("Short rest (1 hour)? Pact slots, Second Wind and similar come back; then each hero can spend hit dice from their card.")) send({t: "rest", kind: "short"}); };
	$("#btnLong").onclick = () => { if (confirm("Long rest (8 hours)? Hit points, spell slots and abilities come back, and half of the hit dice.")) send({t: "rest", kind: "long"}); };
	$("#btnEndRest").onclick = () => send({t: "rest", kind: "end"});
	// next fight: one of this level not won yet, or one of the next level (the levels of the dungeon board)
	$("#btnNext").onclick = async () => {
		const d = await fetch(`/api/lib/dungeons/${encodeURIComponent(S.dungeon.id)}`).then(r => r.json()).catch(() => null);
		if (!d) return;
		const fs = d.fights || [];
		if (fs.every(f => !f.level)) fs.forEach((f, i) => { f.level = i + 1; });
		const lv = S.dungeon.level || 1; const done = new Set([...(d.done || []), S.dungeon.fightId]);
		const same = fs.filter(f => (f.level || 1) === lv && !done.has(f.id));
		const nextLv = Math.min(...fs.filter(f => (f.level || 1) > lv).map(f => f.level || 1));
		const next = fs.filter(f => (f.level || 1) === nextLv);
		const foes = S.units.filter(u => u.side === "enemy" && !u.dead && (u.hp == null || u.hp > 0)).length;
		const box = $("#info"); spawning = true;
		const opt = f => h("button", {class: "abtn", on: {click: () => { spawning = false; send({t: "nextFight", fight: f.id}); }}}, f.name || "Fight",
			h("small", null, `Level ${f.level || 1}${d.levelNames?.[f.level] ? ` · ${d.levelNames[f.level]}` : ""} · ${(f.enemies || []).length} creatures${(d.done || []).includes(f.id) ? " · won" : ""}`));
		rc(box, h("h3", null, "Next fight"),
			h("p", {class: "small muted"}, "The heroes keep their hit points and spent resources.", foes && S.phase !== "ended" ? ` ${foes} enemies are still standing here.` : ""),
			same.length ? [h("div", {class: "small", style: "color:var(--gold);margin-top:8px"}, `Still on level ${lv}`), h("div", {class: "spawnlist"}, same.map(opt))] : null,
			next.length ? [h("div", {class: "small", style: "color:var(--gold);margin-top:8px"}, `Level ${nextLv}${d.levelNames?.[nextLv] ? ` · ${d.levelNames[nextLv]}` : ""}`), h("div", {class: "spawnlist"}, next.map(opt))] : null,
			!same.length && !next.length ? h("p", null, "That was the last fight of the dungeon.") : null,
			h("button", {class: "btn btn--sm", style: "margin-top:8px", on: {click: () => { spawning = false; renderInfo(); }}}, "Cancel"));
	};
	$("#btnSpawn").onclick = () => spawnDialog();
	$("#btnPause").onclick = () => send({t: "pause", value: !S.paused});
	$("#btnConfirm").onclick = () => send({t: "confirm", value: !S.confirm});
	$("#btnReset").onclick = () => { if (confirm("Restart this scenario? Imported characters are kept.")) send({t: "reset"}); };
	// a campaign's players use the campaign link (they pick their hero there); a quick battle uses the game code
	$("#btnInvite").onclick = async () => {
		if (ONLINE) { const url = await DTOnline.playerLink(ONLINE); try { await navigator.clipboard.writeText(url); toast("Online player link copied"); } catch (e) { prompt("Online player link:", url); } return; }
		const me0 = await fetch("/api/me").then(r => r.json()).catch(() => ({}));
		const base = /^(localhost|127\.|\[::1\])/.test(location.hostname) && me0.lan?.length ? me0.lan[0] : location.origin;
		const d = S.dungeon ? await fetch(`/api/lib/dungeons/${encodeURIComponent(S.dungeon.id)}`).then(r => r.json()).catch(() => null) : null;
		const url = S.dungeon ? `${base}/join/${S.dungeon.id}/${d?.invite || ""}` : `${base}/?room=${S.room}`;
		try { await navigator.clipboard.writeText(url); toast(`Player link copied: ${url}`); } catch (e) { prompt("Player link:", url); }
	};
	$("#btnUndo").onclick = () => { if (S.undo) send({t: "undo"}); };
	// characters of the library (Characters page): DM and players can bring one into the game
	/** the DM places a hero a player brought (kept in the campaign too), or declines it */
	async function placeOffer (o) {
		const msg = {t: "import", char: o.char, owner: o.by && S.players[o.by] ? o.by : null, keep: !!S.dungeon};
		if (ONLINE) { if (!(await onlineOp(msg))) return; } else send(msg);
		send({t: "offerDone", id: o.id});
		toast(`${o.char.name} is on the map: drag them where they start`);
	}
	function offersPanel () {
		const offers = S.offers || [];
		if (!offers.length) { offersOpen = false; spawning = false; renderInfo(); return; }
		offersOpen = true; spawning = true;
		rc($("#info"), h("h3", null, "Heroes the players brought"),
			h("p", {class: "small muted"}, "Place them on the map (they join the party", S.dungeon ? " and stay in the campaign" : "", "), then drag them where they start."),
			h("div", {class: "spawnlist"}, offers.map(o => h("div", {class: "offer"},
				o.char.token || o.char.portrait ? h("img", {src: o.char.token || o.char.portrait, alt: ""}) : h("span", {class: "offer__ph"}, (o.char.name || "?")[0]),
				h("span", {class: "offer__txt"}, h("b", null, o.char.name), h("small", null, (o.char.classes || []).map(x => `${x.name} ${x.level}`).join(" / ")), h("small", null, `brought by ${o.byName}`)),
				h("button", {class: "btn btn--sm btn--primary", on: {click: () => placeOffer(o)}}, "Place"),
				h("button", {class: "btn btn--sm", on: {click: () => { if (confirm(`Leave ${o.char.name} out of this fight?`)) send({t: "offerDone", id: o.id, declined: true}); }}}, "Decline")))),
			h("button", {class: "btn btn--sm", on: {click: () => { offersOpen = false; spawning = false; renderInfo(); }}}, "Close"));
	}
	$("#btnOffers").onclick = () => { offersPanel(); showDetails(true); };
	$("#btnLibChar").onclick = async () => {
		const list = await fetch("/api/lib/characters").then(r => r.json()).catch(() => []);
		const box = $("#info");
		spawning = true;
		const waiting = me.role === "dm" ? S.offers || [] : [];
		rc(box, h("h3", null, "Add a character"),
			waiting.length ? h("div", null, h("div", {class: "small", style: "color:var(--gold)"}, "Brought by the players"),
				h("div", {class: "spawnlist"}, waiting.map(o => h("button", {class: "abtn", on: {click: async () => { spawning = false; await placeOffer(o); renderInfo(); }}},
					o.char.name, h("small", null, `${(o.char.classes || []).map(x => `${x.name} ${x.level}`).join(" / ")} · ${o.byName}`)))),
				h("div", {class: "small", style: "color:var(--gold);margin-top:8px"}, "Characters page")) : null,
			list.length ? h("div", {class: "spawnlist"}, list.map(c => h("button", {class: "abtn", on: {click: () => { send({t: "import", char: {...c, libraryId: c.id}}); toast(`${c.name} joins`); spawning = false; renderInfo(); }}},
				c.token ? h("img", {src: c.token, style: "width:28px;height:28px;object-fit:contain;vertical-align:middle;margin-right:6px"}) : null, c.name || "Unnamed",
				h("small", null, (c.classes || []).map(x => `${x.name} ${x.level}`).join(" / "))))) : h("p", {class: "muted small"}, "No characters yet: make them in the Characters page."),
			h("button", {class: "btn btn--sm", on: {click: () => { spawning = false; renderInfo(); }}}, "Close"));
	};
	$("#importFile").onchange = async e => {
		const f = e.target.files[0]; e.target.value = "";
		if (!f) return;
		let char;
		try { char = JSON.parse(await f.text()); } catch (err) { toast("Not a character JSON"); return; }
		if (!char || !Array.isArray(char.classes)) { toast("This is not a character of the 5etools Characters builder"); return; }
		send(me.role === "dm" ? {t: "import", char} : {t: "offer", char});
		if (me.role !== "dm") toast(`${char.name || "Your hero"} is sent to the DM, who places them on the map`);
	};
	/* ---- online: the DM's buttons, saving into the campaign, joining as a player ---- */
	let syncT = null; let syncKey = null;
	/** the party's status goes back into the campaign a few seconds after something happens */
	function syncSoon () {
		if (!(ONLINE && me?.role === "dm" && ONLINE.dungeon) || syncT) return;
		const k = `${S.phase}|${S.round}|${S.log.length ? S.log[S.log.length - 1].i : 0}`;
		if (k === syncKey) return;
		syncT = setTimeout(async () => { syncT = null; syncKey = k; try { await DTOnline.sync(ONLINE, ONLINE.dungeon); } catch (e) { /* next time */ } }, 4000);
	}
	$("#btnNewLink").onclick = async () => {
		if (!confirm("Make a new player link?\n\nThe old link stops working and every player now in the game is sent out. Send the new link only to the players you want back.")) return;
		try {
			const r = await DTOnline.newInvite(ONLINE, ONLINE.dungeon);
			const url = await DTOnline.playerLink(ONLINE);
			try { await navigator.clipboard.writeText(url); toast(`New link copied${r.kicked ? ` · ${r.kicked} sent out` : ""}`); } catch (e) { prompt("New online player link:", url); }
		} catch (e) { toast(e.message); }
	};
	$("#btnEndOnline").onclick = async () => {
		if (!confirm("End the online session?\n\nThe party's status is saved into the campaign, then the session is deleted from the server and the players are sent out.")) return;
		try { ws.onclose = null; await DTOnline.end(ONLINE, ONLINE.dungeon); } catch (e) { toast(e.message); }
		location.href = ONLINE.dungeon ? `/dungeons.html?dungeon=${encodeURIComponent(ONLINE.dungeon)}` : "/dm.html";
	};
	let bringChar = null;
	/** the players' page of an online game: their name (and their own character, if they bring one), then into the fight */
	async function onlineJoin () {
		const box = document.querySelector("#lobby .landing__in");
		const info = await fetch(`${ONLINE.server}/s/${ONLINE.id}/info?k=${encodeURIComponent(ONLINE.invite || "")}`).then(async r => ({ok: r.ok, ...(await r.json().catch(() => ({})))})).catch(() => ({ok: false, error: "The session server can't be reached."}));
		if (!info.ok) {
			box.replaceChildren(h("div", {class: "camp", style: "max-width:520px;margin:0 auto;text-align:center;align-items:center"},
				h("h1", null, info.expired ? "This link doesn't work any more" : "This online game is over"), h("p", {class: "muted"}, info.error || "Ask your DM for a new link.")));
			return;
		}
		const name = h("input", {maxlength: 30, placeholder: "Your name", value: store.get("name") || ""});
		const brought = h("span", {class: "note"}, "Optional: the DM places your hero on the map.");
		const file = h("input", {type: "file", accept: ".json,application/json", hidden: true, on: {change: async e => {
			const f = e.target.files[0]; e.target.value = ""; if (!f) return;
			try {
				const c = JSON.parse(await f.text());
				if (!c || !Array.isArray(c.classes) || !c.name) throw new Error();
				bringChar = c; brought.textContent = `${c.name} (${c.classes.map(x => `${x.name} ${x.level}`).join(" / ")}) goes to the DM when you join.`;
			} catch (err) { bringChar = null; brought.textContent = "That is not a character of the 5etools Characters builder (.json)."; }
		}}});
		const go = e => { e?.preventDefault(); const n = name.value.trim(); if (!n) { name.focus(); return; } store.set("name", n); connect(ONLINE.id, "player", null, n); };
		box.replaceChildren(h("div", {class: "title__in"}, h("img", {class: "title__logo", src: "logo.svg", alt: ""}), h("h1", {class: "title__name"}, "Behold")),
			h("form", {class: "camp", style: "max-width:520px;margin:0 auto", on: {submit: go}},
				h("div", {class: "note"}, "ONLINE GAME"), h("h1", null, info.title || "Behold"),
				h("p", {class: "muted", style: "margin:0"}, info.phase === "combat" ? `Fight in progress · round ${info.round}` : info.phase === "ended" ? "The fight is over" : "The DM is getting the fight ready"),
				h("label", {class: "field", style: "margin-top:10px"}, h("span", null, "What should the table call you?"), name),
				h("div", {class: "bring"}, h("button", {class: "bigbtn bigbtn--ghost bigbtn--sm", type: "button", on: {click: () => file.click()}}, "Bring my character (.json)"), brought, file),
				h("button", {class: "bigbtn bigbtn--blue", type: "submit"}, "Join the game →"),
				h("p", {class: "note"}, "Then pick your hero: tap it on the map or in the turn order, and “Play this hero”. A character you bring appears once the DM places it.")));
		name.focus();
		if (name.value && params.get("auto") === "1") go();
	}
	if (ONLINE && ONLINE.dmKey) {
		// the DM's own game page (served by the DM's app): the invite key comes from the campaign
		if (ONLINE.dungeon) fetch(`/api/lib/dungeons/${encodeURIComponent(ONLINE.dungeon)}`).then(r => r.json()).then(d => { if (d.online?.id === ONLINE.id) ONLINE.invite = d.online.invite; }).catch(() => {});
		connect(ONLINE.id, "dm", ONLINE.dmKey, "DM");
	} else if (ONLINE) {
		$("#btnLibChar").classList.add("hidden");
		onlineJoin();
	}
	else if (PLAY) {
		// the players' page opened without a game link
		document.querySelector("#lobby .landing__in").replaceChildren(h("div", {class: "camp", style: "max-width:520px;margin:0 auto;text-align:center;align-items:center"},
			h("h1", null, "Behold · online games"),
			h("p", {class: "muted"}, "Open the link your Dungeon Master sent you to join the game."),
			h("a", {class: "bigbtn bigbtn--ghost", href: "../"}, "About Behold")));
	}
	// reopening the DM link (or coming from the Dungeons page) goes straight into the game
	else if (params.get("room") && params.get("dm")) connect(params.get("room"), "dm", params.get("dm"), "DM");
	// coming from the campaign page: straight into the fight with the name chosen there
	else if (params.get("room") && params.get("campaign")) {
		const camp = store.get(`campaign:${params.get("campaign")}`) || {};
		connect(params.get("room").toUpperCase(), "player", null, camp.name || store.get("name") || "Player");
		$("#btnLeave").href = `/join/${encodeURIComponent(params.get("campaign"))}/${encodeURIComponent(camp.key || "")}`; $("#btnLeave").classList.remove("hidden");
		// the hero was chosen on the campaign page
		$("#btnLibChar").classList.add("hidden"); $("#btnImport").classList.add("hidden");
	}
})();
