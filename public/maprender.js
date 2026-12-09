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

		/* 4. walls and cliffs: shadow on the floor, rock, a lit rim, darkness deep inside */
		const rough = crypt && !caveish ? .06 : .42;
		const wallM = mask(t => WALL.includes(t), {rough, edge: crypt && !caveish ? .03 : .07, freq: crypt && !caveish ? 1.1 : 2.2, seed: 9, round: crypt && !caveish ? 0 : .7});
		if (wallM) {
			castShadow(wallM, "rgba(0,0,0,.85)", T * .45, T * .06, T * .1);
			castShadow(wallM, "rgba(0,0,0,.6)", T * .12, T * .03, T * .05);
			// built walls: courses of blocks; caves and cliffs: raw rock
			paint(wallM, pattern(g, crypt && !caveish ? "bricks" : "rock", T, (art("wall") || [])[0]));
			paint(wallM, crypt ? "rgba(8,7,6,.5)" : "rgba(20,18,14,.25)");
			rim(wallM, crypt ? "rgba(150,140,124,.7)" : "rgba(200,190,170,.6)", Math.max(2, T * .16), .45);
			rim(wallM, crypt ? "rgba(210,200,180,.7)" : "rgba(220,210,190,.5)", Math.max(1, T * .05), crypt ? .8 : .6);
			// deep inside the rock: darkness, so only the faces near the floor show
			paint(mask((t, x, y) => { if (!WALL.includes(t)) return false; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!WALL.includes(tileAt(x + dx, y + dy))) return false; return true; }, {rough: .25, edge: .35, seed: 10}), crypt ? "#0a0908" : "#1b1a16", crypt ? .92 : .55);
		}

		/* 5. the things on the squares (art-pack stamps when there are some) */
		const objs = [];
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = tileAt(x, y); if ("xrscDpT".includes(t)) objs.push([t, x, y]); }
		const order = {s: 0, D: 1, r: 2, c: 3, x: 4, p: 5, T: 6};
		objs.sort((a, b) => order[a[0]] - order[b[0]] || a[2] - b[2]);
		for (const [t, x, y] of objs) {
			const cx = x * T + T / 2, cy = y * T + T / 2;
			if (t === "s") { if (!stamp("stairs", x, y)) stairs(g, x * T, y * T, T); }
			else if (t === "D") { if (!stamp("door", x, y)) door(g, x * T, y * T, T, WALL.includes(tileAt(x, y - 1)) && WALL.includes(tileAt(x, y + 1))); }
			else if (t === "r") { if (!stamp("rubble", x, y)) rubble(g, cx, cy, T, x, y, crypt); }
			else if (t === "c") { if (!stamp(crypt ? "coffin" : "crate", x, y) && !stamp("crate", x, y)) (crypt ? coffin : crate)(g, cx, cy, T, x, y); }
			else if (t === "x") { if (!stamp("bush", x, y, 1.1)) bush(g, cx, cy, T, x, y); }
			else if (t === "p") { if (!stamp(crypt ? "pillar" : "rock", x, y, 1.05)) { if (crypt && !caveish) pillar(g, cx, cy, T); else stone(g, cx, cy, T * .45, x * 13 + y * 7, crypt ? [112, 106, 98] : [134, 130, 120], .55); } }
			else if (t === "T") { if (!stamp("tree", x, y, 2.1)) tree(g, cx, cy, T, x, y); }
		}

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
