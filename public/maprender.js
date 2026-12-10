/* Map renderer shared by the game, the map editor and the previews. The rules only know squares; the picture is
 * painted, in the style of Inkarnate:
 *   1. the ground: painted textures (grass, dirt, cave floor, flagstones, planks) that blend into each other along
 *      soft, uneven borders (masks made from the squares plus noise);
 *   2. details scattered on it: tufts, flowers, pebbles, cracks, moss, roots;
 *   3. water: depth, a wet bank, foam along the shore, ripples and glints;
 *   4. walls and cliffs: rock with a lit rim and a soft shadow cast on the floor;
 *   5. the things on the squares: trees, bushes, boulders and pillars, rubble, crates and coffins, doors, stairs,
 *      each with its shadow (the art pack's pictures as stamps when there are some, painted otherwise);
 *   6. the pictures placed by hand in the editor, then the grid.
 * Everything is drawn once into one canvas (T pixels per square, 48 by default): the game only copies it. */
(function () {
	// deterministic noise
	const rand = (x, y, k = 0) => { const n = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return n - Math.floor(n); };
	const sstep = (a, b, v) => { const q = Math.max(0, Math.min(1, (v - a) / (b - a))); return q * q * (3 - 2 * q); };
	/** smooth value noise in 0..1 */
	function noise (x, y, k = 0) {
		const xi = Math.floor(x), yi = Math.floor(y); const fx = x - xi, fy = y - yi; const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
		const a = rand(xi, yi, k), b = rand(xi + 1, yi, k), c = rand(xi, yi + 1, k), d = rand(xi + 1, yi + 1, k);
		return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
	}
	const fbm = (x, y, k) => noise(x, y, k) * .6 + noise(x * 2.1, y * 2.1, k + 7) * .28 + noise(x * 4.3, y * 4.3, k + 13) * .12;
	const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
	const loadImg = src => new Promise(res => { const im = new Image(); if (/^https?:/.test(src)) im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });

	/** the art pack's map textures and stamps (wall, stone, grass, tree, rock…), loaded once */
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
		if (String(src).startsWith("gen:")) return Promise.resolve(genProp(src));
		if (!propCache.has(src)) propCache.set(src, loadImg(src).then(im => {
			if (!im) return null;
			const k = Math.min(1, 1024 / Math.max(im.width, im.height)); if (k === 1) return im;
			const c = canvas(im.width * k, im.height * k);
			c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); return c;
		}));
		return propCache.get(src);
	}
	async function loadProps (map) {
		const out = {};
		await Promise.all([...new Set((map.props || []).map(p => p.src))].map(async src => { out[src] = await loadProp(src); }));
		return out;
	}

	/* ---------------- painted textures (256 px tiles, made once) ---------------- */
	const TEX = {};
	function tile (name, paint) {
		if (!TEX[name]) { const c = canvas(256, 256); const g = c.getContext("2d"); let s = 0; const r = () => rand(s++, name.length * 31, name.charCodeAt(0)); paint(g, r); TEX[name] = c; }
		return TEX[name];
	}
	/** draws f at (x, y) and its copies across the tile's edges, so the texture repeats without seams */
	const wrap = (x, y, rad, f) => { for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) if (x + dx > -rad && x + dx < 256 + rad && y + dy > -rad && y + dy < 256 + rad) f(x + dx, y + dy); };
	function blotches (g, r, n, cols, rmin, rmax, amin, amax) {
		for (let i = 0; i < n; i++) {
			const x = r() * 256, y = r() * 256, rad = rmin + r() * (rmax - rmin), col = cols[Math.floor(r() * cols.length)], a = amin + r() * (amax - amin);
			wrap(x, y, rad, (X, Y) => { const gr = g.createRadialGradient(X, Y, 0, X, Y, rad); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.fillRect(X - rad, Y - rad, rad * 2, rad * 2); });
		}
	}
	function specks (g, r, n, cols, smax, amax) { for (let i = 0; i < n; i++) { const x = r() * 256, y = r() * 256, s = .6 + r() * smax; g.fillStyle = `rgba(${cols[Math.floor(r() * cols.length)]},${(.2 + r() * .8) * amax})`; wrap(x, y, s, (X, Y) => g.fillRect(X, Y, s, s)); } }
	const PAINT = {
		grass: (g, r) => {
			g.fillStyle = "#4f6b2f"; g.fillRect(0, 0, 256, 256);
			blotches(g, r, 70, ["92,128,52", "70,98,38", "120,138,62", "58,82,34", "104,116,48"], 14, 60, .25, .5);
			for (let i = 0; i < 2600; i++) {
				const x = r() * 256, y = r() * 256, len = 3 + r() * 6, ang = -Math.PI / 2 + (r() - .5) * 1.2;
				g.strokeStyle = r() < .5 ? `rgba(36,58,20,${.25 + r() * .3})` : `rgba(150,176,86,${.18 + r() * .25})`; g.lineWidth = .8 + r() * .6;
				wrap(x, y, 8, (X, Y) => { g.beginPath(); g.moveTo(X, Y); g.lineTo(X + Math.cos(ang) * len, Y + Math.sin(ang) * len); g.stroke(); });
			}
			specks(g, r, 300, ["40,60,20", "170,190,100"], 1.5, .35);
		},
		dirt: (g, r) => {
			g.fillStyle = "#7a5c3c"; g.fillRect(0, 0, 256, 256);
			blotches(g, r, 70, ["140,108,72", "98,72,46", "120,92,60", "84,62,40"], 12, 50, .3, .55);
			specks(g, r, 900, ["60,44,28", "170,140,100", "110,90,70"], 2, .5);
			for (let i = 0; i < 60; i++) { const x = r() * 256, y = r() * 256, s = 1.5 + r() * 3; wrap(x, y, s * 2, (X, Y) => { g.fillStyle = "rgba(0,0,0,.25)"; g.beginPath(); g.ellipse(X + .8, Y + .8, s, s * .75, 0, 0, 7); g.fill(); g.fillStyle = `rgba(${150 + r() * 40},${130 + r() * 30},${110 + r() * 30},.9)`; g.beginPath(); g.ellipse(X, Y, s, s * .75, r() * 3, 0, 7); g.fill(); }); }
		},
		mud: (g, r) => {
			g.fillStyle = "#4a3f34"; g.fillRect(0, 0, 256, 256);
			blotches(g, r, 60, ["86,72,58", "52,44,36", "70,60,50"], 12, 50, .3, .55);
			specks(g, r, 900, ["30,26,22", "130,116,100"], 2, .45);
		},
		cave: (g, r) => {
			g.fillStyle = "#4a4540"; g.fillRect(0, 0, 256, 256);
			blotches(g, r, 70, ["92,86,78", "60,56,52", "78,70,62", "52,48,46", "84,80,70"], 14, 60, .3, .55);
			specks(g, r, 1200, ["30,28,26", "120,114,104"], 1.8, .45);
			g.lineCap = "round";
			for (let i = 0; i < 14; i++) { let x = r() * 256, y = r() * 256, a = r() * 6.3; g.strokeStyle = `rgba(20,18,16,${.3 + r() * .3})`; g.lineWidth = .8 + r() * .8; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) { a += (r() - .5) * 1.2; x += Math.cos(a) * (6 + r() * 8); y += Math.sin(a) * (6 + r() * 8); g.lineTo(x, y); } g.stroke(); }
		},
		flags: (g, r) => {
			// worn flagstones of mixed sizes (1×1, 2×1, 1×2, 2×2 blocks of 32 px), each with its own tone and a bevel
			g.fillStyle = "#2f2a25"; g.fillRect(0, 0, 256, 256);
			const N = 8, U = 32; const used = Array.from({length: N}, () => Array(N).fill(false));
			for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
				if (used[j][i]) continue;
				let w = 1, h = 1; const q = r();
				if (q < .3 && i < N - 1 && !used[j][i + 1]) w = 2; else if (q < .5 && j < N - 1) h = 2;
				if (w === 2 && r() < .35 && j < N - 1 && !used[j + 1][i] && !used[j + 1][i + 1]) h = 2;
				for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) used[j + y][i + x] = true;
				const x0 = i * U + 1.5, y0 = j * U + 1.5, x1 = (i + w) * U - 1.5, y1 = (j + h) * U - 1.5;
				const L = 33 + r() * 11, hue = 28 + r() * 12, j1 = () => (r() - .5) * 3;
				const pts = [[x0 + j1(), y0 + j1()], [x1 + j1(), y0 + j1()], [x1 + j1(), y1 + j1()], [x0 + j1(), y1 + j1()]];
				const gr = g.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, `hsl(${hue},7%,${L + 4}%)`); gr.addColorStop(1, `hsl(${hue},7%,${L - 4}%)`);
				g.fillStyle = gr; g.beginPath(); pts.forEach(([a, b], k) => k ? g.lineTo(a, b) : g.moveTo(a, b)); g.closePath(); g.fill();
				g.strokeStyle = "rgba(255,255,255,.07)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(...pts[3]); g.lineTo(...pts[0]); g.lineTo(...pts[1]); g.stroke();
				g.strokeStyle = "rgba(0,0,0,.22)"; g.beginPath(); g.moveTo(...pts[1]); g.lineTo(...pts[2]); g.lineTo(...pts[3]); g.stroke();
				if (r() < .25) { let x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0), a = r() * 6.3; g.strokeStyle = "rgba(15,13,12,.5)"; g.lineWidth = .8; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 4; k++) { a += (r() - .5) * 1.4; x += Math.cos(a) * 6; y += Math.sin(a) * 6; g.lineTo(x, y); } g.stroke(); }
			}
			blotches(g, r, 50, ["120,112,100", "30,26,22", "90,96,70"], 10, 44, .1, .25);
			specks(g, r, 1500, ["20,18,16", "140,132,120"], 1.5, .3);
		},
		wood: (g, r) => {
			const ph = 256 / 6;
			for (let i = 0; i < 6; i++) {
				const L = 30 + r() * 10; g.fillStyle = `hsl(${26 + r() * 8},40%,${L}%)`; g.fillRect(0, i * ph, 256, ph);
				for (let k = 0; k < 14; k++) { g.strokeStyle = `rgba(40,22,10,${.15 + r() * .2})`; g.lineWidth = .7; const y = i * ph + r() * ph; g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= 256; x += 16) g.lineTo(x, y + Math.sin(x * .05 + k) * 1.2); g.stroke(); }
				g.fillStyle = "rgba(20,10,4,.75)"; g.fillRect(0, i * ph, 256, 2);
				g.fillStyle = "rgba(255,230,180,.12)"; g.fillRect(0, i * ph + 2, 256, 1);
				const cut = r() * 256; g.fillStyle = "rgba(20,10,4,.6)"; g.fillRect(cut, i * ph, 2, ph);
				g.fillStyle = "rgba(30,20,10,.8)"; for (const nx of [cut + 6, cut - 6]) { g.beginPath(); g.arc((nx + 256) % 256, i * ph + 6, 1.4, 0, 7); g.arc((nx + 256) % 256, i * ph + ph - 6, 1.4, 0, 7); g.fill(); }
			}
		},
		rock: (g, r) => {
			g.fillStyle = "#3b3632"; g.fillRect(0, 0, 256, 256);
			blotches(g, r, 60, ["80,74,68", "30,28,26", "60,54,50", "96,90,82"], 16, 70, .3, .6);
			g.lineCap = "round";
			for (let i = 0; i < 40; i++) { let x = r() * 256, y = r() * 256, a = r() * 6.3; g.strokeStyle = r() < .6 ? `rgba(10,9,8,${.35 + r() * .3})` : "rgba(150,140,128,.18)"; g.lineWidth = .8 + r() * 1.4; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 5; k++) { a += (r() - .5) * 1.5; x += Math.cos(a) * (5 + r() * 10); y += Math.sin(a) * (5 + r() * 10); g.lineTo(x, y); } g.stroke(); }
			specks(g, r, 1200, ["16,14,12", "130,122,110"], 2, .4);
		},
		bricks: (g, r) => {
			PAINT.rock(g, r);
			// courses of blocks: 24 px high (half a square), offset every other row, a little uneven
			g.strokeStyle = "rgba(0,0,0,.55)"; g.lineWidth = 1.5; g.beginPath();
			const RH = 25.6;    // ten rows and eight blocks per tile, so it repeats without a seam
			for (let row = 0; row < 10; row++) { const y = row * RH; g.moveTo(0, y); g.lineTo(256, y); for (let x = row % 2 ? 16 : 0; x < 256; x += 32) { g.moveTo(x + (r() - .5) * 2, y); g.lineTo(x + (r() - .5) * 2, y + RH); } }
			g.stroke();
			g.strokeStyle = "rgba(255,255,255,.06)"; g.lineWidth = 1; g.beginPath(); for (let row = 0; row < 10; row++) { g.moveTo(0, row * 25.6 + 1.5); g.lineTo(256, row * 25.6 + 1.5); } g.stroke();
		},
		ripples: (g, r) => {
			g.clearRect(0, 0, 256, 256); g.lineCap = "round";
			for (let i = 0; i < 90; i++) { const x = r() * 256, y = r() * 256, l = 6 + r() * 18; g.strokeStyle = `rgba(220,240,255,${.08 + r() * .18})`; g.lineWidth = .8 + r(); wrap(x, y, l, (X, Y) => { g.beginPath(); g.moveTo(X - l / 2, Y); g.quadraticCurveTo(X, Y - 2.5, X + l / 2, Y); g.stroke(); }); }
			for (let i = 0; i < 40; i++) { const x = r() * 256, y = r() * 256; g.fillStyle = `rgba(255,255,255,${.15 + r() * .3})`; wrap(x, y, 2, (X, Y) => g.fillRect(X, Y, 1.5, 1.5)); }
		},
	};
	/** a pattern of a painted texture or of an art-pack image, scaled to the map */
	function pattern (g, name, T, art) {
		const im = art || tile(name, PAINT[name]);
		const p = g.createPattern(im, "repeat");
		const k = art ? (T * 4) / im.width : T / 48 * (name === "flags" ? 1.1 : 1);
		if (p.setTransform) p.setTransform(new DOMMatrix([k, 0, 0, k, 0, 0]));
		return p;
	}

	/* ---------------- painted things (shapes in a T-sized square) ---------------- */
	function shadowBlob (g, cx, cy, rx, ry, a = .4) { const gr = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry)); gr.addColorStop(0, `rgba(0,0,0,${a})`); gr.addColorStop(.6, `rgba(0,0,0,${a * .6})`); gr.addColorStop(1, "rgba(0,0,0,0)"); g.save(); g.translate(cx, cy); g.scale(1, ry / rx); g.translate(-cx, -cy); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, rx, 0, 7); g.fill(); g.restore(); }
	/** a leafy blob: many small overlapping circles, darker under, lighter on top-left */
	function foliage (g, cx, cy, rad, seed, hue, light = 1) {
		const n = Math.round(14 + rad / 3);
		for (let pass = 0; pass < 3; pass++) {
			for (let i = 0; i < n; i++) {
				const a = rand(seed, i, pass) * 6.283, d = Math.sqrt(rand(i, seed, pass + 3)) * rad * (1 - pass * .25);
				const x = cx + Math.cos(a) * d - pass * rad * .08, y = cy + Math.sin(a) * d - pass * rad * .1, r = rad * (.28 - pass * .05) * (.7 + rand(i, seed, 9) * .6);
				const L = (16 + pass * 9 + rand(i, seed, 5) * 6) * light;
				g.fillStyle = `hsl(${hue + rand(i, seed, 6) * 14},${38 + pass * 6}%,${L}%)`; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
			}
		}
		// a few bright leaves catching the light
		for (let i = 0; i < n / 2; i++) { const a = rand(seed, i, 21) * 6.283, d = rand(i, seed, 22) * rad * .7; g.fillStyle = `hsla(${hue + 10},45%,${48 * light}%,.35)`; g.beginPath(); g.arc(cx + Math.cos(a) * d - rad * .2, cy + Math.sin(a) * d - rad * .25, rad * .07, 0, 7); g.fill(); }
	}
	function tree (g, cx, cy, T, x, y) {
		const rad = T * (.95 + rand(x, y, 1) * .35);
		shadowBlob(g, cx + T * .28, cy + T * .34, rad * 1.05, rad * .9, .5);
		g.fillStyle = "#3a2716"; g.beginPath(); g.arc(cx, cy, T * .12, 0, 7); g.fill();
		const conifer = rand(x, y, 2) < .3;
		if (conifer) {
			// a fir seen from above: a dark crown, rings of short needles, lighter towards the top
			const bg0 = g.createRadialGradient(cx - rad * .2, cy - rad * .2, 0, cx, cy, rad * .9); bg0.addColorStop(0, "hsl(148,26%,26%)"); bg0.addColorStop(1, "hsl(150,30%,12%)");
			g.fillStyle = bg0; g.beginPath(); for (let i = 0; i <= 24; i++) { const a = i / 24 * 6.283; const d = rad * (i % 2 ? .72 : .86); i ? g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d) : g.moveTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d); } g.fill();
			for (let ring = 0; ring < 5; ring++) {
				const rr = rad * (.9 - ring * .17); const n = Math.round(22 - ring * 3);
				for (let i = 0; i < n; i++) {
					const a = i / n * 6.283 + ring * .4 + rand(x, i, ring) * .2; const len = rr * (.3 + rand(i, y, ring) * .15);
					const ex = cx + Math.cos(a) * rr - ring * rad * .03, ey = cy + Math.sin(a) * rr - ring * rad * .03;
					g.strokeStyle = `hsl(${145 + rand(x, y, ring) * 12},28%,${12 + ring * 6 + rand(i, ring, 3) * 4}%)`; g.lineWidth = Math.max(1, T * (.09 - ring * .012)); g.lineCap = "round";
					g.beginPath(); g.moveTo(ex - Math.cos(a) * len, ey - Math.sin(a) * len); g.lineTo(ex, ey); g.stroke();
				}
			}
			g.fillStyle = `hsl(150,26%,34%)`; g.beginPath(); g.arc(cx - rad * .15, cy - rad * .15, rad * .12, 0, 7); g.fill();
		} else foliage(g, cx, cy, rad, x * 31 + y, 92 + rand(x, y, 3) * 28);
	}
	function bush (g, cx, cy, T, x, y) {
		const rad = T * (.38 + rand(x, y, 4) * .14);
		shadowBlob(g, cx + T * .12, cy + T * .16, rad * 1.1, rad * .9, .45);
		foliage(g, cx, cy, rad, x * 17 + y * 3, 88 + rand(x, y, 5) * 30, .95);
		if (rand(x, y, 6) < .35) for (let i = 0; i < 5; i++) { g.fillStyle = ["#d8c5ff", "#ffe08a", "#ff9aa8"][Math.floor(rand(x, y, 7) * 3)]; g.beginPath(); g.arc(cx + (rand(x, i, 8) - .5) * rad * 1.3, cy + (rand(i, y, 9) - .5) * rad * 1.3, T * .03, 0, 7); g.fill(); }
	}
	/** a stone with facets: an uneven outline, a lit top-left and a dark underside */
	function stone (g, cx, cy, rad, seed, light = [128, 124, 116], sh = .45) {
		shadowBlob(g, cx + rad * .3, cy + rad * .38, rad * 1.15, rad * .95, sh);
		const n = 9; const pts = [];
		for (let i = 0; i < n; i++) { const a = i / n * 6.283; const d = rad * (.78 + rand(seed, i, 1) * .3); pts.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d * .9]); }
		const path = () => { g.beginPath(); pts.forEach(([a, b], i) => i ? g.lineTo(a, b) : g.moveTo(a, b)); g.closePath(); };
		const gr = g.createLinearGradient(cx - rad, cy - rad, cx + rad, cy + rad); gr.addColorStop(0, `rgb(${light.map(v => Math.min(255, v + 30))})`); gr.addColorStop(.5, `rgb(${light})`); gr.addColorStop(1, `rgb(${light.map(v => v * .45 | 0)})`);
		path(); g.fillStyle = gr; g.fill();
		g.strokeStyle = "rgba(0,0,0,.45)"; g.lineWidth = Math.max(1, rad * .06); g.stroke();
		// a ridge across the stone and a highlight
		g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = Math.max(.8, rad * .05); g.beginPath(); g.moveTo(pts[5][0], pts[5][1]); g.lineTo(cx + rad * .1, cy - rad * .05); g.lineTo(pts[1][0], pts[1][1]); g.stroke();
	}
	function pillar (g, cx, cy, T) {
		const rad = T * .4;
		shadowBlob(g, cx + T * .14, cy + T * .18, rad * 1.25, rad, .55);
		const gr = g.createRadialGradient(cx - rad * .35, cy - rad * .35, rad * .1, cx, cy, rad); gr.addColorStop(0, "#b7ad9e"); gr.addColorStop(.7, "#6f665b"); gr.addColorStop(1, "#3c3630");
		g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, rad, 0, 7); g.fill();
		g.strokeStyle = "rgba(0,0,0,.5)"; g.lineWidth = T * .03; g.stroke();
		g.strokeStyle = "rgba(255,255,255,.15)"; g.lineWidth = T * .02; g.beginPath(); g.arc(cx, cy, rad * .72, 0, 7); g.stroke();
		for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; g.strokeStyle = "rgba(0,0,0,.2)"; g.beginPath(); g.moveTo(cx + Math.cos(a) * rad * .72, cy + Math.sin(a) * rad * .72); g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad); g.stroke(); }
	}
	function crate (g, cx, cy, T, x, y) {
		const s = T * .7, a = (rand(x, y, 3) - .5) * .5;
		g.save(); g.translate(cx, cy); g.rotate(a);
		g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(-s / 2 + T * .08, -s / 2 + T * .1, s, s);
		g.fillStyle = "#8a6238"; g.fillRect(-s / 2, -s / 2, s, s);
		g.strokeStyle = "#4a3018"; g.lineWidth = T * .04; g.strokeRect(-s / 2, -s / 2, s, s);
		for (let i = 1; i < 4; i++) { g.strokeStyle = "rgba(60,36,16,.6)"; g.lineWidth = T * .015; g.beginPath(); g.moveTo(-s / 2, -s / 2 + i * s / 4); g.lineTo(s / 2, -s / 2 + i * s / 4); g.stroke(); }
		g.strokeStyle = "#5a3a1c"; g.lineWidth = T * .05; g.beginPath(); g.moveTo(-s / 2, -s / 2); g.lineTo(s / 2, s / 2); g.stroke();
		g.fillStyle = "rgba(255,230,180,.15)"; g.fillRect(-s / 2, -s / 2, s, T * .04);
		g.restore();
	}
	function coffin (g, cx, cy, T, x, y) {
		const vert = rand(x, y, 3) < .5;
		g.save(); g.translate(cx, cy); if (vert) g.rotate(Math.PI / 2);
		const w = T * .9, h = T * .5;
		g.fillStyle = "rgba(0,0,0,.5)"; g.fillRect(-w / 2 + T * .06, -h / 2 + T * .08, w, h);
		const gr = g.createLinearGradient(0, -h / 2, 0, h / 2); gr.addColorStop(0, "#8d857a"); gr.addColorStop(1, "#4f4840");
		g.fillStyle = gr; g.beginPath(); g.moveTo(-w / 2, -h * .35); g.lineTo(-w * .3, -h / 2); g.lineTo(w / 2, -h / 2); g.lineTo(w / 2, h / 2); g.lineTo(-w * .3, h / 2); g.lineTo(-w / 2, h * .35); g.closePath(); g.fill();
		g.strokeStyle = "rgba(0,0,0,.55)"; g.lineWidth = T * .025; g.stroke();
		g.strokeStyle = "rgba(255,255,255,.14)"; g.strokeRect(-w * .28, -h * .3, w * .7, h * .6);
		g.restore();
	}
	function rubble (g, cx, cy, T, x, y, crypt) {
		for (let i = 0; i < 6; i++) { const r = T * (.07 + rand(x, y, i) * .1); stone(g, cx + (rand(x, y, i + 10) - .5) * T * .75, cy + (rand(x, y, i + 20) - .5) * T * .75, r, x * 7 + y * 13 + i, crypt ? [118, 110, 100] : [126, 122, 112], .35); }
	}
	function stairs (g, x0, y0, T) {
		for (let i = 0; i < 5; i++) { const L = 18 + i * 9; g.fillStyle = `hsl(30,6%,${L}%)`; g.fillRect(x0, y0 + i * T / 5, T, T / 5); g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(x0, y0 + i * T / 5, T, T * .02); g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(x0, y0 + (i + 1) * T / 5 - T * .02, T, T * .02); }
	}
	/** the ends of the wall on the two sides of a door: stone blocks that close the gap between the wall and the frame */
	function jambs (g, x0, y0, T, vertical, a, b, crypt) {
		g.save(); g.translate(x0 + T / 2, y0 + T / 2); if (vertical) g.rotate(Math.PI / 2);
		const side = sgn => {
			const x = sgn < 0 ? -T / 2 : T / 2 - T * .14;
			g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(x - sgn * T * .02, -T / 2 + T * .04, T * .16, T);
			g.fillStyle = crypt ? "#4a4540" : "#6a645b"; g.fillRect(x, -T / 2, T * .14, T);
			g.fillStyle = crypt ? "rgba(210,200,180,.35)" : "rgba(230,220,200,.35)"; g.fillRect(sgn < 0 ? x + T * .12 : x, -T / 2, T * .02, T);
		};
		if (a) side(-1); if (b) side(1);
		g.restore();
	}
	function door (g, x0, y0, T, vertical) {
		g.save(); g.translate(x0 + T / 2, y0 + T / 2); if (vertical) g.rotate(Math.PI / 2);
		g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(-T / 2, -T * .16, T, T * .36);
		g.fillStyle = "#3a332c"; g.fillRect(-T / 2, -T * .2, T * .1, T * .4); g.fillRect(T * .4, -T * .2, T * .1, T * .4);
		const gr = g.createLinearGradient(0, -T * .13, 0, T * .13); gr.addColorStop(0, "#8a5d34"); gr.addColorStop(1, "#5a3a1c"); g.fillStyle = gr; g.fillRect(-T * .4, -T * .13, T * .8, T * .26);
		g.strokeStyle = "rgba(40,22,10,.7)"; g.lineWidth = T * .015; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(-T * .4 + i * T * .2, -T * .13); g.lineTo(-T * .4 + i * T * .2, T * .13); g.stroke(); }
		g.fillStyle = "#2b2b2b"; g.fillRect(-T * .32, -T * .13, T * .05, T * .26); g.fillRect(T * .27, -T * .13, T * .05, T * .26);
		g.fillStyle = "#d9b25a"; g.beginPath(); g.arc(T * .2, 0, T * .03, 0, 7); g.fill();
		g.restore();
	}

	/** draws the whole map once into a canvas: T px per square (48 in the game and the editor, less for previews) */
	const painted = new Map();
	function build (map, opts = {}) {
		const {propImgs = {}, grid = true, T = 48} = opts;
		const W = map.w, H = map.h; const PW = W * T, PH = H * T;
		// the painted ground is kept for the same squares: moving a picture or showing the grid does not repaint it
		const key = [opts.theme, T, map.floor, map.name, W, H, Object.keys(opts.artImgs || {}).length, map.tiles.join("|")].join(";");
		let base = painted.get(key);
		if (!base) { base = paintGround(map, opts); painted.set(key, base); if (painted.size > 6) painted.delete(painted.keys().next().value); }
		const layer = canvas(PW, PH); const g = layer.getContext("2d"); g.drawImage(base, 0, 0);
		/* the pictures placed by hand in the editor: x, y, w, h in squares, rot in degrees */
		for (const pr of map.props || []) {
			const im = propImgs[pr.src]; if (!im) continue;
			g.save(); g.translate((pr.x + pr.w / 2) * T, (pr.y + pr.h / 2) * T); if (pr.rot) g.rotate(pr.rot * Math.PI / 180);
			g.drawImage(im, -pr.w * T / 2, -pr.h * T / 2, pr.w * T, pr.h * T); g.restore();
		}
		if (grid === false) return layer;
		g.strokeStyle = (opts.theme === "crypt") ? "rgba(0,0,0,.28)" : "rgba(0,0,0,.2)"; g.lineWidth = 1;
		g.beginPath(); for (let x = 0; x <= W; x++) { g.moveTo(x * T + .5, 0); g.lineTo(x * T + .5, PH); } for (let y = 0; y <= H; y++) { g.moveTo(0, y * T + .5); g.lineTo(PW, y * T + .5); } g.stroke();
		return layer;
	}
	function paintGround (map, {theme = "outdoor", artImgs = {}, T = 48} = {}) {
		const W = map.w, H = map.h; const PW = W * T, PH = H * T;
		const layer = canvas(PW, PH); const g = layer.getContext("2d");
		const crypt = theme === "crypt";
		const tileAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? "#" : map.tiles[y][x];
		const tileC = (x, y) => tileAt(Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y)));
		const art = k => { const l = artImgs[k]; return l && l.length ? l : null; };
		const stamp = (k, x, y, scale = 1, n = 0) => {
			const l = art(k); if (!l) return false;
			const im = l[Math.floor(rand(x, y, 40 + n) * l.length)]; const sz = T * scale; const rot = Math.floor(rand(x, y, 7 + n) * 4) * Math.PI / 2;
			g.save(); g.translate(x * T + T / 2, y * T + T / 2); g.rotate(rot); g.drawImage(im, -sz / 2, -sz / 2, sz, sz); g.restore(); return true;
		};
		// a cave or a built dungeon: generated caves say so; otherwise the name, or the shape of its walls, tells
		const caveish = map.floor ? map.floor === "cave" : /cave|warren|grott|cavern|tunnel|mine/i.test(map.name || "");
		const WATER = "~W", WALL = "#", DIRT = ",rsD";
		const groundOf = t => WALL.includes(t) ? "wall" : WATER.includes(t) ? "water" : t === "=" ? "wood" : DIRT.includes(t) ? "dirt" : crypt ? (caveish ? "cave" : "flags") : "grass";
		// under a thing (crate, boulder, tree, bush) the ground is what most of its neighbours stand on
		const groundAt = (x, y) => {
			const t = tileC(x, y); if (!"cpTx".includes(t)) return groundOf(t);
			const n = {}; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const k = groundOf(tileC(x + dx, y + dy)); if (k !== "wall" && k !== "water" && !"cpTx".includes(tileC(x + dx, y + dy))) n[k] = (n[k] || 0) + 1; }
			const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0]; return best ? best[0] : groundOf(".");
		};

		/* masks: where a material is, as soft uneven areas made from the squares (sub samples per square + noise) */
		const MS = Math.max(2, Math.min(6, Math.round(T / 8)));
		const big = canvas(PW, PH); const bg = big.getContext("2d");
		function mask (test, {rough = .32, edge = .16, freq = 1.3, seed = 1, sub = MS, round = 0} = {}) {
			const mw = W * sub, mh = H * sub; const c = canvas(mw, mh); const cg = c.getContext("2d"); const id = cg.createImageData(mw, mh); const d = id.data;
			const m0 = new Float32Array((W + 2) * (H + 2)); for (let y = -1; y <= H; y++) for (let x = -1; x <= W; x++) m0[(y + 1) * (W + 2) + x + 1] = test(tileC(x, y), x, y) ? 1 : 0;
			// round: each square leans towards its neighbours, so blocky shapes come out rounded (caves, ponds)
			let m = m0;
			if (round) { m = new Float32Array(m0.length); for (let y = 0; y < H + 2; y++) for (let x = 0; x < W + 2; x++) { let sum = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W + 2 || Y >= H + 2) continue; sum += m0[Y * (W + 2) + X]; n++; } m[y * (W + 2) + x] = m0[y * (W + 2) + x] * (1 - round) + sum / n * round; } }
			const M = (x, y) => m[(y + 1) * (W + 2) + x + 1];
			let any = false;
			for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) {
				const u = (i + .5) / sub - .5, v = (j + .5) / sub - .5; const x0 = Math.floor(u), y0 = Math.floor(v); const fu = sstep(0, 1, u - x0), fv = sstep(0, 1, v - y0);
				const val = M(x0, y0) * (1 - fu) * (1 - fv) + M(x0 + 1, y0) * fu * (1 - fv) + M(x0, y0 + 1) * (1 - fu) * fv + M(x0 + 1, y0 + 1) * fu * fv;
				if (val <= 0 && rough < .5) continue;
				const n = (fbm(u * freq, v * freq, seed) - .5) * rough * 2 + (noise(u * freq * .35, v * freq * .35, seed + 50) - .5) * rough * 1.2;
				const a = sstep(.5 - edge, .5 + edge, val + n);
				if (a > 0) { const k = (j * mw + i) * 4; d[k] = d[k + 1] = d[k + 2] = 255; d[k + 3] = a * 255; any = true; }
			}
			cg.putImageData(id, 0, 0);
			return any ? c : null;
		}
		/** the mask at full size (smooth upscale) */
		function full (c) { bg.clearRect(0, 0, PW, PH); bg.imageSmoothingEnabled = true; bg.imageSmoothingQuality = "high"; bg.drawImage(c, 0, 0, PW, PH); return big; }
		const tmp = canvas(PW, PH); const tg = tmp.getContext("2d");
		/** paints a fill (pattern, colour, gradient) through a mask onto the map */
		function paint (m, fill, alpha = 1) {
			if (!m) return;
			tg.globalCompositeOperation = "source-over"; tg.clearRect(0, 0, PW, PH); tg.fillStyle = fill; tg.fillRect(0, 0, PW, PH);
			tg.globalCompositeOperation = "destination-in"; tg.drawImage(full(m), 0, 0);
			g.globalAlpha = alpha; g.drawImage(tmp, 0, 0); g.globalAlpha = 1;
		}
		/** a soft shadow (or glow) of a mask: the mask shifted, coloured and blurred by drawing it small then large */
		const small = canvas(W * 4, H * 4); const sg = small.getContext("2d");
		function castShadow (m, col, blur, ox, oy) {
			if (!m) return;
			// the blur comes from the size of the small picture: about one small pixel per `blur` screen pixels
			const k = Math.max(1, Math.min(4, Math.round(T / Math.max(4, blur)))); const sw = W * k, sh = H * k;
			sg.setTransform(1, 0, 0, 1, 0, 0); sg.globalCompositeOperation = "source-over"; sg.clearRect(0, 0, small.width, small.height);
			sg.imageSmoothingEnabled = true; sg.drawImage(m, ox / T * k, oy / T * k, sw, sh);
			sg.globalCompositeOperation = "source-in"; sg.fillStyle = col; sg.fillRect(0, 0, sw, sh);
			g.save(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(small, 0, 0, sw, sh, 0, 0, PW, PH); g.restore();
		}
		/** the inner rim of a mask, about k px wide, painted with a colour (worked out on the mask itself, then enlarged) */
		function rim (m, col, k, alpha = 1) {
			if (!m) return;
			const mw = m.width, mh = m.height; const d = Math.max(.35, k * mw / PW);
			const er = canvas(mw, mh); const eg = er.getContext("2d"); eg.drawImage(m, 0, 0); eg.globalCompositeOperation = "destination-in";
			for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) eg.drawImage(m, dx, dy);
			const rc = canvas(mw, mh); const rg = rc.getContext("2d"); rg.drawImage(m, 0, 0);
			rg.globalCompositeOperation = "destination-out"; rg.drawImage(er, 0, 0);
			rg.globalCompositeOperation = "source-in"; rg.fillStyle = col; rg.fillRect(0, 0, mw, mh);
			g.save(); g.globalAlpha = alpha; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(rc, 0, 0, PW, PH); g.restore();
		}

		/* 1. the ground */
		const base = crypt ? (caveish ? "cave" : "flags") : "grass";
		g.fillStyle = pattern(g, base, T, crypt ? (art("stone") || [])[0] : (art("grass") || [])[0]); g.fillRect(0, 0, PW, PH);
		// large soft variations of light and colour over the whole ground
		for (let i = 0; i < W * H / 12; i++) {
			const x = rand(i, 3, 1) * PW, y = rand(i, 5, 2) * PH, r = T * (1.5 + rand(i, 7, 3) * 3);
			const gr = g.createRadialGradient(x, y, 0, x, y, r); const c = crypt ? (rand(i, 9, 4) < .5 ? "0,0,0" : "150,140,120") : (rand(i, 9, 4) < .5 ? "30,50,10" : "190,200,110");
			gr.addColorStop(0, `rgba(${c},${crypt ? .14 : .12})`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
		}
		if (!crypt) paint(mask((t, x, y) => groundAt(x, y) === "dirt", {rough: .38, edge: .22, seed: 3, round: .3}), pattern(g, "dirt", T, (art("dirt") || [])[0]));
		else {
			paint(mask((t, x, y) => groundAt(x, y) === "dirt", {rough: .4, edge: .25, freq: 1.8, seed: 3, round: .5}), pattern(g, "mud", T, (art("dirt") || [])[0]), .8);
			// moss and damp in the corners of a dungeon
			paint(mask((t, x, y) => !WALL.includes(t) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => WALL.includes(tileAt(x + dx, y + dy))) && rand(x, y, 77) < .35, {rough: .45, edge: .25, seed: 11}), "rgba(70,96,52,.9)", .22);
		}

		/* 2. details scattered on the ground */
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const t = tileAt(x, y); const kind = groundAt(x, y); if (kind === "wall" || kind === "water" || kind === "wood") continue;
			for (let i = 0; i < 3; i++) {
				const r = rand(x, y, 100 + i); const px = (x + rand(x, y, 110 + i)) * T, py = (y + rand(x, y, 120 + i)) * T;
				if (kind === "grass") {
					if (r < .35) { // a tuft
						for (let k = 0; k < 7; k++) { const a = -Math.PI / 2 + (rand(x, y, 130 + i * 9 + k) - .5) * 1.6; const l = T * (.08 + rand(y, x, 140 + k) * .1); g.strokeStyle = k % 2 ? "rgba(36,58,20,.55)" : "rgba(160,190,90,.45)"; g.lineWidth = Math.max(.6, T * .02); g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px + Math.cos(a) * l * .5, py + Math.sin(a) * l * .6, px + Math.cos(a) * l, py + Math.sin(a) * l); g.stroke(); }
					} else if (r < .41) { // flowers
						const col = ["#f4f0d8", "#ffd86a", "#c9a5ff", "#ff9aa8"][Math.floor(rand(x, y, 150 + i) * 4)];
						for (let k = 0; k < 4; k++) { g.fillStyle = col; g.beginPath(); g.arc(px + (rand(x, k, 160) - .5) * T * .2, py + (rand(k, y, 161) - .5) * T * .2, T * .022, 0, 7); g.fill(); }
					} else if (r < .45) stone(g, px, py, T * (.04 + rand(x, y, 170 + i) * .05), x * 3 + y * 5 + i, [130, 126, 116], .3);
				} else if (kind === "dirt") {
					if (r < .25) stone(g, px, py, T * (.03 + rand(x, y, 170 + i) * .05), x * 3 + y * 5 + i, [150, 132, 104], .3);
					else if (r < .3) { g.strokeStyle = "rgba(40,28,16,.4)"; g.lineWidth = Math.max(.6, T * .015); g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px + T * .1, py - T * .05, px + T * .2, py + T * .03); g.stroke(); }
				} else {
					if (r < .12) { // a crack
						let cx = px, cy = py, a = rand(x, y, 180 + i) * 6.3; g.strokeStyle = "rgba(10,9,8,.45)"; g.lineWidth = Math.max(.6, T * .015); g.beginPath(); g.moveTo(cx, cy);
						for (let k = 0; k < 4; k++) { a += (rand(x, k, 190 + i) - .5) * 1.4; cx += Math.cos(a) * T * .1; cy += Math.sin(a) * T * .1; g.lineTo(cx, cy); } g.stroke();
					} else if (r < .2) stone(g, px, py, T * (.03 + rand(x, y, 170 + i) * .04), x * 3 + y * 5 + i, [120, 114, 104], .3);
					else if (r < .23 && crypt) { g.fillStyle = "rgba(220,215,200,.5)"; g.beginPath(); g.ellipse(px, py, T * .05, T * .018, rand(x, y, 195) * 3, 0, 7); g.fill(); } // a bone
				}
			}
		}

		/* 3. water: a wet dark bank, the water with its depth, ripples and glints, foam along the shore */
		const isW = (x, y) => WATER.includes(tileAt(x, y));
		const waterM = mask((t, x, y) => WATER.includes(t) || (t === "=" && (isW(x - 1, y) || isW(x + 1, y) || isW(x, y - 1) || isW(x, y + 1))), {rough: .3, edge: .1, freq: 1.7, seed: 7, round: .6});
		if (waterM) {
			castShadow(waterM, crypt ? "rgba(10,12,10,.7)" : "rgba(40,30,14,.75)", T * .35, 0, 0);
			const wg = g.createLinearGradient(0, 0, PW, PH); wg.addColorStop(0, crypt ? "#1d3a3c" : "#2f6f86"); wg.addColorStop(1, crypt ? "#17302f" : "#265d74");
			paint(waterM, wg);
			paint(mask(t => t === "W", {rough: .3, edge: .3, seed: 8}), crypt ? "#0b1a1c" : "#123e56", .75);
			paint(waterM, pattern(g, "ripples", T), .9);
			// the shallow edge: lighter water near the bank, then a line of foam
			rim(waterM, crypt ? "rgba(120,170,160,.5)" : "rgba(140,210,220,.55)", Math.max(2, T * .22), .55);
			rim(waterM, "rgba(240,250,250,.9)", Math.max(1, T * .045), .7);
		}

		// planks: crisp boards (bridges over the water, floors of houses), above the water
		const woodM = mask(t => t === "=", {rough: 0, edge: .02, seed: 5});
		if (woodM) { castShadow(woodM, "rgba(0,0,0,.55)", T * .2, T * .05, T * .08); paint(woodM, pattern(g, "wood", T, (art("wood") || [])[0])); }

		/* 4. walls and cliffs: shadow on the floor, rock, a lit rim, darkness deep inside.
		 * Walls one square thick (drawn with the wall tool: rooms, houses, ruins) are built walls, straight and unbroken
		 * even outdoors or in a cave; thick masses of wall (cave rock, cliffs) stay raw, uneven rock. */
		const built = crypt && !caveish;
		const isWall = (x, y) => WALL.includes(tileAt(x, y));
		const inMass = (x, y) => [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([ox, oy]) => isWall(x + ox, y + oy) && isWall(x + ox + 1, y + oy) && isWall(x + ox, y + oy + 1) && isWall(x + ox + 1, y + oy + 1));
		const thinOf = (t, x, y) => WALL.includes(t) && x >= 0 && y >= 0 && x < W && y < H && !inMass(x, y);
		const wallLayer = (m, asBuilt) => {
			if (!m) return;
			castShadow(m, "rgba(0,0,0,.85)", T * .45, T * .06, T * .1);
			castShadow(m, "rgba(0,0,0,.6)", T * .12, T * .03, T * .05);
			// built walls: courses of blocks; caves and cliffs: raw rock
			paint(m, pattern(g, asBuilt ? "bricks" : "rock", T, (art("wall") || [])[0]));
			paint(m, crypt ? "rgba(8,7,6,.5)" : "rgba(20,18,14,.25)");
			rim(m, crypt ? "rgba(150,140,124,.7)" : "rgba(200,190,170,.6)", Math.max(2, T * .16), .45);
			rim(m, crypt ? "rgba(210,200,180,.7)" : "rgba(220,210,190,.5)", Math.max(1, T * .05), crypt ? .8 : .6);
		};
		const builtOpts = {rough: .06, edge: .03, freq: 1.1, seed: 9, round: 0};
		if (built) wallLayer(mask(t => WALL.includes(t), builtOpts), true);
		else {
			wallLayer(mask((t, x, y) => WALL.includes(t) && !thinOf(t, x, y), {rough: .42, edge: .07, freq: 2.2, seed: 9, round: .7}), false);
			wallLayer(mask(thinOf, builtOpts), true);
		}
		// deep inside the rock: darkness, so only the faces near the floor show
		paint(mask((t, x, y) => { if (!WALL.includes(t)) return false; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!WALL.includes(tileAt(x + dx, y + dy))) return false; return true; }, {rough: .25, edge: .35, seed: 10}), crypt ? "#0a0908" : "#1b1a16", crypt ? .92 : .55);

		/* 5. the things on the squares (art-pack stamps when there are some) */
		const objs = [];
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = tileAt(x, y); if ("xrscDpT".includes(t)) objs.push([t, x, y]); }
		const order = {s: 0, D: 1, r: 2, c: 3, x: 4, p: 5, T: 6};
		objs.sort((a, b) => order[a[0]] - order[b[0]] || a[2] - b[2]);
		for (const [t, x, y] of objs) {
			const cx = x * T + T / 2, cy = y * T + T / 2;
			if (t === "s") { if (!stamp("stairs", x, y)) stairs(g, x * T, y * T, T); }
			else if (t === "D") {
				// turned along the wall it stands in (walls above and below: an upright door), joined to it by stone jambs
				const wl = (dx, dy) => { const q = tileAt(x + dx, y + dy); return WALL.includes(q) || q === "D"; };
				const ns = wl(0, -1) && wl(0, 1), we = wl(-1, 0) && wl(1, 0);
				const vertical = ns || (!we && (wl(0, -1) || wl(0, 1)));
				jambs(g, x * T, y * T, T, vertical, vertical ? wl(0, -1) : wl(-1, 0), vertical ? wl(0, 1) : wl(1, 0), crypt);
				const l = art("door");
				if (l) { const im = l[Math.floor(rand(x, y, 40) * l.length)]; g.save(); g.translate(cx, cy); if (vertical) g.rotate(Math.PI / 2); g.drawImage(im, -T / 2, -T / 2, T, T); g.restore(); }
				else door(g, x * T, y * T, T, vertical);
			}
			else if (t === "r") { if (!stamp("rubble", x, y)) rubble(g, cx, cy, T, x, y, crypt); }
			else if (t === "c") { if (!stamp(crypt ? "coffin" : "crate", x, y) && !stamp("crate", x, y)) (crypt ? coffin : crate)(g, cx, cy, T, x, y); }
			else if (t === "x") { if (!stamp("bush", x, y, 1.1)) bush(g, cx, cy, T, x, y); }
			else if (t === "p") { if (!stamp(crypt ? "pillar" : "rock", x, y, 1.05)) { if (crypt && !caveish) pillar(g, cx, cy, T); else stone(g, cx, cy, T * .45, x * 13 + y * 7, crypt ? [112, 106, 98] : [134, 130, 120], .55); } }
			else if (t === "T") { if (!stamp("tree", x, y, 2.1)) tree(g, cx, cy, T, x, y); }
		}

		return layer;
	}

	/* ---------------- built-in props: painted by code, top-down, for every kind of place ----------------
	 * A prop is used on a map as the picture "gen:<id>" (or "gen:<id>:<variant>"): nothing to download, the same in
	 * the editor, in the game and on the players' page. Each one is drawn once at P px per square. */
	const P = 128;
	const TAU = Math.PI * 2;
	const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
	function shadowE (g, x, y, rx, ry, a = .45) {
		const gr = g.createRadialGradient(x, y, 0, x, y, Math.max(rx, ry));
		gr.addColorStop(0, `rgba(0,0,0,${a})`); gr.addColorStop(.7, `rgba(0,0,0,${a * .5})`); gr.addColorStop(1, "rgba(0,0,0,0)");
		g.save(); g.translate(x, y); g.scale(1, ry / rx); g.translate(-x, -y); g.fillStyle = gr; g.beginPath(); g.arc(x, y, rx, 0, TAU); g.fill(); g.restore();
	}
	const ell = (g, x, y, rx, ry, fill, rot = 0) => { g.beginPath(); g.ellipse(x, y, Math.max(.1, rx), Math.max(.1, ry), rot, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } };
	const circ = (g, x, y, r, fill) => ell(g, x, y, r, r, fill);
	function rrect (g, x, y, w, h, r, fill, stroke, lw = 2) {
		g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h);
		if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
	}
	const lin = (g, x0, y0, x1, y1, stops) => { const gr = g.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, c]) => gr.addColorStop(o, c)); return gr; };
	const rad = (g, x, y, r0, r1, stops) => { const gr = g.createRadialGradient(x, y, r0, x, y, r1); stops.forEach(([o, c]) => gr.addColorStop(o, c)); return gr; };
	/** an uneven blob (blood, snow, puddles): radius per angle from noise */
	function blob (g, cx, cy, r, R, k, fill, n = 28, wob = .35) {
		g.beginPath();
		for (let i = 0; i <= n; i++) { const a = i / n * TAU; const rr = r * (1 - wob / 2 + wob * noise(Math.cos(a) * 1.6 + k, Math.sin(a) * 1.6 + k, k)); const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr * (R || 1); i ? g.lineTo(px, py) : g.moveTo(px, py); }
		g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); }
	}
	/** wood: a base colour with grain lines */
	function wood (g, x, y, w, h, r, {hue = 28, light = 34, planks = 0, vertical = false} = {}) {
		g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
		g.fillStyle = lin(g, x, y, x + (vertical ? w : 0), y + (vertical ? 0 : h), [[0, hsl(hue, 45, light + 6)], [1, hsl(hue, 48, light - 6)]]); g.fillRect(x, y, w, h);
		g.strokeStyle = hsl(hue, 40, light - 14, .45); g.lineWidth = 1.2;
		const L = vertical ? w : h, D = vertical ? h : w;
		for (let i = 0; i < 9; i++) { const o = (i + .5) / 9 * L + (r() - .5) * 4; g.beginPath(); for (let t = 0; t <= 1.001; t += .1) { const p = t * D, q = o + Math.sin(t * 6 + i) * 1.6; vertical ? (t ? g.lineTo(x + q, y + p) : g.moveTo(x + q, y + p)) : (t ? g.lineTo(x + p, y + q) : g.moveTo(x + p, y + q)); } g.stroke(); }
		if (planks) { g.strokeStyle = hsl(hue, 45, light - 20, .8); g.lineWidth = 2; for (let i = 1; i < planks; i++) { const o = i / planks * L; g.beginPath(); vertical ? (g.moveTo(x + o, y), g.lineTo(x + o, y + h)) : (g.moveTo(x, y + o), g.lineTo(x + w, y + o)); g.stroke(); } }
		g.restore();
	}
	/** a bone, drawn along its axis from (x0,y0) to (x1,y1) */
	function bone (g, x0, y0, x1, y1, t, col = "#e7dcc3") {
		const a = Math.atan2(y1 - y0, x1 - x0), L = Math.hypot(x1 - x0, y1 - y0);
		g.save(); g.translate(x0, y0); g.rotate(a);
		g.fillStyle = "rgba(0,0,0,.3)"; g.fillRect(t * .3, -t * .3 + 3, L - t * .6, t * .7);
		g.fillStyle = col; g.strokeStyle = "rgba(90,78,58,.8)"; g.lineWidth = 1.5;
		g.beginPath(); g.rect(t * .3, -t * .32, L - t * .6, t * .64); g.fill(); g.stroke();
		for (const ex of [0, L]) for (const s of [-1, 1]) { g.beginPath(); g.arc(ex + (ex ? -t * .25 : t * .25), s * t * .32, t * .42, 0, TAU); g.fill(); g.stroke(); }
		g.fillStyle = col; g.fillRect(t * .25, -t * .3, L - t * .5, t * .6);
		g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(t * .4, -t * .25, L - t * .8, t * .15);
		g.restore();
	}
	function skull (g, cx, cy, s, rot = 0) {
		g.save(); g.translate(cx, cy); g.rotate(rot);
		shadowE(g, 4, 6, s * .62, s * .72, .5);
		ell(g, 0, -s * .1, s * .5, s * .58, rad(g, -s * .15, -s * .3, s * .05, s * .7, [[0, "#f4ecd9"], [1, "#b8a986"]]));
		rrect(g, -s * .3, s * .25, s * .6, s * .32, s * .1, "#d9cdb0");
		g.strokeStyle = "rgba(90,78,58,.7)"; g.lineWidth = 1.2; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(i * s * .1, s * .3); g.lineTo(i * s * .1, s * .55); g.stroke(); }
		ell(g, -s * .19, s * .05, s * .13, s * .15, "#1d1610"); ell(g, s * .19, s * .05, s * .13, s * .15, "#1d1610");
		g.beginPath(); g.moveTo(0, s * .17); g.lineTo(-s * .06, s * .27); g.lineTo(s * .06, s * .27); g.closePath(); g.fillStyle = "#2a2018"; g.fill();
		g.strokeStyle = "rgba(110,95,70,.5)"; g.beginPath(); g.moveTo(-s * .1, -s * .55); g.quadraticCurveTo(0, -s * .3, s * .12, -s * .5); g.stroke();
		g.restore();
	}
	function flame (g, x, y, s, k = 0) {
		g.fillStyle = rad(g, x, y, 0, s * 2.4, [[0, "rgba(255,200,90,.55)"], [.4, "rgba(255,140,40,.2)"], [1, "rgba(255,120,30,0)"]]); g.beginPath(); g.arc(x, y, s * 2.4, 0, TAU); g.fill();
		blob(g, x, y, s, 1, k, rad(g, x, y, 0, s, [[0, "#fff6c8"], [.45, "#ffc33d"], [1, "#e0561c"]]), 16, .5);
	}
	function stone (g, x, y, r, k, base = [120, 116, 108]) {
		shadowE(g, x + r * .2, y + r * .3, r * 1.1, r * .9, .45);
		blob(g, x, y, r, .85, k, rad(g, x - r * .3, y - r * .3, r * .1, r * 1.2, [[0, `rgb(${base.map(v => v + 40)})`], [1, `rgb(${base.map(v => v - 30)})`]]), 14, .3);
	}
	function leaf (g, x, y, s, a, col) { g.save(); g.translate(x, y); g.rotate(a); ell(g, 0, 0, s, s * .45, col); g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 1; g.beginPath(); g.moveTo(-s, 0); g.lineTo(s, 0); g.stroke(); g.restore(); }
	function twig (g, x, y, a, len, w, depth, r, col) {
		if (depth <= 0 || len < 4) return;
		const x1 = x + Math.cos(a) * len, y1 = y + Math.sin(a) * len;
		g.strokeStyle = col; g.lineWidth = w; g.lineCap = "round"; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo((x + x1) / 2 + (r() - .5) * len * .3, (y + y1) / 2 + (r() - .5) * len * .3, x1, y1); g.stroke();
		const n = 2 + (r() < .4 ? 1 : 0);
		for (let i = 0; i < n; i++) twig(g, x1, y1, a + (r() - .5) * 1.4, len * (.55 + r() * .2), w * .62, depth - 1, r, col);
	}

	/* the catalogue: id, name, folder, width, height (squares), painter (g, W, H, r) */
	const PROPS = [
		// ---- bones and death
		["bone", "Bone", "Bones and blood", 1, 1, (g, W, H, r) => { const a = r() * TAU; bone(g, W / 2 - Math.cos(a) * 40, H / 2 - Math.sin(a) * 40, W / 2 + Math.cos(a) * 40, H / 2 + Math.sin(a) * 40, 10); }],
		["bones", "Pile of bones", "Bones and blood", 1, 1, (g, W, H, r) => { shadowE(g, W / 2, H / 2 + 4, W * .38, H * .3, .35); for (let i = 0; i < 9; i++) { const a = r() * TAU, cx = W / 2 + (r() - .5) * W * .45, cy = H / 2 + (r() - .5) * H * .45, L = 18 + r() * 22; bone(g, cx - Math.cos(a) * L, cy - Math.sin(a) * L, cx + Math.cos(a) * L, cy + Math.sin(a) * L, 6 + r() * 3, r() < .5 ? "#e7dcc3" : "#d6c8a6"); } }],
		["skull", "Skull", "Bones and blood", 1, 1, (g, W, H, r) => skull(g, W / 2, H / 2, W * .42, (r() - .5) * .8)],
		["skulls", "Pile of skulls", "Bones and blood", 1, 1, (g, W, H, r) => { shadowE(g, W / 2, H / 2 + 6, W * .42, H * .34, .4); for (let i = 0; i < 4; i++) { const a = r() * TAU; bone(g, W / 2 + Math.cos(a) * 30, H / 2 + Math.sin(a) * 30, W / 2 - Math.cos(a) * 30, H / 2 - Math.sin(a) * 30, 6); } [[.32, .38], [.66, .36], [.5, .62], [.3, .7], [.7, .68]].forEach(([x, y]) => skull(g, W * x, H * y, W * .2, (r() - .5) * 1.2)); }],
		["skeleton", "Skeleton", "Bones and blood", 1, 2, (g, W, H, r) => {
			shadowE(g, W / 2, H / 2, W * .3, H * .42, .15);
			const c = W / 2; const tw = (x0, y0, x1, y1) => bone(g, x0 + (r() - .5) * 4, y0 + (r() - .5) * 4, x1 + (r() - .5) * 4, y1 + (r() - .5) * 4, 6);
			tw(c - 6, H * .56, c - 18, H * .76); tw(c - 18, H * .77, c - 14, H * .95); tw(c + 6, H * .56, c + 20, H * .75); tw(c + 20, H * .76, c + 24, H * .94);
			tw(c - 22, H * .2, c - 38, H * .34); tw(c - 38, H * .35, c - 34, H * .5); tw(c + 22, H * .2, c + 40, H * .33); tw(c + 40, H * .34, c + 46, H * .48);
			for (let i = 0; i < 11; i++) circ(g, c, H * .18 + i * H * .034, 4.5, i % 2 ? "#d8cba9" : "#e9dfc7");
			g.strokeStyle = "#e2d6b9"; g.lineWidth = 4; g.lineCap = "round"; for (let i = 0; i < 5; i++) for (const s of [-1, 1]) { const y = H * .2 + i * 9; g.beginPath(); g.moveTo(c, y); g.quadraticCurveTo(c + s * 26, y + 2, c + s * 22, y + 14); g.stroke(); }
			ell(g, c, H * .56, 20, 12, "#ddd0b2"); ell(g, c - 8, H * .56, 5, 5, "#3a2c20"); ell(g, c + 8, H * .56, 5, 5, "#3a2c20");
			skull(g, c, H * .1, W * .26, (r() - .5) * .6);
		}],
		["ribcage", "Ribcage", "Bones and blood", 1, 1, (g, W, H, r) => { shadowE(g, W / 2, H / 2, W * .35, H * .35, .3); const c = W / 2; for (let i = 0; i < 9; i++) circ(g, c, H * .2 + i * H * .07, 5, "#e3d8bd"); g.strokeStyle = "#e7dcc3"; g.lineWidth = 6; g.lineCap = "round"; for (let i = 0; i < 6; i++) for (const s of [-1, 1]) { const y = H * .24 + i * 13; g.beginPath(); g.moveTo(c, y); g.quadraticCurveTo(c + s * 46, y - 4, c + s * 38, y + 22); g.stroke(); } }],
		["blood", "Pool of blood", "Bones and blood", 1, 1, (g, W, H, r) => { const k = r() * 50; blob(g, W / 2, H / 2, W * .38, .85, k, rad(g, W / 2, H / 2, 4, W * .4, [[0, "#6d0b0b"], [.75, "#8c1414"], [1, "#4a0606"]]), 32, .45); g.fillStyle = "rgba(255,255,255,.18)"; ell(g, W * .42, H * .4, W * .08, H * .03, null, -.5); g.fill(); }],
		["blood_splatter", "Blood splatter", "Bones and blood", 1, 1, (g, W, H, r) => { blob(g, W / 2, H / 2, W * .2, 1, r() * 40, "#7a0e0e", 22, .6); for (let i = 0; i < 24; i++) { const a = r() * TAU, d = W * (.18 + r() * .3); circ(g, W / 2 + Math.cos(a) * d, H / 2 + Math.sin(a) * d, 1.5 + r() * 5, r() < .5 ? "#7a0e0e" : "#5c0808"); } }],
		["blood_trail", "Blood trail", "Bones and blood", 1, 2, (g, W, H, r) => { for (let i = 0; i < 9; i++) { const y = H * (.08 + i * .1), x = W / 2 + Math.sin(i * .9) * 14; blob(g, x, y, 10 + r() * 9, 1.6, r() * 30, `rgba(${110 + r() * 30},10,10,${.6 + r() * .35})`, 14, .6); } }],
		// ---- furniture
		["chest", "Chest", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 8, W * .42, H * .32, .5); wood(g, W * .14, H * .24, W * .72, H * .52, r, {hue: 26, light: 32, planks: 3}); g.fillStyle = "#4b4b50"; for (const x of [.24, .7]) g.fillRect(W * x, H * .24, W * .07, H * .52); rrect(g, W * .14, H * .24, W * .72, H * .52, 4, null, "#2a1a0e", 3); rrect(g, W * .45, H * .7, W * .1, H * .1, 2, "#d9b25a", "#7a5b20", 1.5); }],
		["chest_open", "Open chest with gold", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 8, W * .42, H * .35, .5); wood(g, W * .14, H * .1, W * .72, H * .26, r, {hue: 26, light: 26, planks: 2}); wood(g, W * .14, H * .38, W * .72, H * .48, r, {hue: 26, light: 34}); rrect(g, W * .2, H * .44, W * .6, H * .36, 3, "#2a1c10"); for (let i = 0; i < 40; i++) circ(g, W * (.24 + r() * .52), H * (.48 + r() * .28), 4 + r() * 2, r() < .5 ? "#f0c44c" : "#c99a2a"); circ(g, W * .4, H * .58, 6, "#c0303a"); circ(g, W * .62, H * .66, 5, "#3a7ac0"); }],
		["chair", "Chair", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 3, H / 2 + 6, W * .3, H * .3, .45); wood(g, W * .27, H * .3, W * .46, H * .44, r, {hue: 25, light: 36}); wood(g, W * .25, H * .2, W * .5, H * .1, r, {hue: 25, light: 26}); rrect(g, W * .27, H * .3, W * .46, H * .44, 3, null, "#3a2412", 2.5); }],
		["stool", "Stool", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 3, H / 2 + 5, W * .22, H * .22, .45); circ(g, W / 2, H / 2, W * .2, rad(g, W * .45, H * .45, 2, W * .22, [[0, "#9a6a3c"], [1, "#5e3c1e"]])); g.strokeStyle = "rgba(40,22,10,.5)"; g.lineWidth = 1; for (let i = 1; i < 4; i++) { g.beginPath(); g.arc(W / 2, H / 2, i * 6, 0, TAU); g.stroke(); } }],
		["table_round", "Round table", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 5, H / 2 + 8, W * .46, H * .46, .5); circ(g, W / 2, H / 2, W * .43, rad(g, W * .42, H * .42, 4, W * .46, [[0, "#9c6c3c"], [1, "#5a381a"]])); g.strokeStyle = "rgba(50,28,12,.35)"; g.lineWidth = 1.2; for (let i = 1; i < 7; i++) { g.beginPath(); g.arc(W / 2, H / 2, i * 8 + r() * 2, 0, TAU); g.stroke(); } g.strokeStyle = "#3a2412"; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, H / 2, W * .43, 0, TAU); g.stroke(); }],
		["table_long", "Long table", "Furniture", 2, 1, (g, W, H, r) => { shadowE(g, W / 2 + 6, H / 2 + 8, W * .46, H * .36, .5); wood(g, W * .05, H * .18, W * .9, H * .64, r, {hue: 27, light: 34, planks: 4, vertical: false}); rrect(g, W * .05, H * .18, W * .9, H * .64, 4, null, "#3a2412", 3); }],
		["bench", "Bench", "Furniture", 2, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .45, H * .2, .45); wood(g, W * .06, H * .36, W * .88, H * .28, r, {hue: 27, light: 36}); rrect(g, W * .06, H * .36, W * .88, H * .28, 3, null, "#3a2412", 2.5); }],
		["bed", "Bed", "Furniture", 1, 2, (g, W, H, r) => { shadowE(g, W / 2 + 5, H / 2 + 8, W * .48, H * .48, .5); wood(g, W * .08, H * .03, W * .84, H * .94, r, {hue: 25, light: 28}); rrect(g, W * .14, H * .08, W * .72, H * .86, 6, "#e6dcc6"); rrect(g, W * .2, H * .1, W * .6, H * .14, 10, "#f6f0e2", "rgba(0,0,0,.15)", 1.5); rrect(g, W * .14, H * .34, W * .72, H * .6, 6, lin(g, 0, H * .34, 0, H, [[0, "#8e2a2a"], [1, "#5e1a1a"]])); g.strokeStyle = "rgba(255,255,255,.15)"; g.lineWidth = 2; for (let i = 1; i < 5; i++) { g.beginPath(); g.moveTo(W * .14, H * (.34 + i * .12)); g.lineTo(W * .86, H * (.36 + i * .12)); g.stroke(); } }],
		["barrel", "Barrel", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 7, W * .38, H * .38, .5); circ(g, W / 2, H / 2, W * .36, rad(g, W * .45, H * .45, 4, W * .38, [[0, "#97683a"], [1, "#4e3218"]])); g.strokeStyle = "rgba(40,22,10,.6)"; g.lineWidth = 1.5; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(W / 2 + i * 9, H / 2 - Math.sqrt(Math.max(0, (W * .36) ** 2 - (i * 9) ** 2))); g.lineTo(W / 2 + i * 9, H / 2 + Math.sqrt(Math.max(0, (W * .36) ** 2 - (i * 9) ** 2))); g.stroke(); } for (const rr of [.36, .27]) { g.strokeStyle = "#3d3d42"; g.lineWidth = 4; g.beginPath(); g.arc(W / 2, H / 2, W * rr, 0, TAU); g.stroke(); } }],
		["crate", "Crate", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 5, H / 2 + 8, W * .42, H * .42, .5); wood(g, W * .12, H * .12, W * .76, H * .76, r, {hue: 32, light: 44, planks: 4}); g.strokeStyle = "#5a3c1c"; g.lineWidth = 7; g.strokeRect(W * .15, H * .15, W * .7, H * .7); g.beginPath(); g.moveTo(W * .17, H * .17); g.lineTo(W * .83, H * .83); g.stroke(); }],
		["bookshelf", "Bookshelf", "Furniture", 2, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .48, H * .3, .45); wood(g, W * .03, H * .25, W * .94, H * .5, r, {hue: 25, light: 24}); let x = W * .06; while (x < W * .93) { const bw = 6 + r() * 10; rrect(g, x, H * .3, bw - 1.5, H * .4, 1.5, hsl([0, 25, 45, 120, 210, 280][Math.floor(r() * 6)], 45, 25 + r() * 15)); x += bw; } }],
		["rug", "Rug", "Furniture", 2, 3, (g, W, H, r) => { rrect(g, W * .06, H * .04, W * .88, H * .92, 4, "#7a1f22"); g.strokeStyle = "#d4a447"; g.lineWidth = 6; g.strokeRect(W * .12, H * .08, W * .76, H * .84); g.strokeStyle = "#2c3e6b"; g.lineWidth = 10; g.strokeRect(W * .18, H * .13, W * .64, H * .74); ell(g, W / 2, H / 2, W * .2, H * .18, null); g.strokeStyle = "#d4a447"; g.lineWidth = 5; g.stroke(); g.save(); g.translate(W / 2, H / 2); g.rotate(Math.PI / 4); g.fillStyle = "#2c3e6b"; g.fillRect(-W * .08, -W * .08, W * .16, W * .16); g.restore(); g.strokeStyle = "#e3d2a6"; g.lineWidth = 2; for (let x = W * .08; x < W * .92; x += 6) { g.beginPath(); g.moveTo(x, H * .04); g.lineTo(x, H * .015); g.moveTo(x, H * .96); g.lineTo(x, H * .985); g.stroke(); } }],
		["curtain", "Curtain", "Furniture", 2, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .48, H * .18, .4); g.fillStyle = "#3e3e44"; g.fillRect(W * .02, H * .3, W * .96, 5); const n = 14; for (let i = 0; i < n; i++) { const x = W * .04 + i * W * .92 / n, w = W * .92 / n; g.fillStyle = lin(g, x, 0, x + w, 0, [[0, "#5e1420"], [.5, "#9a2a3a"], [1, "#4a0e18"]]); g.beginPath(); g.ellipse(x + w / 2, H * .45, w * .62, H * .12, 0, 0, TAU); g.fill(); } g.fillStyle = "#d4a447"; for (const x of [.04, .96]) circ(g, W * x, H * .3 + 2, 5, "#d4a447"); }],
		["sack", "Sack", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 7, W * .32, H * .3, .45); blob(g, W / 2, H / 2, W * .3, .9, r() * 30, rad(g, W * .42, H * .42, 4, W * .34, [[0, "#cdb58a"], [1, "#8a7350"]]), 18, .25); g.strokeStyle = "#5b4628"; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, H * .3, 8, 0, TAU); g.stroke(); }],
		["urn", "Clay urn", "Furniture", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .3, H * .3, .45); circ(g, W / 2, H / 2, W * .28, rad(g, W * .42, H * .42, 3, W * .3, [[0, "#c9784a"], [1, "#7a3e20"]])); circ(g, W / 2, H / 2, W * .12, "#2a1810"); g.strokeStyle = "#e0a070"; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, H / 2, W * .14, 0, TAU); g.stroke(); }],
		// ---- table and light
		["candelabra", "Candelabra", "Table and light", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 3, H / 2 + 5, W * .3, H * .3, .4); g.strokeStyle = "#b88a2e"; g.lineWidth = 5; for (let i = 0; i < 5; i++) { const a = i / 5 * TAU - Math.PI / 2; g.beginPath(); g.moveTo(W / 2, H / 2); g.lineTo(W / 2 + Math.cos(a) * W * .26, H / 2 + Math.sin(a) * H * .26); g.stroke(); } circ(g, W / 2, H / 2, 9, "#d8a948"); for (let i = 0; i < 5; i++) { const a = i / 5 * TAU - Math.PI / 2, x = W / 2 + Math.cos(a) * W * .26, y = H / 2 + Math.sin(a) * H * .26; circ(g, x, y, 7, "#efe6cf"); flame(g, x, y, 4.5, i); } }],
		["candle", "Candles", "Table and light", 1, 1, (g, W, H, r) => { for (let i = 0; i < 3; i++) { const x = W * (.35 + r() * .3), y = H * (.35 + r() * .3); circ(g, x + 2, y + 3, 7, "rgba(0,0,0,.35)"); circ(g, x, y, 6.5, "#efe6cf"); blob(g, x + 5, y + 6, 5, 1, i * 3, "rgba(239,230,207,.8)", 10, .6); flame(g, x, y, 4, i); } }],
		["lantern", "Lantern", "Table and light", 1, 1, (g, W, H, r) => { g.fillStyle = rad(g, W / 2, H / 2, 0, W * .5, [[0, "rgba(255,200,90,.45)"], [1, "rgba(255,180,60,0)"]]); g.fillRect(0, 0, W, H); g.save(); g.translate(W / 2, H / 2); g.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; g.lineTo(Math.cos(a) * 18, Math.sin(a) * 18); } g.closePath(); g.fillStyle = "#2e2e32"; g.fill(); g.restore(); circ(g, W / 2, H / 2, 12, rad(g, W / 2, H / 2, 0, 12, [[0, "#fff3c0"], [1, "#f0a030"]])); circ(g, W / 2, H / 2, 4, "#2e2e32"); }],
		["mug", "Mug of ale", "Table and light", 1, 1, (g, W, H, r) => { const x = W / 2, y = H / 2; circ(g, x + 2, y + 3, 15, "rgba(0,0,0,.35)"); g.strokeStyle = "#6a4422"; g.lineWidth = 5; g.beginPath(); g.arc(x + 17, y, 7, -1.3, 1.3); g.stroke(); circ(g, x, y, 14, "#7a5230"); circ(g, x, y, 11, "#f2e6c4"); circ(g, x - 3, y - 2, 4, "rgba(255,255,255,.6)"); }],
		["goblet", "Goblet of wine", "Table and light", 1, 1, (g, W, H, r) => { const x = W / 2, y = H / 2; circ(g, x + 2, y + 3, 13, "rgba(0,0,0,.35)"); circ(g, x, y, 12, "#d9a940"); circ(g, x, y, 9, "#5a0d1e"); circ(g, x - 3, y - 3, 2.5, "rgba(255,255,255,.4)"); }],
		["plate", "Plate of food", "Table and light", 1, 1, (g, W, H, r) => { const x = W / 2, y = H / 2; circ(g, x + 2, y + 3, 24, "rgba(0,0,0,.35)"); circ(g, x, y, 23, "#e8e2d4"); circ(g, x, y, 17, "#d6cfbd"); ell(g, x - 4, y - 2, 11, 8, "#a8642c", .4); ell(g, x + 8, y + 6, 6, 5, "#c94a2a"); for (let i = 0; i < 5; i++) circ(g, x + 6 + (r() - .5) * 12, y - 8 + (r() - .5) * 8, 2.5, "#4a8a3a"); }],
		["bottle", "Bottle", "Table and light", 1, 1, (g, W, H, r) => { g.save(); g.translate(W / 2, H / 2); g.rotate(r() * TAU); ell(g, 3, 4, 22, 9, "rgba(0,0,0,.35)"); ell(g, -4, 0, 16, 9, "#2e6b3c"); g.fillStyle = "#2e6b3c"; g.fillRect(10, -3.5, 14, 7); g.fillStyle = "#8a6a40"; g.fillRect(22, -3.5, 5, 7); ell(g, -6, -3, 9, 2.5, "rgba(255,255,255,.3)"); g.restore(); }],
		["cauldron", "Cauldron", "Table and light", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 7, W * .42, H * .42, .5); circ(g, W / 2, H / 2, W * .38, "#26262a"); circ(g, W / 2, H / 2, W * .3, rad(g, W / 2, H / 2, 2, W * .3, [[0, "#9fe86a"], [1, "#3c8a2a"]])); for (let i = 0; i < 7; i++) { const x = W / 2 + (r() - .5) * W * .4, y = H / 2 + (r() - .5) * H * .4; circ(g, x, y, 2 + r() * 4, "rgba(220,255,190,.6)"); } g.strokeStyle = "#4a4a50"; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, H / 2, W * .36, 0, TAU); g.stroke(); }],
		// ---- camp and travel
		["campfire", "Campfire", "Camp", 1, 1, (g, W, H, r) => { g.fillStyle = rad(g, W / 2, H / 2, 0, W * .5, [[0, "rgba(255,170,60,.35)"], [1, "rgba(255,150,40,0)"]]); g.fillRect(0, 0, W, H); for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; stone(g, W / 2 + Math.cos(a) * W * .33, H / 2 + Math.sin(a) * H * .33, 9, i * 7); } circ(g, W / 2, H / 2, W * .26, "#2a1d14"); for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI + .3; g.save(); g.translate(W / 2, H / 2); g.rotate(a); rrect(g, -W * .24, -5, W * .48, 10, 4, "#5a3a1e"); g.restore(); } flame(g, W / 2, H / 2, W * .14, 3); }],
		["tent", "Tent", "Camp", 2, 2, (g, W, H, r) => { shadowE(g, W / 2 + 8, H / 2 + 12, W * .44, H * .42, .5); const x0 = W * .14, x1 = W * .86, y0 = H * .12, y1 = H * .88; g.fillStyle = lin(g, x0, 0, W / 2, 0, [[0, "#b49a6c"], [1, "#d8c49a"]]); g.fillRect(x0, y0, W / 2 - x0, y1 - y0); g.fillStyle = lin(g, W / 2, 0, x1, 0, [[0, "#a88c5e"], [1, "#8a7048"]]); g.fillRect(W / 2, y0, x1 - W / 2, y1 - y0); g.strokeStyle = "#5e4a2a"; g.lineWidth = 4; g.beginPath(); g.moveTo(W / 2, y0 - 6); g.lineTo(W / 2, y1 + 6); g.stroke(); g.strokeStyle = "rgba(60,46,26,.35)"; g.lineWidth = 2; for (let i = 1; i < 4; i++) { const y = y0 + (y1 - y0) * i / 4; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); } g.strokeStyle = "#8a7a5a"; g.lineWidth = 1.5; for (const [ax, ay, bx, by] of [[x0, y0, 6, 6], [x1, y0, W - 6, 6], [x0, y1, 6, H - 6], [x1, y1, W - 6, H - 6]]) { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); circ(g, bx, by, 3, "#5a4a32"); } ell(g, W / 2, y1 - 2, 16, 8, "#3a2c18"); }],
		["bedroll", "Bedroll", "Camp", 1, 2, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .36, H * .45, .4); rrect(g, W * .2, H * .12, W * .6, H * .8, 10, lin(g, W * .2, 0, W * .8, 0, [[0, "#4e6a3a"], [1, "#36502a"]])); rrect(g, W * .16, H * .06, W * .68, H * .14, 14, "#6a5a3c"); g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 2; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(W * .2, H * (.2 + i * .18)); g.lineTo(W * .8, H * (.22 + i * .18)); g.stroke(); } }],
		["firewood", "Firewood", "Camp", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .38, H * .32, .45); for (let row = 0; row < 3; row++) for (let i = 0; i < 4 - row; i++) { const x = W * .24 + i * 22 + row * 11, y = H * .64 - row * 18; circ(g, x, y, 11, "#6a4626"); circ(g, x, y, 8, "#c79a62"); g.strokeStyle = "rgba(90,60,30,.6)"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 4, 0, TAU); g.stroke(); } }],
		["brazier", "Brazier", "Camp", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 3, H / 2 + 5, W * .36, H * .36, .45); circ(g, W / 2, H / 2, W * .32, "#2a2a2e"); circ(g, W / 2, H / 2, W * .26, "#3a1a10"); for (let i = 0; i < 14; i++) circ(g, W / 2 + (r() - .5) * W * .36, H / 2 + (r() - .5) * H * .36, 4 + r() * 3, r() < .5 ? "#ff7a2a" : "#c73a12"); flame(g, W / 2, H / 2, W * .12, 5); }],
		["torch", "Wall torch", "Camp", 1, 1, (g, W, H, r) => { rrect(g, W * .44, H * .1, W * .12, H * .3, 3, "#5a3a1e"); circ(g, W / 2, H * .14, 7, "#2a2a2a"); flame(g, W / 2, H * .14, 9, 2); }],
		// ---- dungeon
		["cage", "Cage", "Dungeon", 2, 2, (g, W, H, r) => { shadowE(g, W / 2 + 6, H / 2 + 10, W * .46, H * .46, .4); g.fillStyle = "rgba(20,18,16,.35)"; g.fillRect(W * .1, H * .1, W * .8, H * .8); g.strokeStyle = "#3e3e44"; g.lineWidth = 7; g.strokeRect(W * .1, H * .1, W * .8, H * .8); g.lineWidth = 4; g.strokeStyle = "#55555c"; for (let i = 1; i < 8; i++) { const o = W * .1 + i * W * .8 / 8; g.beginPath(); g.moveTo(o, H * .1); g.lineTo(o, H * .9); g.stroke(); g.beginPath(); g.moveTo(W * .1, o); g.lineTo(W * .9, o); g.stroke(); } g.strokeStyle = "rgba(255,255,255,.12)"; g.lineWidth = 1.5; g.strokeRect(W * .1 - 2, H * .1 - 2, W * .8, H * .8); }],
		["chains", "Chains", "Dungeon", 1, 1, (g, W, H, r) => { const a0 = r() * TAU; let x = W / 2 - Math.cos(a0) * W * .38, y = H / 2 - Math.sin(a0) * H * .38; for (let i = 0; i < 12; i++) { const a = a0 + Math.sin(i * .6) * .4; g.save(); g.translate(x, y); g.rotate(a + (i % 2) * Math.PI / 2 * 0); ell(g, 2, 3, 7, i % 2 ? 2.5 : 4.5, "rgba(0,0,0,.35)"); g.strokeStyle = "#6a6a72"; g.lineWidth = 3; g.beginPath(); g.ellipse(0, 0, 7, i % 2 ? 2.5 : 4.5, 0, 0, TAU); g.stroke(); g.restore(); x += Math.cos(a) * 8.5; y += Math.sin(a) * 8.5; } }],
		["well", "Well", "Dungeon", 2, 2, (g, W, H, r) => { shadowE(g, W / 2 + 8, H / 2 + 10, W * .4, H * .4, .5); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; stone(g, W / 2 + Math.cos(a) * W * .3, H / 2 + Math.sin(a) * H * .3, 16, i * 5, [110, 106, 100]); } circ(g, W / 2, H / 2, W * .24, rad(g, W / 2, H / 2, 4, W * .24, [[0, "#0c1a24"], [1, "#23394a"]])); g.fillStyle = "#5a3a1e"; g.fillRect(W * .12, H / 2 - 7, W * .76, 14); circ(g, W / 2, H / 2, 10, "#8a6a40"); }],
		["altar", "Altar", "Dungeon", 2, 1, (g, W, H, r) => { shadowE(g, W / 2 + 6, H / 2 + 8, W * .46, H * .4, .5); rrect(g, W * .06, H * .14, W * .88, H * .72, 4, lin(g, 0, H * .14, 0, H * .86, [[0, "#a29c92"], [1, "#6c665e"]]), "#3e3a34", 3); g.fillStyle = "#6a1424"; g.fillRect(W * .36, H * .14, W * .28, H * .72); g.fillStyle = "#d4a447"; g.fillRect(W * .36, H * .14, W * .28, 3); g.fillRect(W * .36, H * .86 - 3, W * .28, 3); for (const x of [.15, .85]) { circ(g, W * x, H / 2, 7, "#efe6cf"); flame(g, W * x, H / 2, 4.5, x * 10); } }],
		["trapdoor", "Trapdoor", "Dungeon", 1, 1, (g, W, H, r) => { rrect(g, W * .12, H * .12, W * .76, H * .76, 3, null, "#1a120a", 5); wood(g, W * .14, H * .14, W * .72, H * .72, r, {hue: 26, light: 30, planks: 4, vertical: true}); g.fillStyle = "#3e3e44"; g.fillRect(W * .14, H * .3, W * .72, 6); g.fillRect(W * .14, H * .66, W * .72, 6); g.strokeStyle = "#5a5a62"; g.lineWidth = 4; g.beginPath(); g.arc(W * .5, H * .5, 9, 0, TAU); g.stroke(); }],
		["spikes", "Spike trap", "Dungeon", 1, 1, (g, W, H, r) => { rrect(g, W * .1, H * .1, W * .8, H * .8, 3, "#2a2826", "#4a4642", 3); for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) { const px = W * (.18 + x * .16), py = H * (.18 + y * .16); circ(g, px + 2, py + 2, 5, "rgba(0,0,0,.5)"); circ(g, px, py, 5, rad(g, px - 1.5, py - 1.5, 0, 5, [[0, "#d8d8dc"], [1, "#5a5a60"]])); } }],
		["web", "Spider web", "Dungeon", 2, 2, (g, W, H, r) => { g.strokeStyle = "rgba(235,235,240,.55)"; g.lineWidth = 1.4; const c = [W * (.4 + r() * .2), H * (.4 + r() * .2)]; const n = 11; const ang = Array.from({length: n}, (_, i) => i / n * TAU + (r() - .5) * .3); for (const a of ang) { g.beginPath(); g.moveTo(...c); g.lineTo(c[0] + Math.cos(a) * W * .48, c[1] + Math.sin(a) * H * .48); g.stroke(); } for (let k = 1; k < 9; k++) { g.beginPath(); ang.forEach((a, i) => { const d = k * W * .05 * (1 + (r() - .5) * .1); const px = c[0] + Math.cos(a) * d, py = c[1] + Math.sin(a) * d; i ? g.lineTo(px, py) : g.moveTo(px, py); }); g.closePath(); g.stroke(); } }],
		["statue_base", "Broken statue", "Dungeon", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 5, H / 2 + 8, W * .44, H * .44, .5); rrect(g, W * .1, H * .1, W * .8, H * .8, 3, lin(g, 0, 0, W, H, [[0, "#b4aea4"], [1, "#6e685e"]]), "#4a463e", 3); blob(g, W * .48, H * .46, W * .2, 1, 8, rad(g, W * .42, H * .4, 2, W * .24, [[0, "#cfc8bc"], [1, "#8a8478"]]), 12, .5); for (let i = 0; i < 4; i++) stone(g, W * (.2 + r() * .6), H * (.75 + r() * .12), 5, i, [150, 146, 138]); }],
		// ---- nature
		["dead_tree", "Dead tree", "Nature", 2, 2, (g, W, H, r) => { shadowE(g, W / 2 + 10, H / 2 + 14, W * .4, H * .36, .35); for (let i = 0; i < 7; i++) twig(g, W / 2, H / 2, i / 7 * TAU + r() * .5, W * (.16 + r() * .08), 9, 4, r, i % 2 ? "#4a3f34" : "#5a4e42"); circ(g, W / 2, H / 2, 14, rad(g, W / 2 - 3, H / 2 - 3, 1, 14, [[0, "#7a6c5c"], [1, "#3e342a"]])); }],
		["bramble", "Thorny bramble", "Nature", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 3, H / 2 + 5, W * .42, H * .4, .3); for (let i = 0; i < 16; i++) { const a = r() * TAU; const x0 = W / 2 + (r() - .5) * W * .3, y0 = H / 2 + (r() - .5) * H * .3; g.strokeStyle = r() < .5 ? "#3b2a1a" : "#4a3a22"; g.lineWidth = 2.2; g.beginPath(); g.moveTo(x0, y0); const x1 = x0 + Math.cos(a) * W * .3, y1 = y0 + Math.sin(a) * H * .3; g.quadraticCurveTo(x0 + Math.cos(a + 1) * 20, y0 + Math.sin(a + 1) * 20, x1, y1); g.stroke(); for (let t = .2; t < 1; t += .2) { const px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a + 1.6) * 5, py + Math.sin(a + 1.6) * 5); g.stroke(); } } for (let i = 0; i < 10; i++) leaf(g, W * (.2 + r() * .6), H * (.2 + r() * .6), 4 + r() * 2, r() * TAU, "#2f4a22"); }],
		["bush_dry", "Dry bush", "Nature", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 6, W * .4, H * .38, .35); for (let i = 0; i < 9; i++) twig(g, W / 2, H / 2, i / 9 * TAU + r() * .4, W * .2, 3, 3, r, "#7a6438"); }],
		["snow", "Snow patch", "Nature", 1, 1, (g, W, H, r) => { const k = r() * 60; blob(g, W / 2, H / 2, W * .44, .9, k, rad(g, W * .44, H * .42, 4, W * .46, [[0, "rgba(255,255,255,.95)"], [.8, "rgba(232,240,250,.9)"], [1, "rgba(200,215,235,.7)"]]), 30, .4); for (let i = 0; i < 30; i++) circ(g, W * (.15 + r() * .7), H * (.15 + r() * .7), 1 + r() * 1.5, "rgba(180,200,225,.5)"); }],
		["snowdrift", "Snowdrift", "Nature", 2, 2, (g, W, H, r) => { const k = r() * 60; blob(g, W / 2 + 6, H / 2 + 8, W * .44, .8, k, "rgba(120,140,170,.35)", 36, .45); blob(g, W / 2, H / 2, W * .44, .8, k, rad(g, W * .4, H * .38, 10, W * .5, [[0, "#ffffff"], [.7, "#e9f0f8"], [1, "#c8d6e8"]]), 36, .45); blob(g, W * .45, H * .44, W * .2, .7, k + 9, "rgba(255,255,255,.7)", 20, .4); }],
		["puddle", "Puddle", "Nature", 1, 1, (g, W, H, r) => { blob(g, W / 2, H / 2, W * .38, .75, r() * 40, rad(g, W / 2, H / 2, 3, W * .4, [[0, "rgba(40,60,80,.75)"], [1, "rgba(60,80,95,.55)"]]), 26, .45); g.strokeStyle = "rgba(255,255,255,.25)"; g.lineWidth = 2; g.beginPath(); g.ellipse(W * .42, H * .44, W * .12, H * .04, -.3, 0, TAU); g.stroke(); }],
		["mushrooms", "Mushrooms", "Nature", 1, 1, (g, W, H, r) => { for (let i = 0; i < 7; i++) { const x = W * (.25 + r() * .5), y = H * (.25 + r() * .5), s = 6 + r() * 9; circ(g, x + 2, y + 3, s, "rgba(0,0,0,.3)"); circ(g, x, y, s, rad(g, x - s * .3, y - s * .3, 1, s, [[0, "#e05a3a"], [1, "#8a2414"]])); for (let j = 0; j < 4; j++) circ(g, x + (r() - .5) * s, y + (r() - .5) * s, 1.5, "#f6ead6"); } }],
		["log", "Fallen log", "Nature", 2, 1, (g, W, H, r) => { shadowE(g, W / 2 + 5, H / 2 + 8, W * .44, H * .25, .45); rrect(g, W * .06, H * .3, W * .82, H * .4, 20, lin(g, 0, H * .3, 0, H * .7, [[0, "#6e5232"], [.5, "#5a4028"], [1, "#3c2a18"]])); g.strokeStyle = "rgba(30,20,10,.5)"; g.lineWidth = 1.5; for (let i = 0; i < 8; i++) { const y = H * (.34 + r() * .32); g.beginPath(); g.moveTo(W * (.1 + r() * .3), y); g.lineTo(W * (.4 + r() * .45), y + (r() - .5) * 4); g.stroke(); } ell(g, W * .86, H / 2, W * .05, H * .2, "#c79a62"); g.strokeStyle = "#8a6438"; g.beginPath(); g.ellipse(W * .86, H / 2, W * .025, H * .1, 0, 0, TAU); g.stroke(); for (let i = 0; i < 4; i++) circ(g, W * (.2 + r() * .6), H * (.36 + r() * .28), 3, "#4a6a2a"); }],
		["stump", "Tree stump", "Nature", 1, 1, (g, W, H, r) => { shadowE(g, W / 2 + 4, H / 2 + 7, W * .36, H * .34, .45); blob(g, W / 2, H / 2, W * .34, 1, r() * 20, "#4a3420", 18, .2); circ(g, W / 2, H / 2, W * .27, "#c9a06a"); g.strokeStyle = "rgba(110,72,36,.6)"; g.lineWidth = 1.3; for (let i = 1; i < 6; i++) { g.beginPath(); g.arc(W / 2 + (r() - .5) * 2, H / 2, i * W * .045, 0, TAU); g.stroke(); } g.strokeStyle = "rgba(60,36,16,.7)"; g.beginPath(); g.moveTo(W / 2, H / 2); g.lineTo(W / 2 + W * .22, H / 2 - 8); g.stroke(); }],
		["rocks", "Rocks", "Nature", 1, 1, (g, W, H, r) => { for (let i = 0; i < 5; i++) stone(g, W * (.25 + r() * .5), H * (.25 + r() * .5), 8 + r() * 14, i * 11 + r() * 9); }],
		["leaves", "Fallen leaves", "Nature", 1, 1, (g, W, H, r) => { for (let i = 0; i < 26; i++) leaf(g, W * (.1 + r() * .8), H * (.1 + r() * .8), 5 + r() * 4, r() * TAU, hsl(20 + r() * 30, 60, 30 + r() * 20, .9)); }],
		["grass_tall", "Tall grass", "Nature", 1, 1, (g, W, H, r) => { for (let i = 0; i < 60; i++) { const x = W * (.15 + r() * .7), y = H * (.15 + r() * .7), a = r() * TAU; g.strokeStyle = hsl(80 + r() * 30, 40, 22 + r() * 18); g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * 6, y + Math.sin(a) * 6, x + Math.cos(a + .4) * 14, y + Math.sin(a + .4) * 14); g.stroke(); } }],
	];
	const PROP = Object.fromEntries(PROPS.map(([id, name, cat, w, h, fn]) => [id, {id, name, cat, w, h, fn}]));
	const genCache = new Map();
	/** the canvas of a built-in prop: "gen:skull" or "gen:skull:2" (another variant) */
	function genProp (src) {
		if (genCache.has(src)) return genCache.get(src);
		const [, id, v = "0"] = src.split(":"); const d = PROP[id]; if (!d) return null;
		const c = canvas(d.w * P, d.h * P); const g = c.getContext("2d");
		let s = 0; const seed = id.length * 31 + Number(v) * 977; const r = () => rand(s++, seed, 3.3);
		try { d.fn(g, c.width, c.height, r); } catch (e) { console.error("prop", id, e); }
		genCache.set(src, c); return c;
	}
	const propList = () => PROPS.map(([id, name, cat, w, h]) => ({id, src: `gen:${id}`, name, cat, w, h}));
	const propThumbs = new Map();
	/** a small picture of a built-in prop for the editor's palette */
	function propThumb (src) { if (!propThumbs.has(src)) { const c = genProp(src); propThumbs.set(src, c ? c.toDataURL() : ""); } return propThumbs.get(src); }
	const propDims = src => { const d = PROP[String(src).split(":")[1]]; return d ? {w: d.w, h: d.h} : null; };

	/** what each terrain letter means (the rules engine uses the same letters) */
	const TERRAIN = [
		[".", "Floor", "plain ground"], [",", "Dirt", "plain ground"], ["=", "Wooden floor", "plain ground"],
		["#", "Wall", "blocks movement and sight"], ["D", "Door", "open door: walkable"],
		["~", "Shallow water", "difficult terrain"], ["W", "Deep water", "blocks movement"],
		["r", "Rubble", "difficult terrain"], ["x", "Brush", "difficult terrain"], ["s", "Stairs / debris", "difficult terrain"],
		["T", "Tree", "blocks movement, half cover"], ["p", "Pillar / boulder", "blocks movement and sight"], ["c", "Crate / coffin / low wall", "half cover"],
	];
	window.DTMap = {build, loadArt, loadProps, loadProp, rand, TERRAIN, genProp, propList, propThumb, propDims};
})();
