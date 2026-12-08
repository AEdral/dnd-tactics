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

	async function refreshList () {
		maps = await api.list("maps");
		const tpls = await fetch("/api/scenarios").then(r => r.json()).catch(() => []);
		const newForm = h("div", {class: "card"},
			h("h3", null, "New map"),
			h("label", null, "Name", h("input", {id: "nmName", value: "New map"})),
			h("div", {class: "row2"}, h("label", null, "Width", h("input", {id: "nmW", type: "number", min: 8, max: 80, value: 30})), h("label", null, "Height", h("input", {id: "nmH", type: "number", min: 8, max: 80, value: 20}))),
			h("label", null, "Start from", h("select", {id: "nmFrom"}, Object.entries(DTMapGen.KINDS).map(([k, n]) => h("option", {value: `gen:${k}`}, n)), h("option", {value: ""}, "Empty room"), h("option", {value: "outdoor"}, "Empty field (outdoor)"), tpls.map(t => h("option", {value: `tpl:${t.id}`}, `Template: ${t.name}`)))),
			h("p", {class: "small muted", style: "margin:2px 0 6px"}, "A generated map is ready to use: the heroes start on the left. Create it, then paint over it, or create again for another one."),
			h("button", {class: "btn btn--primary", on: {click: newMap}}, "Create"));
		fill($("#list"), newForm,
			h("h3", {style: "margin-top:14px"}, "Saved maps"),
			maps.length ? maps.map(m => h("div", {class: `lrow ${map?.id === m.id ? "lrow--on" : ""}`},
				h("div", {class: "lrow__main", on: {click: () => open(m)}}, h("b", null, m.name || "Untitled"), h("div", {class: "small muted"}, `${m.w}×${m.h} · ${m.theme === "crypt" ? "dungeon" : "outdoor"} · ${m.light === "dark" ? "dark" : "lit"}`)),
				h("button", {class: "btn btn--sm", title: "Duplicate", on: {click: () => dup(m)}}, "⎘"),
				h("button", {class: "btn btn--sm", title: "Delete", on: {click: () => del(m)}}, "✕"))) : h("p", {class: "muted small"}, "No maps yet."));
	}

	async function newMap () {
		const w = Math.max(8, Math.min(80, Number($("#nmW").value) || 30)); const hh = Math.max(8, Math.min(80, Number($("#nmH").value) || 20));
		const from = $("#nmFrom").value;
		let m;
		if (from.startsWith("gen:")) {
			const g = DTMapGen[from.slice(4)](w, hh);
			m = {name: ($("#nmName").value !== "New map" && $("#nmName").value) || DTMapGen.KINDS[from.slice(4)].replace(/ \(generated\)/, ""), w, h: hh, tiles: g.tiles, theme: g.theme, light: g.light, props: [], partySpawns: g.partySpawns};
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
	function rebuildSoon () { if (rebuildT) return; rebuildT = requestAnimationFrame(() => { rebuildT = null; rebuild(); }); }
	async function rebuild () {
		if (!map) { layer = null; draw(); return; }
		propImgs = await DTMap.loadProps(map);
		layer = DTMap.build(map, {theme: map.theme, propImgs});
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
	function draw () { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; drawNow(); }); }
	function drawNow () {
		const d = devicePixelRatio; ctx.setTransform(d, 0, 0, d, 0, 0);
		ctx.clearRect(0, 0, cv.width, cv.height);
		if (!map || !layer) { ctx.fillStyle = "#a8977c"; ctx.font = "15px Georgia"; ctx.fillText("Create a map or open one from the list.", 30, 40); return; }
		const s = view.s; const X = x => view.ox + x * s; const Y = y => view.oy + y * s;
		ctx.drawImage(layer, view.ox, view.oy, map.w * s, map.h * s);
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
		const c = DTMap.build(m, {theme, grid: false});
		const out = document.createElement("canvas"); out.width = 44; out.height = 44;
		out.getContext("2d").drawImage(c, 48, 48, 48, 48, 0, 0, 44, 44);
		return (swatchCache[k] = out.toDataURL());
	}
	let assetResults = [];
	async function searchAssets (q) {
		assetResults = q.trim().length < 2 ? [] : await fetch(`/api/assets/search?q=${encodeURIComponent(q)}`).then(r => r.json()).catch(() => []);
		renderTools();
	}
	let assetQ = "";

	function renderTools () {
		const box = $("#tools");
		if (!map) { box.replaceChildren(h("p", {class: "muted small"}, "No map open.")); return; }
		const tool = (id, label, key) => h("button", {class: `btn btn--sm ${ed.tool === id ? "btn--on" : ""}`, title: `Shortcut: ${key.toUpperCase()}`, on: {click: () => { ed.tool = id; renderTools(); draw(); }}}, label);
		const p = map.props[ed.sel];
		fill(box,
			h("div", {class: "card"},
				h("label", null, "Name", h("input", {value: map.name || "", on: {input: e => { map.name = e.target.value; dirty = true; }}})),
				h("div", {class: "row2"},
					h("label", null, "Look", h("select", {on: {change: e => { map.theme = e.target.value; dirty = true; rebuild(); }}}, h("option", {value: "crypt", selected: map.theme === "crypt"}, "Dungeon (stone)"), h("option", {value: "outdoor", selected: map.theme !== "crypt"}, "Outdoor (grass)"))),
					h("label", null, "Light", h("select", {on: {change: e => { map.light = e.target.value; dirty = true; }}}, h("option", {value: "bright", selected: map.light !== "dark"}, "Bright light"), h("option", {value: "dark", selected: map.light === "dark"}, "Darkness")))),
				h("div", {class: "row2"},
					h("label", null, "Width", h("input", {type: "number", min: 8, max: 80, value: map.w, on: {change: e => resize(Number(e.target.value), map.h)}})),
					h("label", null, "Height", h("input", {type: "number", min: 8, max: 80, value: map.h, on: {change: e => resize(map.w, Number(e.target.value))}}))),
				h("div", {class: "btnrow"},
					h("button", {class: "btn btn--primary", on: {click: save}}, dirty ? "Save*" : "Save"),
					h("button", {class: "btn btn--sm", disabled: !ed.undo.length, on: {click: undo}}, "↶ Undo"),
					h("button", {class: "btn btn--sm", disabled: !ed.redo.length, on: {click: redo}}, "↷ Redo"))),
			h("div", {class: "btnrow"}, tool("terrain", "Terrain", "t"), tool("prop", "Pictures", "p"), tool("select", "Move / edit", "v"), tool("spawn", "Party start", "s")),
			ed.tool === "terrain" ? h("div", {class: "card"},
				h("div", {class: "small muted"}, "Click or drag to paint · Shift+drag: rectangle · Alt+click: fill the area"),
				h("div", {class: "btnrow"}, "Brush", [1, 2, 3].map(n => h("button", {class: `btn btn--sm ${ed.brush === n ? "btn--on" : ""}`, on: {click: () => { ed.brush = n; renderTools(); }}}, `${2 * n - 1}×${2 * n - 1}`))),
				h("div", {class: "terrain"}, DTMap.TERRAIN.map(([t, name, rule]) => h("button", {class: `terr ${ed.t === t ? "terr--on" : ""}`, title: rule, on: {click: () => { ed.t = t; renderTools(); }}},
					h("img", {src: swatch(t, map.theme)}), h("span", null, name, h("small", null, rule)))))) : null,
			ed.tool === "prop" ? h("div", {class: "card"},
				h("div", {class: "small muted"}, "Pictures are only decoration: what blocks or slows is the terrain under them. Pick one, then click the map."),
				h("input", {placeholder: "Search the art pack (e.g. table, tree, barrel, statue)", value: assetQ, on: {input: e => { assetQ = e.target.value; clearTimeout(searchAssets.t); searchAssets.t = setTimeout(() => searchAssets(assetQ), 250); }}}),
				h("div", {class: "tokgrid"}, assetResults.map(r => h("img", {src: r.url, title: r.name, class: ed.palette === r.url ? "on" : "", on: {click: async () => { ed.palette = r.url; paletteImg = await DTMap.loadProp(r.url); renderTools(); }}}))),
				!assetResults.length && assetQ.length >= 2 ? h("div", {class: "small muted"}, "Nothing found. Map packs (furniture, trees, rocks…) go in the assets folder, like the tokens.") : null) : null,
			ed.tool === "spawn" ? h("div", {class: "card small muted"}, `Click squares to mark where the party starts (${map.partySpawns.length} marked). Without marks, heroes start in the first free squares.`) : null,
			ed.tool === "select" || p ? h("div", {class: "card"},
				p ? [h("div", {class: "small"}, h("b", null, "Selected picture: "), p.src.split("/").pop()),
					h("div", {class: "row2"},
						h("label", null, "Width (squares)", h("input", {type: "number", step: .5, min: .5, value: p.w, on: {change: e => { remember(); p.w = Math.max(.5, Number(e.target.value) || 1); dirty = true; rebuild(); }}})),
						h("label", null, "Height (squares)", h("input", {type: "number", step: .5, min: .5, value: p.h, on: {change: e => { remember(); p.h = Math.max(.5, Number(e.target.value) || 1); dirty = true; rebuild(); }}}))),
					h("div", {class: "btnrow"},
						h("button", {class: "btn btn--sm", on: {click: () => { remember(); p.rot = ((p.rot || 0) + 270) % 360; dirty = true; rebuild(); }}}, "⟲ 90°"),
						h("button", {class: "btn btn--sm", on: {click: () => { remember(); p.rot = ((p.rot || 0) + 90) % 360; dirty = true; rebuild(); }}}, "⟳ 90°"),
						h("button", {class: "btn btn--sm", on: {click: () => { remember(); map.props.splice(ed.sel, 1); map.props.push(p); ed.sel = map.props.length - 1; dirty = true; rebuild(); }}}, "To front"),
						h("button", {class: "btn btn--sm", on: {click: () => { remember(); map.props.splice(ed.sel, 1); ed.sel = -1; dirty = true; rebuild(); renderTools(); }}}, "Delete")),
					h("div", {class: "small muted"}, "Drag to move (Alt: free placement) · Q/E rotate · +/- size · Del delete")]
					: h("div", {class: "small muted"}, "Click a picture on the map to select it.")) : null,
		);
	}

	/* ---------------- start ---------------- */

	resizeCanvas(); renderTools(); refreshList().then(() => {
		const q = new URLSearchParams(location.search);
		const id = q.get("map");
		const m = id && maps.find(x => x.id === id); if (m) open(m);
		if (q.get("new")) $("#nmName").focus();
	});
})();
