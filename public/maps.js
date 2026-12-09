/* Map editor: paint the terrain (the letters the rules engine understands), place pictures of the art pack, mark where the
 * party starts; maps are saved in the library (./library/maps) and used by the dungeons. */
(function () {
	const {h, $, fill, uid, api, toast, nav} = UI;
	$("#nav").replaceWith(nav("Maps"));
	const back = new URLSearchParams(location.search).get("back");
	if (back && back.startsWith("/")) document.querySelector(".nav").append(h("a", {class: "nav__a nav__back", href: back}, "← Back"));

	const cv = $("#cv"); const ctx = cv.getContext("2d");
	let maps = []; let map = null; let dirty = false;
	let layer = null; let propImgs = {};
	let view = {s: 32, ox: 20, oy: 20};
	const ed = {tool: "terrain", t: ".", brush: 1, sel: -1, palette: null, hover: null, drag: null, undo: [], redo: []};

	/* ---------------- library list ---------------- */

	let showNew = false; const thumbs = new Map();
	/** a small picture of a map (drawn once per version) */
	function thumbOf (m) {
		const key = `${m.id}|${m.updatedAt || 0}`;
		if (thumbs.has(key)) { const src = thumbs.get(key); const cc = h("canvas", {class: "mcard__img", width: src.width, height: src.height}); cc.getContext("2d").drawImage(src, 0, 0); return cc; }
		const c = h("canvas", {class: "mcard__img", width: 220, height: 124});
		(async () => {
			const layer = DTMap.build(m, {theme: m.theme, propImgs: await DTMap.loadProps(m), grid: false, T: 12});
			const g = c.getContext("2d"); g.fillStyle = "#0b0907"; g.fillRect(0, 0, c.width, c.height);
			const s = Math.min(c.width / m.w, c.height / m.h); g.drawImage(layer, (c.width - m.w * s) / 2, (c.height - m.h * s) / 2, m.w * s, m.h * s);
			thumbs.set(key, c);
			document.querySelectorAll(`[data-thumb="${CSS.escape(key)}"]`).forEach(el => { const cc = c.cloneNode(true); cc.getContext("2d").drawImage(c, 0, 0); el.replaceChildren(cc); });
		})();
		return c;
	}
	async function refreshList () {
		maps = await api.list("maps");
		const tpls = await fetch("/api/scenarios").then(r => r.json()).catch(() => []);
		const kinds = [...Object.entries(DTMapGen.KINDS).map(([k, n]) => [`gen:${k}`, n.replace(/ \(generated\)/, ""), "generated, ready to play"]), ["", "Empty room", "walls all around"], ["outdoor", "Empty field", "open grass"], ...tpls.map(t => [`tpl:${t.id}`, t.name, "a copy of a scenario"])];
		let from = kinds[0][0];
		const newForm = h("div", {class: "mnew"},
			h("div", {class: "mnew__head"}, h("b", null, "New map"), h("button", {class: "iconbtn", title: "Close", on: {click: () => { showNew = false; refreshList(); }}}, "✕")),
			h("label", {class: "mfield"}, "Name", h("input", {id: "nmName", placeholder: "e.g. The flooded crypt"})),
			h("div", {class: "mrow2"}, h("label", {class: "mfield"}, "Width", h("input", {id: "nmW", type: "number", min: 8, max: 80, value: 30})), h("label", {class: "mfield"}, "Height", h("input", {id: "nmH", type: "number", min: 8, max: 80, value: 20}))),
			h("div", {class: "mfield"}, "Start from"),
			h("div", {class: "mkinds"}, kinds.map(([v, n, sub], i) => h("button", {class: `mkind ${i === 0 ? "on" : ""}`, type: "button", on: {click: e => { from = v; e.currentTarget.parentNode.querySelectorAll(".mkind").forEach(b => b.classList.toggle("on", b === e.currentTarget)); $("#nmFrom").value = v; }}}, h("b", null, n), h("small", null, sub)))),
			h("input", {id: "nmFrom", type: "hidden", value: from}),
			h("button", {class: "mbtn mbtn--gold", on: {click: newMap}}, "Create the map"));
		const card = m => h("div", {class: `mcard ${map?.id === m.id ? "on" : ""}`, on: {click: () => open(m)}},
			h("div", {class: "mcard__pic", "data-thumb": `${m.id}|${m.updatedAt || 0}`}, thumbOf(m)),
			h("div", {class: "mcard__txt"}, h("b", null, m.name || "Untitled"), h("small", null, `${m.w}×${m.h} · ${m.theme === "crypt" ? "dungeon" : "outdoor"} · ${m.light === "dark" ? "dark" : "lit"}`)),
			h("div", {class: "mcard__act"},
				h("button", {class: "iconbtn", title: "Duplicate", on: {click: e => { e.stopPropagation(); dup(m); }}}, "⎘"),
				h("button", {class: "iconbtn", title: "Delete", on: {click: e => { e.stopPropagation(); del(m); }}}, "✕")));
		fill($("#list"),
			h("div", {class: "mlib__head"}, h("h3", null, "Your maps"), h("button", {class: "mbtn mbtn--gold mbtn--sm", on: {click: () => { showNew = true; refreshList().then(() => $("#nmName")?.focus()); }}}, "+ New")),
			showNew ? newForm : null,
			h("div", {class: "mlib__list"}, maps.length ? maps.map(card) : h("p", {class: "muted small"}, "No maps yet: make the first one.")));
		renderEmpty();
	}
	function renderEmpty () {
		$("#empty").classList.toggle("hidden", !!map); $("#hint").classList.toggle("hidden", !map);
		if (map) return;
		fill($("#empty"), h("div", {class: "me__emptybox"},
			h("h2", null, "Draw a battle map"),
			h("p", null, "Start from a generated cave, crypt or forest, then paint the terrain square by square, add pictures from the art pack and mark where the party starts."),
			h("div", {class: "me__emptyact"},
				h("button", {class: "mbtn mbtn--gold", on: {click: () => { showNew = true; refreshList().then(() => $("#nmName")?.focus()); }}}, "+ New map"),
				maps.length ? h("span", {class: "muted small"}, "or open one on the left") : null)));
	}

	async function newMap () {
		const w = Math.max(8, Math.min(80, Number($("#nmW").value) || 30)); const hh = Math.max(8, Math.min(80, Number($("#nmH").value) || 20));
		const from = $("#nmFrom").value;
		let m;
		if (from.startsWith("gen:")) {
			const g = DTMapGen[from.slice(4)](w, hh);
			m = {name: $("#nmName").value.trim() || DTMapGen.KINDS[from.slice(4)].replace(/ \(generated\)/, ""), w, h: hh, tiles: g.tiles, theme: g.theme, light: g.light, props: [], partySpawns: g.partySpawns, ...(g.floor ? {floor: g.floor} : {})};
		} else if (from.startsWith("tpl:")) {
			const sc = await fetch(`/api/scenario?id=${from.slice(4)}`).then(r => r.json());
			m = {name: $("#nmName").value || sc.name, w: sc.map.w, h: sc.map.h, tiles: sc.map.tiles.slice(), theme: sc.theme, light: sc.light || (sc.theme === "crypt" ? "dark" : "bright"), props: [], partySpawns: sc.partySpawns || []};
		} else {
			const outdoor = from === "outdoor";
			const tiles = []; for (let y = 0; y < hh; y++) { let row = ""; for (let x = 0; x < w; x++) row += outdoor ? "." : (x === 0 || y === 0 || x === w - 1 || y === hh - 1 ? "#" : "."); tiles.push(row); }
			m = {name: $("#nmName").value || "New map", w, h: hh, tiles, theme: outdoor ? "outdoor" : "crypt", light: outdoor ? "bright" : "dark", props: [], partySpawns: []};
		}
		m.id = uid();
		await api.put("maps", m);
		showNew = false;
		await refreshList();
		open(maps.find(x => x.id === m.id) || m);
	}
	async function dup (m) { const c = {...JSON.parse(JSON.stringify(m)), id: uid(), name: `${m.name} (copy)`}; await api.put("maps", c); refreshList(); }
	async function del (m) {
		if (!confirm(`Delete the map “${m.name}”? Dungeons that use it will miss it.`)) return;
		await api.del("maps", m.id); if (map?.id === m.id) { map = null; renderTools(); draw(); }
		refreshList();
	}
	async function open (m) {
		if (dirty && map && !confirm("Discard the changes to the current map?")) return;
		map = JSON.parse(JSON.stringify(m)); map.props = map.props || []; map.partySpawns = map.partySpawns || [];
		dirty = false; ed.sel = -1; ed.undo = []; ed.redo = [];
		history.replaceState(null, "", `?map=${encodeURIComponent(map.id)}${back ? `&back=${encodeURIComponent(back)}` : ""}`);
		fit(); await rebuild(); renderTools(); refreshList();
	}
	async function save () {
		if (!map) return;
		await api.put("maps", map); dirty = false; toast("Map saved"); renderTools(); refreshList();
	}

	/* ---------------- editing ---------------- */

	const snapshot = () => JSON.stringify({tiles: map.tiles, props: map.props, partySpawns: map.partySpawns, w: map.w, h: map.h});
	function remember () { ed.undo.push(snapshot()); if (ed.undo.length > 60) ed.undo.shift(); ed.redo = []; }
	function restore (snap) { Object.assign(map, JSON.parse(snap)); dirty = true; ed.sel = -1; rebuild(); renderTools(); }
	function undo () { if (!ed.undo.length) return; ed.redo.push(snapshot()); restore(ed.undo.pop()); }
	function redo () { if (!ed.redo.length) return; ed.undo.push(snapshot()); restore(ed.redo.pop()); }

	function setTile (x, y, t) {
		if (x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
		if (map.tiles[y][x] === t) return false;
		map.tiles[y] = map.tiles[y].slice(0, x) + t + map.tiles[y].slice(x + 1);
		return true;
	}
	function paint (cx, cy) {
		let ch = false; const r = ed.brush - 1;
		for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) ch = setTile(x, y, ed.t) || ch;
		if (ch) { dirty = true; rebuildSoon(); }
	}
	function fillRect (a, b, t) {
		for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) setTile(x, y, t);
		dirty = true; rebuildSoon();
	}
	function bucket (x0, y0) {
		const from = map.tiles[y0]?.[x0]; if (from == null || from === ed.t) return;
		const q = [[x0, y0]]; const seen = new Set();
		while (q.length) {
			const [x, y] = q.pop(); const k = y * map.w + x;
			if (seen.has(k) || x < 0 || y < 0 || x >= map.w || y >= map.h || map.tiles[y][x] !== from) continue;
			seen.add(k); setTile(x, y, ed.t);
			q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
		}
		dirty = true; rebuildSoon();
	}
	function resize (w, hh) {
		remember();
		w = Math.max(8, Math.min(80, w)); hh = Math.max(8, Math.min(80, hh));
		const fillCh = map.theme === "crypt" ? "#" : ".";
		const tiles = [];
		for (let y = 0; y < hh; y++) { let row = ""; for (let x = 0; x < w; x++) row += map.tiles[y]?.[x] ?? fillCh; tiles.push(row); }
		map.tiles = tiles; map.w = w; map.h = hh;
		map.partySpawns = map.partySpawns.filter(([x, y]) => x < w && y < hh);
		dirty = true; fit(); rebuild(); renderTools();
	}
	const sizeOfAsset = src => /_Gargantuan_/i.test(src) ? 4 : /_Huge_/i.test(src) ? 3 : /_Large_/i.test(src) ? 2 : 1;
	function propAt (fx, fy) {
		for (let i = map.props.length - 1; i >= 0; i--) { const p = map.props[i]; if (fx >= p.x && fx <= p.x + p.w && fy >= p.y && fy <= p.y + p.h) return i; }
		return -1;
	}

	/* ---------------- drawing ---------------- */

	let rebuildT = null;
	// while painting: a quick, smaller picture at once; the full one when the hand stops
	let fullT = null;
	function rebuildSoon () {
		if (rebuildT) return;
		rebuildT = requestAnimationFrame(() => { rebuildT = null; if (!map) return; layer = DTMap.build(map, {theme: map.theme, propImgs, T: 16}); draw(); clearTimeout(fullT); fullT = setTimeout(rebuild, 400); });
	}
	let artImgs = null;
	async function rebuild () {
		if (!map) { layer = null; draw(); return; }
		propImgs = await DTMap.loadProps(map);
		if (!artImgs) artImgs = await DTMap.loadArt();
		layer = DTMap.build(map, {theme: map.theme, propImgs, artImgs});
		draw();
	}
	function fit () {
		if (!map) return;
		const r = cv.parentElement.getBoundingClientRect();
		view.s = Math.max(8, Math.min(64, Math.floor(Math.min((r.width - 40) / map.w, (r.height - 40) / map.h))));
		view.ox = Math.round((r.width - map.w * view.s) / 2); view.oy = Math.round((r.height - map.h * view.s) / 2);
	}
	function resizeCanvas () {
		const r = cv.parentElement.getBoundingClientRect(); const d = devicePixelRatio;
		cv.width = r.width * d; cv.height = r.height * d; draw();
	}
	let pending = false;
	function draw () { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; drawNow(); renderSave(); }); }
	function drawNow () {
		const d = devicePixelRatio; ctx.setTransform(d, 0, 0, d, 0, 0);
		ctx.clearRect(0, 0, cv.width, cv.height);
		if (!map || !layer) return;
		const s = view.s; const X = x => view.ox + x * s; const Y = y => view.oy + y * s;
		// the map on a table: a soft shadow and a thin gold frame
		ctx.save(); ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 30; ctx.shadowOffsetY = 8; ctx.fillStyle = "#000"; ctx.fillRect(view.ox, view.oy, map.w * s, map.h * s); ctx.restore();
		ctx.drawImage(layer, view.ox, view.oy, map.w * s, map.h * s);
		ctx.strokeStyle = "rgba(215,165,72,.45)"; ctx.lineWidth = 1; ctx.strokeRect(view.ox - .5, view.oy - .5, map.w * s + 1, map.h * s + 1);
		// party start squares
		for (const [x, y] of map.partySpawns) {
			ctx.fillStyle = "rgba(79,143,214,.35)"; ctx.fillRect(X(x) + 2, Y(y) + 2, s - 4, s - 4);
			ctx.strokeStyle = "#7fb2ee"; ctx.lineWidth = 2; ctx.strokeRect(X(x) + 2, Y(y) + 2, s - 4, s - 4);
			ctx.fillStyle = "#cfe3ff"; ctx.font = `bold ${Math.max(9, s * .35)}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("P", X(x + .5), Y(y + .5));
		}
		// selected picture
		if (ed.sel >= 0 && map.props[ed.sel]) {
			const p = map.props[ed.sel];
			ctx.strokeStyle = "#ffd36b"; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.strokeRect(X(p.x), Y(p.y), p.w * s, p.h * s); ctx.setLineDash([]);
		}
		// brush / rectangle preview
		if (ed.hover) {
			const [hx, hy] = ed.hover;
			ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 1.5;
			if (ed.drag?.rect) { const a = ed.drag.rect; ctx.strokeRect(X(Math.min(a[0], hx)), Y(Math.min(a[1], hy)), (Math.abs(a[0] - hx) + 1) * s, (Math.abs(a[1] - hy) + 1) * s); }
			else if (ed.tool === "terrain") { const r = ed.brush - 1; ctx.strokeRect(X(hx - r), Y(hy - r), (2 * r + 1) * s, (2 * r + 1) * s); }
			else if (ed.tool === "prop" && ed.palette) { const n = sizeOfAsset(ed.palette); const im = propImgs[ed.palette] || paletteImg; if (im) { ctx.globalAlpha = .6; ctx.drawImage(im, X(hx), Y(hy), n * s, n * s); ctx.globalAlpha = 1; } ctx.strokeRect(X(hx), Y(hy), n * s, n * s); }
			else ctx.strokeRect(X(hx), Y(hy), s, s);
		}
	}
	let paletteImg = null;

	/* ---------------- mouse and keys ---------------- */

	const cellOf = e => { const r = cv.getBoundingClientRect(); const fx = (e.clientX - r.left - view.ox) / view.s; const fy = (e.clientY - r.top - view.oy) / view.s; return {fx, fy, x: Math.floor(fx), y: Math.floor(fy)}; };
	cv.addEventListener("contextmenu", e => e.preventDefault());
	cv.addEventListener("mousedown", e => {
		if (!map) return;
		const c = cellOf(e);
		if (e.button === 2 || e.button === 1) { ed.drag = {pan: true, x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy}; return; }
		if (ed.tool === "terrain") {
			remember();
			if (e.shiftKey) ed.drag = {rect: [c.x, c.y]};
			else if (e.altKey) { bucket(c.x, c.y); ed.drag = null; }
			else { ed.drag = {paint: true}; paint(c.x, c.y); }
		} else if (ed.tool === "spawn") {
			if (c.x < 0 || c.y < 0 || c.x >= map.w || c.y >= map.h) return;
			remember();
			const i = map.partySpawns.findIndex(([x, y]) => x === c.x && y === c.y);
			if (i >= 0) map.partySpawns.splice(i, 1); else map.partySpawns.push([c.x, c.y]);
			dirty = true; draw(); renderTools();
		} else if (ed.tool === "prop") {
			if (!ed.palette) { toast("Pick a picture on the right first"); return; }
			remember();
			const n = sizeOfAsset(ed.palette);
			map.props.push({src: ed.palette, x: c.x, y: c.y, w: n, h: n, rot: 0});
			ed.sel = map.props.length - 1; dirty = true; rebuild(); renderTools();
		} else if (ed.tool === "select") {
			const i = propAt(c.fx, c.fy); ed.sel = i;
			if (i >= 0) { remember(); const p = map.props[i]; ed.drag = {move: true, dx: c.fx - p.x, dy: c.fy - p.y}; }
			renderTools(); draw();
		}
	});
	window.addEventListener("mousemove", e => {
		if (!map) return;
		const c = cellOf(e);
		const nh = [c.x, c.y];
		if (!ed.hover || ed.hover[0] !== nh[0] || ed.hover[1] !== nh[1]) { ed.hover = nh; draw(); }
		if (!ed.drag) return;
		if (ed.drag.pan) { view.ox = ed.drag.ox + e.clientX - ed.drag.x; view.oy = ed.drag.oy + e.clientY - ed.drag.y; draw(); return; }
		if (ed.drag.paint) paint(c.x, c.y);
		if (ed.drag.move && ed.sel >= 0) {
			const p = map.props[ed.sel]; const snap = e.altKey ? v => Math.round(v * 4) / 4 : Math.round;
			const nx = snap(c.fx - ed.drag.dx); const ny = snap(c.fy - ed.drag.dy);
			if (nx !== p.x || ny !== p.y) { p.x = nx; p.y = ny; dirty = true; rebuildSoon(); }
		}
	});
	window.addEventListener("mouseup", e => {
		if (ed.drag?.rect && map) { const c = cellOf(e); fillRect(ed.drag.rect, [c.x, c.y], ed.t); }
		if (ed.drag && !ed.drag.pan) renderTools();
		ed.drag = null; draw();
	});
	DTTouch.attach(cv, {view: () => view, redraw: () => draw(), oneFinger: "mouse", minS: 6, maxS: 120});
	if (DTTouch.isTouch()) $("#hint").textContent = "One finger: paint · two fingers: pan and zoom";
	cv.addEventListener("wheel", e => {
		e.preventDefault(); if (!map) return;
		const r = cv.getBoundingClientRect(); const mx = e.clientX - r.left; const my = e.clientY - r.top;
		const ns = Math.max(6, Math.min(120, view.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
		view.ox = mx - (mx - view.ox) * ns / view.s; view.oy = my - (my - view.oy) * ns / view.s; view.s = ns; draw();
	}, {passive: false});
	window.addEventListener("keydown", e => {
		if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); return; }
		if (!map) return;
		const p = map.props[ed.sel];
		if (p && (e.key === "Delete" || e.key === "Backspace")) { remember(); map.props.splice(ed.sel, 1); ed.sel = -1; dirty = true; rebuild(); renderTools(); }
		if (p && (e.key === "q" || e.key === "e")) { remember(); p.rot = ((p.rot || 0) + (e.key === "q" ? -1 : 1) * (e.shiftKey ? 15 : 90) + 360) % 360; dirty = true; rebuild(); }
		if (p && (e.key === "+" || e.key === "=" || e.key === "-")) { remember(); const k = e.key === "-" ? -.5 : .5; p.w = Math.max(.5, p.w + k); p.h = Math.max(.5, p.h + k); dirty = true; rebuild(); renderTools(); }
		const keys = {t: "terrain", p: "prop", v: "select", s: "spawn"};
		if (keys[e.key] && !e.ctrlKey) { ed.tool = keys[e.key]; renderTools(); draw(); }
	});
	window.addEventListener("resize", () => { resizeCanvas(); });
	window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

	/* ---------------- right panel ---------------- */

	// one swatch per terrain letter, drawn by the same renderer as the game
	const swatchCache = {};
	function swatch (t, theme) {
		const k = t + theme; if (swatchCache[k]) return swatchCache[k];
		const m = {w: 3, h: 3, tiles: [t + t + t, t + t + t, t + t + t]};
		if (t === "T" || t === "p") m.tiles = [". .".replace(/ /g, "."), "." + t + ".", "..."];
		if (t === "#") m.tiles = [".##", ".##", "..."];
		const c = DTMap.build(m, {theme, grid: false, T: 40});
		const out = document.createElement("canvas"); out.width = 80; out.height = 80;
		out.getContext("2d").drawImage(c, 20, 20, 80, 80, 0, 0, 80, 80);
		return (swatchCache[k] = out.toDataURL());
	}
	let assetResults = [];
	async function searchAssets (q) {
		assetResults = q.trim().length < 2 ? [] : await fetch(`/api/assets/search?q=${encodeURIComponent(q)}`).then(r => r.json()).catch(() => []);
		renderTools();
	}
	let assetQ = "";

	const TOOLS = [["terrain", "Terrain", "T", "Paint the ground, walls, water"], ["prop", "Pictures", "P", "Furniture, trees, rocks from the art pack"], ["select", "Move", "V", "Select, move, turn and resize pictures"], ["spawn", "Party start", "S", "Where the heroes stand at the start"]];
	const setTool = id => { ed.tool = id; renderTools(); draw(); };
	function renderBar () {
		const bar = $("#bar");
		if (!map) { fill(bar, h("div", {class: "me__title"}, h("span", {class: "me__crumb"}, "Maps"))); return; }
		const num = (v, on) => h("input", {class: "me__num", type: "number", min: 8, max: 80, value: v, on: {change: on}});
		fill(bar,
			h("div", {class: "me__title"}, h("span", {class: "me__crumb"}, "Map"),
				h("input", {class: "me__name", value: map.name || "", placeholder: "Untitled map", on: {input: e => { map.name = e.target.value; dirty = true; renderSave(); }}})),
			h("div", {class: "me__meta"},
				h("div", {class: "seg"}, [["crypt", "Dungeon"], ["outdoor", "Outdoor"]].map(([v, t]) => h("button", {class: (map.theme === "crypt") === (v === "crypt") ? "on" : "", on: {click: () => { map.theme = v; dirty = true; rebuild(); renderTools(); }}}, t))),
				h("div", {class: "seg"}, [["bright", "Bright"], ["dark", "Dark"]].map(([v, t]) => h("button", {class: (map.light === "dark") === (v === "dark") ? "on" : "", on: {click: () => { map.light = v; dirty = true; renderTools(); }}}, t))),
				h("label", {class: "me__size"}, num(map.w, e => resize(Number(e.target.value), map.h)), "×", num(map.h, e => resize(map.w, Number(e.target.value))), h("small", null, "squares"))),
			h("div", {class: "me__acts"},
				h("button", {class: "iconbtn", title: "Undo (Ctrl+Z)", disabled: !ed.undo.length, on: {click: undo}}, "↶"),
				h("button", {class: "iconbtn", title: "Redo (Ctrl+Y)", disabled: !ed.redo.length, on: {click: redo}}, "↷"),
				h("button", {id: "saveBtn", class: "mbtn mbtn--gold", title: "Save (Ctrl+S)", on: {click: save}}, "Save")));
		renderSave();
	}
	function renderSave () { const b = $("#saveBtn"); if (b) { b.textContent = dirty ? "Save changes" : "Saved"; b.classList.toggle("mbtn--dirty", dirty); } }
	function renderToolbar () {
		const tb = $("#toolbar");
		if (!map) { tb.replaceChildren(); $("#zoom").replaceChildren(); return; }
		fill(tb, TOOLS.map(([id, label, key, tip]) => h("button", {class: `me__tool ${ed.tool === id ? "on" : ""}`, title: `${tip} (key ${key})`, on: {click: () => setTool(id)}}, label, h("kbd", null, key))));
		const z = k => { const r = cv.getBoundingClientRect(); const mx = r.width / 2, my = r.height / 2; const ns = Math.max(6, Math.min(120, view.s * k)); view.ox = mx - (mx - view.ox) * ns / view.s; view.oy = my - (my - view.oy) * ns / view.s; view.s = ns; draw(); };
		fill($("#zoom"), h("button", {class: "iconbtn", title: "Zoom out", on: {click: () => z(1 / 1.25)}}, "−"), h("button", {class: "iconbtn", title: "Fit the map", on: {click: () => { fit(); draw(); }}}, "⤢"), h("button", {class: "iconbtn", title: "Zoom in", on: {click: () => z(1.25)}}, "+"));
	}
	function renderTools () {
		renderBar(); renderToolbar(); renderEmpty();
		const box = $("#tools");
		if (!map) { fill(box, h("div", {class: "mpanel__empty"}, "Open or create a map to edit it.")); return; }
		const p = map.props[ed.sel];
		const head = (t, sub) => h("div", {class: "mpanel__head"}, h("h3", null, t), sub ? h("p", null, sub) : null);
		const seg = (items, cur, on) => h("div", {class: "seg seg--full"}, items.map(([v, t]) => h("button", {class: cur === v ? "on" : "", on: {click: () => on(v)}}, t)));
		fill(box,
			ed.tool === "terrain" ? [head("Terrain", "Click or drag to paint · Shift+drag: a rectangle · Alt+click: fill an area"),
				h("div", {class: "mfield"}, "Brush"), seg([[1, "1×1"], [2, "3×3"], [3, "5×5"]], ed.brush, v => { ed.brush = v; renderTools(); }),
				h("div", {class: "tgrid"}, DTMap.TERRAIN.map(([t, name, rule]) => h("button", {class: `tcell ${ed.t === t ? "on" : ""}`, title: rule, on: {click: () => { ed.t = t; renderTools(); }}},
					h("img", {src: swatch(t, map.theme), alt: ""}), h("b", null, name), h("small", null, rule))))] : null,
			ed.tool === "prop" ? [head("Pictures", "Decoration only: what blocks or slows is the terrain under them. Pick one, then click the map."),
				h("input", {class: "msearch", type: "search", placeholder: "Search: table, tree, barrel, statue…", value: assetQ, on: {input: e => { assetQ = e.target.value; clearTimeout(searchAssets.t); searchAssets.t = setTimeout(() => searchAssets(assetQ), 250); }}}),
				h("div", {class: "mpics"}, assetResults.map(r => h("button", {class: `mpic ${ed.palette === r.url ? "on" : ""}`, title: r.name, on: {click: async () => { ed.palette = r.url; paletteImg = await DTMap.loadProp(r.url); renderTools(); }}}, h("img", {src: r.url, alt: ""})))),
				!assetResults.length ? h("div", {class: "mpanel__note"}, assetQ.length >= 2 ? "Nothing found. Map packs (furniture, trees, rocks…) go in the assets folder, like the tokens." : "Write at least two letters to search the art pack.") : null] : null,
			ed.tool === "spawn" ? [head("Party start", "Click squares to mark where the heroes stand when the fight begins; click again to remove."),
				h("div", {class: "mstat"}, h("b", null, String(map.partySpawns.length)), h("span", null, map.partySpawns.length === 1 ? "square marked" : "squares marked")),
				h("div", {class: "mpanel__note"}, "Without marks, the heroes start in the first free squares."),
				map.partySpawns.length ? h("button", {class: "mbtn mbtn--ghost", on: {click: () => { remember(); map.partySpawns = []; dirty = true; draw(); renderTools(); }}}, "Clear the marks") : null] : null,
			ed.tool === "select" || p ? [head(p ? "Selected picture" : "Move", p ? p.src.split("/").pop().replace(/\.[a-z]+$/i, "").replace(/_/g, " ") : "Click a picture on the map to select it."),
				p ? [h("div", {class: "mrow2"},
						h("label", {class: "mfield"}, "Width", h("input", {type: "number", step: .5, min: .5, value: p.w, on: {change: e => { remember(); p.w = Math.max(.5, Number(e.target.value) || 1); dirty = true; rebuild(); }}})),
						h("label", {class: "mfield"}, "Height", h("input", {type: "number", step: .5, min: .5, value: p.h, on: {change: e => { remember(); p.h = Math.max(.5, Number(e.target.value) || 1); dirty = true; rebuild(); }}}))),
					h("div", {class: "mbtns"},
						h("button", {class: "mbtn mbtn--ghost", on: {click: () => { remember(); p.rot = ((p.rot || 0) + 270) % 360; dirty = true; rebuild(); }}}, "⟲ 90°"),
						h("button", {class: "mbtn mbtn--ghost", on: {click: () => { remember(); p.rot = ((p.rot || 0) + 90) % 360; dirty = true; rebuild(); }}}, "⟳ 90°"),
						h("button", {class: "mbtn mbtn--ghost", on: {click: () => { remember(); map.props.splice(ed.sel, 1); map.props.push(p); ed.sel = map.props.length - 1; dirty = true; rebuild(); }}}, "To front"),
						h("button", {class: "mbtn mbtn--danger", on: {click: () => { remember(); map.props.splice(ed.sel, 1); ed.sel = -1; dirty = true; rebuild(); renderTools(); }}}, "Delete")),
					h("div", {class: "mpanel__note"}, "Drag to move (Alt: free placement) · Q / E rotate · + / − size · Del delete")] : null] : null);
	}

	/* ---------------- start ---------------- */

	resizeCanvas(); renderTools(); refreshList().then(() => {
		const q = new URLSearchParams(location.search);
		const id = q.get("map");
		const m = id && maps.find(x => x.id === id); if (m) open(m);
		if (q.get("new")) { showNew = true; refreshList().then(() => $("#nmName")?.focus()); }
	});
})();
