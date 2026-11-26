/* Map renderer shared by the game and the map editor: terrain squares drawn by hand (or with art-pack textures),
 * then the pictures placed by hand ("props"), then the grid. */
(function () {
	// deterministic noise for textures
	const rand = (x, y, k = 0) => { const n = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return n - Math.floor(n); };
	const loadImg = src => new Promise(res => { const im = new Image(); if (/^https?:/.test(src)) im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });

	/** the art pack's map textures (wall, stone, grass…), loaded once */
	let artP = null;
	function loadArt () {
		if (!artP) artP = (async () => {
			let art = {};
			// an online game brings its own textures (window.DTMapArt); otherwise the art pack of this server
			if (window.DTMapArt) art = window.DTMapArt;
			else try { art = await fetch("/api/assets/map").then(r => r.json()); } catch (e) { art = {}; }
			const out = {};
			for (const [k, list] of Object.entries(art || {})) out[k] = (await Promise.all(list.map(loadImg))).filter(Boolean);
			return out;
		})();
		return artP;
	}
	/** pictures used as props, shrunk to 1024 px */
	const propCache = new Map();
	function loadProp (src) {
		if (!propCache.has(src)) propCache.set(src, loadImg(src).then(im => {
			if (!im) return null;
			const k = Math.min(1, 1024 / Math.max(im.width, im.height)); if (k === 1) return im;
			const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
			c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); return c;
		}));
		return propCache.get(src);
	}
	async function loadProps (map) {
		const out = {};
		await Promise.all([...new Set((map.props || []).map(p => p.src))].map(async src => { out[src] = await loadProp(src); }));
		return out;
	}

	/** draws the whole map once into a canvas (48 px per square) */
	function build (map, {theme = "outdoor", artImgs = {}, propImgs = {}, grid = true} = {}) {
		const pickArt = (k, x, y, n = 0) => { const l = artImgs[k]; return l && l.length ? l[Math.floor(rand(x, y, 40 + n) * l.length)] : null; };
		const T = 48; const W = map.w; const H = map.h;
		const layer = document.createElement("canvas"); layer.width = W * T; layer.height = H * T;
		const g = layer.getContext("2d");
		const crypt = theme === "crypt";
		const tileAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? "#" : map.tiles[y][x];
		const floor = (x, y, base) => {
			g.fillStyle = base; g.fillRect(x * T, y * T, T, T);
			for (let i = 0; i < 10; i++) { g.fillStyle = `rgba(${crypt ? "255,255,255" : "0,40,0"},${0.03 + rand(x, y, i) * 0.05})`; g.fillRect(x * T + rand(x, y, i + 9) * T, y * T + rand(x, y, i + 19) * T, 2 + rand(x, y, i) * 5, 2 + rand(y, x, i) * 5); }
			if (crypt) { g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 1; g.strokeRect(x * T + .5, y * T + .5, T - 1, T - 1); if (rand(x, y, 3) > .7) { g.beginPath(); g.moveTo(x * T + rand(x, y, 4) * T, y * T); g.lineTo(x * T + rand(x, y, 5) * T, y * T + T * .6); g.stroke(); } }
		};
		const texture = (kind, x, y) => {
			const im = pickArt(kind, x, y); if (!im) return false;
			// sample a tile-sized window of the texture so neighbouring squares don't repeat
			const sw = Math.min(im.width, im.height) / 2; const sx = (x * sw / 2) % Math.max(1, im.width - sw); const sy = (y * sw / 2) % Math.max(1, im.height - sw);
			g.drawImage(im, sx, sy, sw, sw, x * T, y * T, T, T); return true;
		};
		const prop = (kind, x, y, scale = 1, n = 0) => {
			const im = pickArt(kind, x, y, n); if (!im) return false;
			const sz = T * scale; const rot = Math.floor(rand(x, y, 7 + n) * 4) * Math.PI / 2;
			g.save(); g.translate(x * T + T / 2, y * T + T / 2); g.rotate(rot); g.drawImage(im, -sz / 2, -sz / 2, sz, sz); g.restore(); return true;
		};
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const t = tileAt(x, y);
			const base = t === "#" ? "wall" : t === "," ? "dirt" : t === "~" || t === "W" ? "water" : t === "=" ? "wood" : crypt ? "stone" : "grass";
			if (base !== "water" && texture(base, x, y)) {  // water is always drawn by hand: one pool, not a patchwork of photos
				if (t === "#") { const nearFloor = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tileAt(x + dx, y + dy) !== "#"); if (!nearFloor) { g.fillStyle = "rgba(0,0,0,.65)"; g.fillRect(x * T, y * T, T, T); } }
				if (t === "W") { g.fillStyle = "rgba(0,20,60,.35)"; g.fillRect(x * T, y * T, T, T); }
				if (["x"].includes(t) && prop("bush", x, y, 1.1)) continue;
				if (t === "r" && prop("rubble", x, y, 1)) continue;
				if (t === "s" && prop("stairs", x, y, 1)) continue;
				if (t === "c" && (prop(crypt ? "coffin" : "crate", x, y, 1) || prop("crate", x, y, 1))) continue;
				if (t === "D" && prop("door", x, y, 1)) continue;
				if (!["x", "r", "s", "c", "D"].includes(t)) continue;
			}
			const ground = crypt ? `hsl(30,6%,${28 + rand(x, y) * 6}%)` : `hsl(${95 + rand(x, y) * 15},32%,${26 + rand(x, y, 1) * 6}%)`;
			if (t === "#") {
				const nearFloor = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tileAt(x + dx, y + dy) !== "#");
				g.fillStyle = nearFloor ? `hsl(30,8%,${14 + rand(x, y) * 4}%)` : "#0b0908"; g.fillRect(x * T, y * T, T, T);
				if (nearFloor) { g.fillStyle = "rgba(255,255,255,.05)"; for (let i = 0; i < 3; i++) g.fillRect(x * T + 3, y * T + 4 + i * 15, T - 6, 10); }
				continue;
			}
			if (t === ",") { g.fillStyle = `hsl(32,28%,${33 + rand(x, y) * 6}%)`; g.fillRect(x * T, y * T, T, T); for (let i = 0; i < 6; i++) { g.fillStyle = "rgba(0,0,0,.12)"; g.beginPath(); g.arc(x * T + rand(x, y, i) * T, y * T + rand(x, y, i + 5) * T, 1.5 + rand(x, y, i + 2) * 2, 0, 7); g.fill(); } continue; }
			if (t === "~" || t === "W") {
				// still water: a smooth colour field (the light comes from the pool's centre) with a few scattered ripples
				const isW = (xx, yy) => ["~", "W"].includes(tileAt(xx, yy));
				const L = (crypt ? 12 : 23) - (t === "W" ? 4 : 0);
				g.fillStyle = crypt ? `hsl(188,26%,${L}%)` : `hsl(200,42%,${L}%)`;
				g.fillRect(x * T, y * T, T, T);
				// soft darker blotches that cross the squares, so the pool reads as one surface
				for (let i = 0; i < 3; i++) { const bx = x * T + rand(x, y, 30 + i) * T; const by = y * T + rand(x, y, 33 + i) * T; const br = T * (.5 + rand(x, y, 36 + i) * .7); const gb = g.createRadialGradient(bx, by, 0, bx, by, br); gb.addColorStop(0, `rgba(0,${crypt ? 10 : 15},${crypt ? 12 : 30},.22)`); gb.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gb; g.save(); g.beginPath(); g.rect(x * T, y * T, T, T); g.clip(); g.fillRect(x * T, y * T, T, T); g.restore(); }
				g.strokeStyle = crypt ? "rgba(170,215,210,.10)" : "rgba(190,225,255,.14)"; g.lineWidth = 1.5;
				if (rand(x, y, 11) > .45) { const rx = x * T + 8 + rand(x, y, 12) * (T - 16); const ry = y * T + 8 + rand(x, y, 13) * (T - 16); const rr = 4 + rand(x, y, 14) * 8; g.beginPath(); g.ellipse(rx, ry, rr, rr * .45, 0, 0, 7); g.stroke(); if (rr > 8) { g.beginPath(); g.ellipse(rx, ry, rr * .5, rr * .22, 0, 0, 7); g.stroke(); } }
				continue;
			}
			if (t === "=") { g.fillStyle = "#6b4a2b"; g.fillRect(x * T, y * T, T, T); g.strokeStyle = "#3d2814"; g.lineWidth = 2; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(x * T + i * 12 + 1, y * T); g.lineTo(x * T + i * 12 + 1, y * T + T); g.stroke(); } continue; }
			floor(x, y, ground);
			if (t === "x") { for (let i = 0; i < 7; i++) { g.fillStyle = `hsl(${85 + rand(x, y, i) * 30},35%,${22 + rand(x, y, i + 1) * 12}%)`; g.beginPath(); g.arc(x * T + 6 + rand(x, y, i) * (T - 12), y * T + 6 + rand(x, y, i + 3) * (T - 12), 5 + rand(x, y, i + 6) * 5, 0, 7); g.fill(); } }
			if (t === "r") { for (let i = 0; i < 6; i++) { g.fillStyle = `hsl(30,5%,${30 + rand(x, y, i) * 20}%)`; g.beginPath(); g.arc(x * T + 6 + rand(x, y, i) * (T - 12), y * T + 6 + rand(x, y, i + 3) * (T - 12), 3 + rand(x, y, i + 6) * 4, 0, 7); g.fill(); } }
			if (t === "s") { for (let i = 0; i < 4; i++) { g.fillStyle = `rgba(0,0,0,${0.12 + i * 0.08})`; g.fillRect(x * T, y * T + i * 12, T, 12); } }
			if (t === "c") { g.fillStyle = "#5a5048"; g.fillRect(x * T + 6, y * T + 8, T - 12, T - 16); g.strokeStyle = "#2a241f"; g.lineWidth = 2; g.strokeRect(x * T + 6, y * T + 8, T - 12, T - 16); g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(x * T + 10, y * T + 12, T - 20, 6); }
			if (t === "D") { g.fillStyle = "#5b3b1e"; g.fillRect(x * T + 4, y * T + T / 2 - 6, T - 8, 12); g.fillStyle = "#c9a14b"; g.fillRect(x * T + T / 2 - 2, y * T + T / 2 - 2, 4, 4); }
		}
		// pool edges: a stone lip and a shadow along the banks
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const t = tileAt(x, y); if (t !== "~" && t !== "W") continue;
			for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				if (["~", "W"].includes(tileAt(x + dx, y + dy))) continue;
				const sx = dx === 1 ? x * T + T : x * T; const sy = dy === 1 ? y * T + T : y * T;
				const gr = dx ? g.createLinearGradient(sx, 0, sx - dx * 22, 0) : g.createLinearGradient(0, sy, 0, sy - dy * 22);
				gr.addColorStop(0, "rgba(0,0,0,.55)"); gr.addColorStop(1, "rgba(0,0,0,0)");
				g.fillStyle = gr; if (dx) g.fillRect(dx === 1 ? sx - 22 : sx, y * T, 22, T); else g.fillRect(x * T, dy === 1 ? sy - 22 : sy, T, 22);
				g.fillStyle = crypt ? "#6f665c" : "#7c7a6e"; if (dx) g.fillRect(sx - 2, y * T, 4, T); else g.fillRect(x * T, sy - 2, T, 4);
				g.fillStyle = "rgba(255,255,255,.12)"; if (dx) g.fillRect(sx - (dx === 1 ? -1 : 2), y * T, 1, T); else g.fillRect(x * T, sy - (dy === 1 ? -1 : 2), T, 1);
			}
		}
		// trees, pillars, boulders drawn last so they overlap neighbouring squares
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const t = tileAt(x, y); const cx = x * T + T / 2; const cy = y * T + T / 2;
			if (t === "T" && prop("tree", x, y, 2.1)) continue;
			if (t === "p" && prop(crypt ? "pillar" : "rock", x, y, 1.05)) continue;
			if (t === "T") {
				g.fillStyle = "rgba(0,0,0,.35)"; g.beginPath(); g.arc(cx + 5, cy + 6, T * .62, 0, 7); g.fill();
				const hue = 100 + rand(x, y) * 30;
				for (let i = 0; i < 5; i++) { g.fillStyle = `hsl(${hue},38%,${16 + i * 4}%)`; g.beginPath(); g.arc(cx + (rand(x, y, i) - .5) * 10 - i, cy + (rand(x, y, i + 4) - .5) * 10 - i, T * (.6 - i * .08), 0, 7); g.fill(); }
			}
			if (t === "p") {
				g.fillStyle = "rgba(0,0,0,.4)"; g.beginPath(); g.arc(cx + 4, cy + 5, T * .42, 0, 7); g.fill();
				const grd = g.createRadialGradient(cx - 6, cy - 6, 2, cx, cy, T * .45); grd.addColorStop(0, crypt ? "#a59a8c" : "#9a9a92"); grd.addColorStop(1, crypt ? "#4a423a" : "#4b4d48");
				g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, T * .42, 0, 7); g.fill();
			}
		}
		// art placed by hand in the map editor (any picture of the art pack): x, y, w, h in squares, rot in degrees
		for (const pr of map.props || []) {
			const im = propImgs[pr.src]; if (!im) continue;
			g.save(); g.translate((pr.x + pr.w / 2) * T, (pr.y + pr.h / 2) * T); if (pr.rot) g.rotate(pr.rot * Math.PI / 180);
			g.drawImage(im, -pr.w * T / 2, -pr.h * T / 2, pr.w * T, pr.h * T); g.restore();
		}
		if (grid === false) return layer;
		// grid
		g.strokeStyle = "rgba(0,0,0,.22)"; g.lineWidth = 1;
		for (let x = 0; x <= W; x++) { g.beginPath(); g.moveTo(x * T + .5, 0); g.lineTo(x * T + .5, H * T); g.stroke(); }
		for (let y = 0; y <= H; y++) { g.beginPath(); g.moveTo(0, y * T + .5); g.lineTo(W * T, y * T + .5); g.stroke(); }
		return layer;
	}

	/** what each terrain letter means (the rules engine uses the same letters) */
	const TERRAIN = [
		[".", "Floor", "plain ground"], [",", "Dirt", "plain ground"], ["=", "Wooden floor", "plain ground"],
		["#", "Wall", "blocks movement and sight"], ["D", "Door", "open door: walkable"],
		["~", "Shallow water", "difficult terrain"], ["W", "Deep water", "blocks movement"],
		["r", "Rubble", "difficult terrain"], ["x", "Brush", "difficult terrain"], ["s", "Stairs / debris", "difficult terrain"],
		["T", "Tree", "blocks movement, half cover"], ["p", "Pillar / boulder", "blocks movement and sight"], ["c", "Crate / coffin / low wall", "half cover"],
	];
	window.DTMap = {build, loadArt, loadProps, loadProp, rand, TERRAIN};
})();
