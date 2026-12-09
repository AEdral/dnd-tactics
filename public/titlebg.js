/* The title screen's living backdrop: one of five scenes, chosen at random at the first visit and kept until the DM changes it.
 *   peaks    — snowy mountains at night under an aurora, snow falling
 *   hells    — the Nine Hells: obsidian spires, a river of lava, embers rising, ash falling, red lightning
 *   forest   — a forest at night: layers of trunks, mist, fireflies
 *   desert   — dunes under a dusk sky, a huge moon, sand blowing in the wind
 *   underdark— a cavern: stalactites, glowing mushrooms, drifting spores
 * Painted on a canvas behind the menu; still (one frame) when the system asks for reduced motion. */
(function () {
	"use strict";
	// the random source: Math.random, or a fixed seed while a scene draws something that must look the same every time
	let rng = Math.random;
	const R = (a = 0, b = 1) => a + rng() * (b - a);
	const pick = a => a[Math.floor(rng() * a.length)];
	function seeded (seed, fn) { let t = seed >>> 0; const prev = rng; rng = () => { t += 0x6D2B79F5; let r = Math.imul(t ^ t >>> 15, 1 | t); r ^= r + Math.imul(r ^ r >>> 7, 61 | r); return ((r ^ r >>> 14) >>> 0) / 4294967296; }; try { return fn(); } finally { rng = prev; } }
	/** an offscreen canvas at the screen's resolution, drawn once */
	function layer (w, h, paint) { const d = Math.min(2, devicePixelRatio || 1); const c = document.createElement("canvas"); c.width = Math.ceil(w * d); c.height = Math.ceil(h * d); const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); paint(g); return c; }
	const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
	const rgba = (c, a) => `rgba(${hex(c).join(",")},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
	/** a jagged skyline: 2^n + 1 heights in 0..1 (midpoint displacement) */
	function crags (n, rough = .55, lo = .2, hi = .9) {
		const N = 2 ** n; const a = new Array(N + 1); a[0] = R(lo, hi); a[N] = R(lo, hi);
		for (let step = N, amp = .5; step > 1; step /= 2, amp *= rough) for (let i = 0; i < N; i += step) { const m = i + step / 2; a[m] = Math.max(0, Math.min(1, (a[i] + a[i + step]) / 2 + R(-amp, amp))); }
		return a;
	}
	const mix = (c1, c2, q) => "#" + hex(c1).map((v, i) => Math.round(v + (hex(c2)[i] - v) * q).toString(16).padStart(2, "0")).join("");
	const glow = new Map();
	function dot (color) {
		if (glow.has(color)) return glow.get(color);
		const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d");
		const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, color); r.addColorStop(.3, color + "aa"); r.addColorStop(1, color + "00");
		g.fillStyle = r; g.fillRect(0, 0, 64, 64); glow.set(color, c); return c;
	}
	// a ridge line for silhouettes (dunes, hills, cave walls), stable for a seed
	const ridge = (seed, n, amp) => Array.from({length: n + 1}, (_, i) => amp * (Math.sin(i * .9 + seed) * .5 + Math.sin(i * .37 + seed * 2.1) * .35 + Math.sin(i * 2.3 + seed * .7) * .15));

	const SCENES = {
		peaks: {
			name: "The frozen peaks",
			/* the mountains are always the same picture (a fixed seed), painted once into a layer: only the sky, the
			 * mist and the snow move */
			init (w, h) {
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(2000) : null;
				const st = {fx, acc: 0, mistAcc: 0, stars: seeded(77, () => Array.from({length: 240}, () => ({x: R(0, w), y: R(0, h * .6), s: R(.4, 1.6), ph: R(0, 6), sp: R(.5, 2)})))};
				st.ranges = seeded(4242, () => this.ranges(w, h));
				st.mountains = layer(w, h, g => this.paintMountains(g, w, h, st.ranges));
				if (fx) { for (let k = 0; k < 160; k++) this.snow(st, w, h, performance.now() - R(0, 14000)); for (let k = 0; k < 6; k++) this.mist(st, w, h, performance.now() - R(0, 20000)); }
				return st;
			},
			/** three ranges far to near: a fractal ridge (many small notches on a few big peaks), placed in fixed spots */
			ranges (w, h) {
				const ridge = (top, base, peaks, rough) => {
					const N = 512; const L = new Float32Array(N + 1);
					for (let i = 0; i <= N; i++) { const x = i / N; let v = 0; for (const [px, ph, pw] of peaks) v = Math.max(v, ph * Math.max(0, 1 - Math.abs(x - px) / pw) ** 1.15); L[i] = v; }
					// fractal detail: octaves of value noise, stronger near the summits
					for (let o = 0, f = 6, a = .09 * rough; o < 6; o++, f *= 2.1, a *= .52) { const n = Array.from({length: Math.ceil(f) + 2}, () => R(-1, 1)); for (let i = 0; i <= N; i++) { const u = i / N * f; const k = Math.floor(u), q = u - k; const sm = q * q * (3 - 2 * q); L[i] += (n[k] * (1 - sm) + n[k + 1] * sm) * a * (.35 + L[i]); } }
					return {top: top * h, base: base * h, L};
				};
				return [
					ridge(.14, .6, [[.08, .55, .2], [.27, .82, .22], [.5, .6, .2], [.7, 1, .24], [.93, .7, .2]], 1),
					ridge(.36, .78, [[.02, .8, .2], [.22, .6, .18], [.45, .45, .2], [.62, .7, .2], [.86, .9, .22]], 1.1),
					ridge(.58, .96, [[.1, 1, .26], [.35, .55, .22], [.6, .4, .2], [.9, .95, .28]], 1.2),
				];
			},
			yAt (rg, x, w) { const L = rg.L; const f = Math.max(0, Math.min(1, x / w)) * (L.length - 1); const i = Math.min(L.length - 2, Math.floor(f)); const q = f - i; return rg.top + (1 - Math.max(0, Math.min(1.1, L[i] * (1 - q) + L[i + 1] * q))) * (rg.base - rg.top); },
			/** each column lit by the moon (from the right) by its slope; snow above an uneven snowline; rock below; gullies */
			paintMountains (g, w, h, ranges) {
				const looks = [{snow: "#aebad6", rock: "#2c3a5c", body: "#18223a", haze: .45}, {snow: "#c2cde6", rock: "#1e2a46", body: "#10192c", haze: .22}, {snow: "#dde5f6", rock: "#141d32", body: "#0a1120", haze: 0}];
				ranges.forEach((rg, k) => {
					const L = looks[k]; const span = rg.base - rg.top;
					const ys = new Float32Array(w + 1); for (let x = 0; x <= w; x++) ys[x] = this.yAt(rg, x, w);
					const sl = seeded(99 + k, () => Array.from({length: 41}, () => R(-1, 1)));
					const snowH = x => { const u = x / w * 40; const i = Math.min(39, Math.floor(u)), q = u - i; return span * (.2 + .09 * (sl[i] * (1 - q) + sl[i + 1] * q)) + (rg.base - ys[x]) * .12; };
					const ridge = (cont = false) => { cont ? g.lineTo(0, ys[0]) : g.moveTo(0, ys[0]); for (let x = 2; x <= w; x += 2) g.lineTo(x, ys[x]); };
					g.save(); g.beginPath(); g.moveTo(0, h); ridge(true); g.lineTo(w, h); g.closePath(); g.clip();
					// rock, darker towards the foot
					const body = g.createLinearGradient(0, rg.top, 0, rg.base + h * .05); body.addColorStop(0, L.rock); body.addColorStop(1, L.body); g.fillStyle = body; g.fillRect(0, rg.top - 2, w, h);
					// snow above an uneven snowline, with a softer band where it thins out
					for (const [f, a] of [[1.45, .45], [1, 1]]) {
						g.beginPath(); ridge(); for (let x = w; x >= 0; x -= 4) g.lineTo(x, ys[x] + snowH(x) * f); g.closePath();
						g.globalAlpha = a; g.fillStyle = L.snow; g.fill();
					}
					g.globalAlpha = 1;
					// light: each strip by its slope (the moon is on the right), shadow or a touch of light
					const d = Math.max(10, Math.round(w * .012));
					for (let x = 0; x < w; x += 2) {
						const slope = (ys[Math.min(w, x + d)] - ys[Math.max(0, x - d)]) / (2 * d);
						const lit = .68 + slope * .55;
						if (lit < .98) { g.fillStyle = `rgba(8,14,32,${Math.min(.62, (1 - lit) * .9).toFixed(3)})`; g.fillRect(x, ys[x] - 2, 2, h); }
						else if (lit > 1.02) { g.fillStyle = `rgba(255,255,255,${Math.min(.12, (lit - 1) * .3).toFixed(3)})`; g.fillRect(x, ys[x] - 2, 2, snowH(x) * 1.4); }
					}
					// gullies: thin darker streaks running down from the ridge, and a few bright snow ribs
					seeded(500 + k, () => { for (let i = 0; i < w / 9; i++) { const x = Math.floor(R(0, w)); const y = ys[x]; const len = R(.1, .35) * span; const lean = R(-.15, .15) * len; g.strokeStyle = rng() < .6 ? "rgba(10,18,36,.22)" : "rgba(255,255,255,.12)"; g.lineWidth = R(.6, 1.6); g.beginPath(); g.moveTo(x, y + 2); g.quadraticCurveTo(x + lean * .3 + R(-3, 3), y + len * .5, x + lean, y + len); g.stroke(); } });
					if (L.haze) { const hz = g.createLinearGradient(0, rg.top, 0, rg.base); hz.addColorStop(0, `rgba(20,36,70,${L.haze * .6})`); hz.addColorStop(1, `rgba(20,36,70,${L.haze})`); g.fillStyle = hz; g.fillRect(0, rg.top - 2, w, h); }
					g.restore();
					// a thin moonlit rim along the ridge, mist at the foot
					g.strokeStyle = `rgba(235,242,255,${.25 + k * .1})`; g.lineWidth = .8; g.beginPath(); ridge(); g.stroke();
					const mg = g.createLinearGradient(0, rg.base - h * .1, 0, rg.base + h * .04); mg.addColorStop(0, "rgba(150,175,225,0)"); mg.addColorStop(.7, "rgba(150,175,225,.14)"); mg.addColorStop(1, "rgba(150,175,225,0)");
					g.fillStyle = mg; g.fillRect(0, rg.base - h * .1, w, h * .14);
				});
			},
			snow (s, w, h, t) {
				const z = R(); const v = 16 + z * 60;
				s.fx.add({x: R(-.15, 1.05) * w, y: -10, t, vx: R(-6, 6) + 18 + z * 10, vy: v, life: (h + 20) / v * 1000, size: .7 + z * 2.8, alpha: .35 + z * .5, color: "#ffffff", wob: R(.4, 1.4), wobA: 6 + z * 16, ph: R(0, 6), fadeIn: .02});
			},
			mist (s, w, h, t) {
				const rg = s.ranges[Math.floor(R(0, 3))];
				s.fx.add({x: R(-.2, 1) * w, y: rg.base + R(-.06, .02) * h, t, kind: "smoke", add: false, vx: R(6, 14), vy: R(-1, 1), life: R(16000, 26000), size: R(.1, .15) * w, size2: R(.16, .22) * w, alpha: .26, color: "#8ea6d6", fadeIn: .3});
			},
			draw (g, w, h, t, s) {
				const now = t * 1000;
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#02040c"); bg.addColorStop(.45, "#0a1630"); bg.addColorStop(.75, "#142444"); bg.addColorStop(1, "#0b1424"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				g.globalCompositeOperation = "lighter";
				for (const st of s.stars) { g.globalAlpha = .3 + .4 * Math.max(0, Math.sin(t * st.sp + st.ph)); g.drawImage(dot("#dfe9ff"), st.x - st.s * 2, st.y - st.s * 2, st.s * 4, st.s * 4); }
				// the aurora: soft glows stretched into curtains, drifting slowly
				for (let band = 0; band < 2; band++) {
					const col = band ? "#5ad8ff" : "#4dffb4";
					for (let i = 0; i <= 44; i++) {
						const x = i / 44 * w * 1.2 - w * .1;
						const y = h * (.1 + band * .07) + Math.sin(x * .003 + t * .12 + band * 2) * h * .06 + Math.sin(x * .009 - t * .2 + band) * h * .02;
						const a = Math.max(0, .1 + .08 * Math.sin(x * .011 + t * .5 + band * 1.7));
						const len = h * (.16 + .08 * Math.sin(x * .006 + t * .3 + band));
						g.globalAlpha = a; g.drawImage(dot(col), x - w * .035, y - len * .2, w * .07, len);
					}
				}
				// the moon
				const mx = w * .8, my = h * .13, mr = Math.min(w, h) * .045;
				g.globalAlpha = .35; g.drawImage(dot("#c8dcff"), mx - mr * 6, my - mr * 6, mr * 12, mr * 12);
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				const mgr = g.createRadialGradient(mx - mr * .3, my - mr * .3, mr * .1, mx, my, mr); mgr.addColorStop(0, "#ffffff"); mgr.addColorStop(1, "#cdd8ee"); g.fillStyle = mgr; g.beginPath(); g.arc(mx, my, mr, 0, 7); g.fill();
				g.fillStyle = "rgba(150,170,210,.25)"; g.beginPath(); g.arc(mx - mr * .3, my - mr * .15, mr * .22, 0, 7); g.arc(mx + mr * .25, my + mr * .3, mr * .16, 0, 7); g.fill();
				g.drawImage(s.mountains, 0, 0, w, h);
				if (s.fx) {
					s.acc += s.dt * w / 22; while (s.acc >= 1) { s.acc -= 1; this.snow(s, w, h, now); }
					s.mistAcc += s.dt * .28; while (s.mistAcc >= 1) { s.mistAcc -= 1; this.mist(s, w, h, now); }
					s.fx.draw(g, now);
				}
			},
		},
		hells: {
			name: "The Nine Hells",
			/* the far ridge, the fortress and the rocks are painted once (fixed seed); the sky, the lava and the particles move */
			init (w, h) {
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(2600) : null;
				const lavaY = h * .87;
				const st = {fx, acc: 0, smAcc: 0, flash: 0, bolt: null, lavaY};
				seeded(666, () => {
					st.far = crags(7, .6, .25, .75);
					const rock = (x, ht, wd, base) => ({x, ht, wd, base, seed: Math.floor(R(1, 1e6))});
					st.back = [rock(w * .06, h * .26, w * .12, lavaY), rock(w * .3, h * .17, w * .1, lavaY), rock(w * .68, h * .2, w * .11, lavaY), rock(w * .9, h * .3, w * .13, lavaY)];
					st.front = [rock(w * .03, h * .5, w * .2, lavaY + h * .04), rock(w * .2, h * .24, w * .13, lavaY + h * .05), rock(w * .82, h * .28, w * .14, lavaY + h * .05), rock(w * .98, h * .54, w * .22, lavaY + h * .04)];
				});
				st.farLayer = layer(w, h, g => this.paintFar(g, w, h, st));
				st.backLayer = layer(w, h, g => st.back.forEach(r => this.paintRock(g, r, .75)));
				st.frontLayer = layer(w, h, g => st.front.forEach(r => this.paintRock(g, r, 1)));
				if (fx) { for (let k = 0; k < 7; k++) this.cloud(st, w, h, performance.now() - R(0, 30000)); for (let k = 0; k < 160; k++) this.ember(st, w, h, lavaY, performance.now() - R(0, 5000)); }
				return st;
			},
			paintFar (g, w, h, s) {
				g.fillStyle = "#1c0403"; g.beginPath(); g.moveTo(0, h);
				s.far.forEach((v, i) => g.lineTo(i / (s.far.length - 1) * w, h * .52 + (1 - v) * h * .18)); g.lineTo(w, h); g.fill();
				const fx0 = w * .5, fy0 = h * .52 + (1 - s.far[Math.round((s.far.length - 1) / 2)]) * h * .18;
				s.fort = {x: fx0, y: fy0};
				g.fillStyle = "#170302";
				for (const [dx, tw, th] of [[-.06, .02, .12], [-.03, .025, .17], [0, .03, .22], [.035, .022, .15], [.065, .018, .1]]) { const x = fx0 + dx * w, ht = th * h; g.fillRect(x - tw * w / 2, fy0 - ht, tw * w, ht + 4); g.beginPath(); g.moveTo(x - tw * w * .7, fy0 - ht); g.lineTo(x, fy0 - ht - tw * w * 1.6); g.lineTo(x + tw * w * .7, fy0 - ht); g.closePath(); g.fill(); }
				g.globalCompositeOperation = "lighter"; g.globalAlpha = .55; g.drawImage(dot("#5a1206"), -w * .2, h * .3, w * 1.4, h * .5); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
			},
			/** a crag of black volcanic rock rising from the lava: a rough outline with a broken crown, basalt columns,
			 *  the lava's glow climbing from its foot, a hot rim and a few glowing cracks */
			paintRock (g, r, light) {
				seeded(r.seed, () => {
					const {x, base, wd, ht} = r; const N = 22;
					const crown = crags(5, .7, 0, 1).map(v => Math.pow(v, 1.6));
					const skew = R(-.12, .12) * wd;           // the crown leans to one side
					const pts = [];
					const side = (sgn, i) => { const q = i / N; const inset = wd * (.38 * Math.pow(q, .9)) + Math.sin(q * 9 + sgn) * wd * .02 + R(-1, 1) * wd * .018; return [x + sgn * (wd / 2 - inset) + skew * q, base - ht * .7 * q]; };
					for (let i = 0; i <= N; i++) pts.push(side(-1, i));
					for (let i = 0; i < crown.length; i++) { const q = i / (crown.length - 1); pts.push([x + skew - wd * .12 + wd * .24 * q, base - ht * (.68 + .32 * crown[i] * Math.sin(q * Math.PI) ** .5)]); }
					for (let i = N; i >= 0; i--) pts.push(side(1, i));
					const outline = () => { g.beginPath(); g.moveTo(x - wd / 2, base + 10); for (const [px, py] of pts) g.lineTo(px, py); g.lineTo(x + wd / 2, base + 10); g.closePath(); };
					// body
					const body = g.createLinearGradient(0, base - ht, 0, base); body.addColorStop(0, "#221a1a"); body.addColorStop(.5, "#140e0d"); body.addColorStop(1, "#0b0606");
					outline(); g.fillStyle = body; g.fill();
					g.save(); outline(); g.clip();
					// basalt columns: vertical facets, one side lighter
					let cx = x - wd / 2;
					while (cx < x + wd / 2) {
						const cw = R(.05, .12) * wd; const top = base - ht * R(.5, 1.05);
						const fg = g.createLinearGradient(cx, 0, cx + cw, 0); fg.addColorStop(0, `rgba(120,100,95,${R(.03, .07)})`); fg.addColorStop(.5, "rgba(0,0,0,0)"); fg.addColorStop(1, `rgba(0,0,0,${R(.1, .2)})`);
						g.fillStyle = fg; g.fillRect(cx, top, cw, base - top + 10);
						g.strokeStyle = "rgba(0,0,0,.2)"; g.lineWidth = 1; g.beginPath(); g.moveTo(cx + R(-1, 1), top); g.quadraticCurveTo(cx + R(-4, 4), (top + base) / 2, cx + R(-3, 3), base + 10); g.stroke();
						cx += cw;
					}
					// rough surface: light grains and dark pits
					for (let i = 0; i < wd * ht / 260; i++) { const gx = x + R(-.5, .5) * wd, gy = base - R(0, 1) * ht; g.fillStyle = rng() < .5 ? `rgba(160,130,120,${R(.04, .1)})` : `rgba(0,0,0,${R(.15, .3)})`; g.fillRect(gx, gy, R(1.5, 3.5), R(1.5, 3.5)); }
					// ledges: a few horizontal breaks catching a little light
					for (let i = 0; i < 6; i++) { const ly = base - ht * R(.1, .8); g.strokeStyle = `rgba(255,120,60,${R(.05, .12) * light})`; g.lineWidth = 1; g.beginPath(); g.moveTo(x - wd / 2, ly); g.quadraticCurveTo(x, ly + R(-6, 6), x + wd / 2, ly + R(-4, 4)); g.stroke(); }
					// the lava's light climbing from the foot
					g.globalCompositeOperation = "lighter";
					const lg = g.createLinearGradient(0, base, 0, base - ht * .55); lg.addColorStop(0, `rgba(255,110,30,${.55 * light})`); lg.addColorStop(.35, `rgba(200,60,15,${.22 * light})`); lg.addColorStop(1, "rgba(120,20,0,0)");
					g.fillStyle = lg; g.fillRect(x - wd, base - ht, wd * 2, ht + 12);
					// glowing seams near the foot: magma showing through a few cracks
					for (let i = 0; i < 2; i++) {
						let px = x + R(-.3, .3) * wd, py = base + 4, ang = -Math.PI / 2 + R(-.3, .3); const path = [[px, py]];
						const len = ht * R(.12, .28);
						for (let d = 0; d < len; d += 5) { ang += R(-.25, .25); ang = Math.max(-Math.PI * .85, Math.min(-Math.PI * .15, ang)); px += Math.cos(ang) * 5; py += Math.sin(ang) * 5; path.push([px, py]); }
						const fade = g.createLinearGradient(0, base, 0, base - len); fade.addColorStop(0, "rgba(255,160,60,.9)"); fade.addColorStop(1, "rgba(255,90,20,0)");
						for (const [lw, st] of [[6, "rgba(255,80,20,.12)"], [2.4, fade], [1, "rgba(255,220,150,.5)"]]) { g.strokeStyle = st; g.lineWidth = lw * light; g.lineJoin = "round"; g.lineCap = "round"; g.beginPath(); path.slice(0, st === "rgba(255,220,150,.5)" ? Math.ceil(path.length / 2) : path.length).forEach(([a, b], j) => j ? g.lineTo(a, b) : g.moveTo(a, b)); g.stroke(); }
					}
					g.restore();
					// a hot rim along the outline near the lava
					g.globalCompositeOperation = "lighter";
					const rg = g.createLinearGradient(0, base - ht * .6, 0, base); rg.addColorStop(0, "rgba(255,100,30,0)"); rg.addColorStop(1, `rgba(255,140,50,${.8 * light})`);
					g.beginPath(); pts.forEach(([a, b], j) => j ? g.lineTo(a, b) : g.moveTo(a, b)); g.strokeStyle = rg; g.lineWidth = 1.4; g.stroke();
					// its glow on the lava
					g.globalAlpha = .55 * light; g.drawImage(dot("#ff7a22"), x - wd * .8, base - ht * .06, wd * 1.6, ht * .14); g.globalAlpha = 1;
					g.globalCompositeOperation = "source-over";
				});
			},
			cloud (s, w, h, t) { s.fx.add({x: R(-.2, 1) * w, y: R(-.05, .4) * h, t, kind: "smoke", add: false, vx: R(5, 12), vy: R(-1.5, 1.5), life: R(25000, 40000), size: R(.13, .2) * w, size2: R(.2, .28) * w, alpha: .6, color: "#170403", fadeIn: .3, sky: true}); },
			ember (s, w, h, lavaY, t) { s.fx.add({x: R(0, w), y: lavaY + R(0, 12), t, vx: R(-15, 15), vy: -R(40, 130), grav: -R(0, 15), drag: .2, life: R(2500, 6500), size: R(1.2, 3.2), size2: .5, alpha: 1, color: pick(["#ffb347", "#ff8a3a", "#ffd27a", "#ff5a14"]), wob: R(1, 3), wobA: R(8, 22), ph: R(0, 6), fadeIn: .05}); },
			draw (g, w, h, t, s) {
				const now = t * 1000; const lavaY = s.lavaY;
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#070102"); bg.addColorStop(.45, "#240605"); bg.addColorStop(.8, "#6a160a"); bg.addColorStop(1, "#2a0603"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				s.flash = Math.max(0, s.flash - s.dt * 2.5);
				if (!s.flash && Math.random() < s.dt * .12) { s.flash = 1; const x = R(.1, .9) * w; s.bolt = [[x, 0]]; let y = 0, xx = x; while (y < h * .35) { y += R(10, 30); xx += R(-25, 25); s.bolt.push([xx, y]); } }
				if (s.flash && s.bolt) {
					g.globalCompositeOperation = "lighter"; g.globalAlpha = s.flash * .5; g.drawImage(dot("#ff3a14"), s.bolt[0][0] - w * .3, -h * .2, w * .6, h * .7);
					g.globalAlpha = s.flash; for (const [x, y] of s.bolt) g.drawImage(dot("#ffb08a"), x - 6, y - 6, 12, 12);
					g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				}
				if (s.fx) s.fx.draw(g, now, p => p.sky);
				g.drawImage(s.farLayer, 0, 0, w, h);
				if (s.fort) { g.globalCompositeOperation = "lighter"; for (let i = 0; i < 14; i++) { const x = s.fort.x + ((i * 37) % 13 - 6) / 6 * w * .06, y = s.fort.y - ((i * 53) % 17) / 17 * h * .17 - 8; g.globalAlpha = .45 + .35 * Math.sin(t * 2 + i * 1.7); g.drawImage(dot("#ff8a3a"), x - 5, y - 5, 10, 12); } g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; }
				g.drawImage(s.backLayer, 0, 0, w, h);
				// the lava: a glowing river with a living surface
				const lg = g.createLinearGradient(0, lavaY - 6, 0, h); lg.addColorStop(0, "#ff8a24"); lg.addColorStop(.2, "#e5420e"); lg.addColorStop(1, "#4a0a03"); g.fillStyle = lg;
				g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 8) g.lineTo(x, lavaY + Math.sin(x * .013 + t * .8) * 3 + Math.sin(x * .041 - t * 1.3) * 1.5); g.lineTo(w, h); g.fill();
				g.globalCompositeOperation = "lighter";
				for (let i = 0; i < 40; i++) { const x = ((i * 97.3 + t * (18 + i % 5 * 6)) % (w + 200)) - 100; const y = lavaY + 8 + (i * 37 % 23) / 23 * (h - lavaY - 12); g.globalAlpha = .25 + .15 * Math.sin(t * 1.7 + i); g.drawImage(dot(i % 3 ? "#ffb347" : "#ffe08a"), x - 40, y - 4, 80, 9); }
				g.globalAlpha = .35 + .05 * Math.sin(t * 3); g.drawImage(dot("#ff5a14"), -w * .1, lavaY - h * .22, w * 1.2, h * .36);
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				for (let i = 0; i < 9; i++) { const x = ((i * 173.1 + t * (10 + i % 3 * 5)) % (w + 300)) - 150; const y = lavaY + 10 + (i * 53 % 19) / 19 * (h - lavaY - 16); g.globalAlpha = .55; g.drawImage(dot("#2a0603"), x - 55, y - 7, 110, 14); }
				g.globalAlpha = 1;
				g.drawImage(s.frontLayer, 0, 0, w, h);
				if (s.fx) {
					s.acc += s.dt * w / 26;
					while (s.acc >= 1) {
						s.acc -= 1;
						if (Math.random() < .75) this.ember(s, w, h, lavaY, now);
						else s.fx.add({x: R(0, w), y: -10, t: now, kind: "smoke", add: false, vx: R(5, 20), vy: R(15, 40), life: R(8000, 14000), size: R(1.5, 3), alpha: .55, color: "#6a5a55", wob: R(.5, 1.5), wobA: R(5, 15), ph: R(0, 6), fadeIn: .05});
					}
					s.smAcc += s.dt * .2; while (s.smAcc >= 1) { s.smAcc -= 1; this.cloud(s, w, h, now); }
					if (Math.random() < s.dt * 2.5) {
						const x = R(0, w);
						for (let i = 0; i < 14; i++) s.fx.add({x, y: lavaY + R(2, 10), t: now, vx: R(-40, 40), vy: -R(60, 160), grav: 260, life: R(600, 1100), size: R(1.5, 3.5), size2: 1, alpha: 1, color: pick(["#ffd27a", "#ffb347", "#ff8a3a"])});
						s.fx.add({x, y: lavaY, t: now + 150, kind: "smoke", add: false, vx: R(5, 15), vy: -R(20, 35), life: R(2500, 4000), size: 10, size2: R(40, 70), alpha: .4, color: "#2a1210", fadeIn: .2});
					}
					s.fx.draw(g, now, p => !p.sky);
				}
			},
		},
		forest: {
			name: "The deep forest",
			init (w, h) {
				const layers = [0, 1, 2].map(k => Array.from({length: 7 + k * 5}, () => ({x: R(0, 1), wd: R(.012, .03) * (1 + (2 - k) * .6), lean: R(-.02, .02)})));
				return {layers, flies: Array.from({length: 46}, () => ({x: R(0, w), y: R(h * .35, h * .95), ph: R(0, 6), sp: R(.3, 1)}))};
			},
			draw (g, w, h, t, s) {
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#04090a"); bg.addColorStop(.5, "#0a1a16"); bg.addColorStop(1, "#050b08"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				const moon = g.createRadialGradient(w * .72, h * .2, 0, w * .72, h * .2, h * .5); moon.addColorStop(0, "rgba(170,220,200,.18)"); moon.addColorStop(1, "rgba(170,220,200,0)"); g.fillStyle = moon; g.fillRect(0, 0, w, h);
				const cols = ["#0f2420", "#0a1a17", "#050e0c"];
				s.layers.forEach((L, k) => {
					// mist between the layers
					const mist = g.createLinearGradient(0, h * .55, 0, h); mist.addColorStop(0, "rgba(120,170,150,0)"); mist.addColorStop(1, `rgba(120,170,150,${.05 + k * .02})`);
					g.fillStyle = mist; g.fillRect(0, 0, w, h);
					g.fillStyle = cols[k]; const drift = Math.sin(t * .05) * 10 * (k + 1);
					for (const tr of L) { const x = tr.x * w + drift; const ww = tr.wd * w; g.beginPath(); g.moveTo(x - ww / 2, h); g.lineTo(x - ww * .35 + tr.lean * h, -10); g.lineTo(x + ww * .35 + tr.lean * h, -10); g.lineTo(x + ww / 2, h); g.fill(); }
				});
				g.fillStyle = "#030806"; g.beginPath(); g.moveTo(0, h); for (let i = 0; i <= 30; i++) g.lineTo(i * w / 30, h * .9 + Math.sin(i * 2.7) * 10 + Math.sin(i * .6) * 14); g.lineTo(w, h); g.fill();
				const top = g.createLinearGradient(0, 0, 0, h * .3); top.addColorStop(0, "rgba(2,6,5,.95)"); top.addColorStop(1, "rgba(2,6,5,0)"); g.fillStyle = top; g.fillRect(0, 0, w, h * .3);
				g.globalCompositeOperation = "lighter";
				for (const f of s.flies) {
					const x = f.x + Math.sin(t * .4 * f.sp + f.ph) * 40; const y = f.y + Math.cos(t * .33 * f.sp + f.ph * 1.7) * 25;
					const a = Math.max(0, Math.sin(t * 1.6 * f.sp + f.ph)); g.globalAlpha = a * .9; g.drawImage(dot("#d8ff8a"), x - 9, y - 9, 18, 18);
				}
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
			},
		},
		desert: {
			name: "The endless dunes",
			init (w, h) { return {r: [ridge(1.3, 12, h * .05), ridge(4.1, 10, h * .07), ridge(7.7, 8, h * .09)], sand: Array.from({length: 160}, () => ({x: R(0, w), y: R(h * .45, h), v: R(60, 160), s: R(.6, 1.6)}))}; },
			draw (g, w, h, t, s) {
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#120a1c"); bg.addColorStop(.45, "#3d1d2a"); bg.addColorStop(.7, "#8a4a2a"); bg.addColorStop(1, "#2a160c"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				for (let i = 0; i < 60; i++) { const x = (i * 137.5 % 100) / 100 * w; const y = (i * 61.8 % 45) / 100 * h; g.globalAlpha = .3 + .3 * Math.sin(t + i); g.fillStyle = "#fff"; g.fillRect(x, y, 1.5, 1.5); }
				g.globalAlpha = 1;
				const mx = w * .8, my = h * .26, mr = Math.min(w, h) * .11;
				const halo = g.createRadialGradient(mx, my, mr * .8, mx, my, mr * 2.6); halo.addColorStop(0, "rgba(255,210,150,.25)"); halo.addColorStop(1, "rgba(255,210,150,0)"); g.fillStyle = halo; g.fillRect(0, 0, w, h);
				g.fillStyle = "#f3d3a0"; g.beginPath(); g.arc(mx, my, mr, 0, 7); g.fill();
				g.fillStyle = "rgba(180,120,80,.25)"; g.beginPath(); g.arc(mx + mr * .3, my - mr * .2, mr * .22, 0, 7); g.arc(mx - mr * .35, my + mr * .3, mr * .15, 0, 7); g.fill();
				const cols = ["#5a2c1c", "#3a1a10", "#1d0c07"]; const base = [.66, .78, .9];
				s.r.forEach((rg, k) => {
					g.fillStyle = cols[k]; g.beginPath(); g.moveTo(0, h); const shift = (t * (4 + k * 6)) % (w / (rg.length - 1));
					rg.forEach((v, i) => g.lineTo(i * w / (rg.length - 1) - shift, h * base[k] + v));
					g.lineTo(w + 50, h * base[k] + rg[0]); g.lineTo(w, h); g.fill();
				});
				g.fillStyle = "rgba(255,210,160,.35)";
				for (const p of s.sand) { p.x += p.v * s.dt; p.y += Math.sin(t * 2 + p.x * .01) * .3; if (p.x > w + 10) { p.x = -10; p.y = R(h * .45, h); } g.fillRect(p.x, p.y, p.s * 3, p.s * .6); }
			},
		},
		underdark: {
			name: "The Underdark",
			init (w, h) {
				const floor = x => h * .93 + Math.sin(x / w * 20 * 1.7) * 12;
				// clusters of glowing mushrooms, bigger towards the sides (the menu stays clear in the middle)
				const cols = ["#5ff2ff", "#b583ff", "#7dffb0", "#ff7ad9"];
				const shrooms = [];
				const k = Math.max(5, Math.round(w / 190));
				for (let c = 0; c < k; c++) {
					const cx = (c + R(.2, .8)) / k * w; const side = Math.min(1, Math.abs(cx / w - .5) * 2.4);
					const col = pick(cols); const n = Math.round(R(2, 5) + side * 2);
					for (let i = 0; i < n; i++) {
						const x = cx + R(-1, 1) * (30 + side * 40); const big = i === 0 ? 1 : R(.35, .8);
						const r = (14 + side * 26) * big * Math.min(1.2, w / 1300 + .4);
						shrooms.push({x, y: floor(x) + R(-2, 6), r, ch: r * R(.45, .75), sh: r * R(.9, 1.7), lean: R(-.35, .35) * r, c: Math.random() < .8 ? col : pick(cols), ph: R(0, 6),
							spots: Array.from({length: Math.round(R(2, 5))}, () => ({a: R(-.75, .75), q: R(.25, .75), s: R(.06, .12)}))});
					}
				}
				shrooms.sort((p, q) => p.y - q.y);
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(900) : null;
				return {floor, shrooms, fx, top: ridge(2.2, 18, h * .08), tips: Array.from({length: 22}, () => ({x: R(0, w), len: R(h * .08, h * .3), wd: R(10, 34)})),
					spores: Array.from({length: fx ? 40 : 90}, () => ({x: R(0, w), y: R(0, h), vy: R(-14, -4), ph: R(0, 6), c: Math.random() < .5 ? "#8ffcff" : "#c9a5ff"}))};
			},
			/** one mushroom: a leaning stem lit from the cap, gills underneath, a domed cap glowing from inside, pale spots */
			shroom (g, m, t) {
				const pulse = t == null ? .9 : .82 + .18 * Math.sin(t * 1.3 + m.ph);
				const tx = m.x + m.lean, ty = m.y - m.sh;     // top of the stem, under the cap
				// glow around the cap
				g.globalCompositeOperation = "lighter"; g.globalAlpha = .2 * pulse;
				g.drawImage(dot(m.c), tx - m.r * 3, ty - m.ch - m.r * 2.2, m.r * 6, m.r * 5);
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// stem
				const sw = m.r * .22;
				const sg = g.createLinearGradient(0, m.y, 0, ty); sg.addColorStop(0, "#120c1e"); sg.addColorStop(.6, rgba(m.c, .35)); sg.addColorStop(1, rgba(mix(m.c, "#ffffff", .5), .85));
				g.fillStyle = sg; g.beginPath();
				g.moveTo(m.x - sw * 1.3, m.y); g.quadraticCurveTo(m.x - sw + m.lean * .3, m.y - m.sh * .5, tx - sw * .8, ty);
				g.lineTo(tx + sw * .8, ty); g.quadraticCurveTo(m.x + sw + m.lean * .3, m.y - m.sh * .5, m.x + sw * 1.3, m.y); g.closePath(); g.fill();
				// gills: the dark underside with fine lit lines
				g.fillStyle = rgba(mix(m.c, "#000000", .55), .95); g.beginPath(); g.ellipse(tx, ty, m.r * .95, m.r * .2, 0, 0, Math.PI * 2); g.fill();
				g.strokeStyle = rgba(m.c, .45 * pulse); g.lineWidth = Math.max(.6, m.r * .02); g.beginPath();
				for (let i = -6; i <= 6; i++) { const q = i / 6.5; g.moveTo(tx + q * m.r * .25, ty + m.r * .05); g.lineTo(tx + q * m.r * .92, ty + Math.sqrt(1 - q * q) * m.r * .05); }
				g.stroke();
				// cap: a dome lit from inside, brighter at the top, a glowing rim
				const cg = g.createRadialGradient(tx - m.r * .25, ty - m.ch * .9, 0, tx, ty - m.ch * .4, m.r * 1.15);
				cg.addColorStop(0, rgba(mix(m.c, "#ffffff", .65), .95 * pulse + .05)); cg.addColorStop(.45, rgba(m.c, .9)); cg.addColorStop(1, rgba(mix(m.c, "#000000", .5), .95));
				g.fillStyle = cg; g.beginPath(); g.moveTo(tx - m.r, ty);
				g.bezierCurveTo(tx - m.r * 1.02, ty - m.ch * 1.35, tx + m.r * 1.02, ty - m.ch * 1.35, tx + m.r, ty);
				g.quadraticCurveTo(tx, ty + m.r * .14, tx - m.r, ty); g.fill();
				g.globalCompositeOperation = "lighter";
				g.strokeStyle = rgba(m.c, .5 * pulse); g.lineWidth = Math.max(1, m.r * .05); g.beginPath(); g.moveTo(tx - m.r, ty); g.quadraticCurveTo(tx, ty + m.r * .14, tx + m.r, ty); g.stroke();
				// spots on the cap
				g.fillStyle = rgba("#ffffff", .35 * pulse);
				for (const sp of m.spots) { const x = tx + sp.a * m.r * .8; const y = ty - m.ch * (sp.q + .2 * (1 - Math.abs(sp.a))); g.beginPath(); g.ellipse(x, y, m.r * sp.s, m.r * sp.s * .6, sp.a * .5, 0, Math.PI * 2); g.fill(); }
				g.globalCompositeOperation = "source-over";
			},
			draw (g, w, h, t, s) {
				const now = t * 1000;
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#030206"); bg.addColorStop(.6, "#0b0716"); bg.addColorStop(1, "#05030a"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				// the mushrooms light the cave around them
				g.globalCompositeOperation = "lighter";
				for (const m of s.shrooms) if (m.r > 20) { g.globalAlpha = .055 + .025 * Math.sin(t * 1.3 + m.ph); g.drawImage(dot(m.c), m.x - m.r * 9, m.y - m.sh - m.r * 7, m.r * 18, m.r * 12); }
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// the cave and the mushrooms are painted once; only their glow pulses
				if (!s.still) s.still = layer(w, h, gg => {
					const rock = gg.createLinearGradient(0, 0, 0, h * .35); rock.addColorStop(0, "#0a0614"); rock.addColorStop(1, "#1d1233");
					gg.fillStyle = rock; gg.strokeStyle = "rgba(150,110,255,.25)"; gg.lineWidth = 1.5;
					gg.beginPath(); gg.moveTo(0, 0); s.top.forEach((v, i) => gg.lineTo(i * w / (s.top.length - 1), h * .06 + v)); gg.lineTo(w, 0); gg.fill();
					for (const tp of s.tips) { gg.beginPath(); gg.moveTo(tp.x - tp.wd / 2, 0); gg.lineTo(tp.x, tp.len); gg.lineTo(tp.x + tp.wd / 2, 0); gg.fill(); gg.stroke(); }
					gg.fillStyle = "#0d0818";
					gg.beginPath(); gg.moveTo(0, h); for (let i = 0; i <= 40; i++) gg.lineTo(i * w / 40, s.floor(i * w / 40)); gg.lineTo(w, h); gg.fill();
					for (const m of s.shrooms) this.shroom(gg, m, null);
				});
				g.drawImage(s.still, 0, 0, w, h);
				g.globalCompositeOperation = "lighter";
				for (const m of s.shrooms) { g.globalAlpha = .12 * (1 + Math.sin(t * 1.3 + m.ph)) ; g.drawImage(dot(m.c), m.x + m.lean - m.r * 1.6, m.y - m.sh - m.ch - m.r * 1.1, m.r * 3.2, m.r * 2.4); }
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// spores: drifting in the dark, and puffed out by the caps (particles of the spells' engine)
				if (s.fx) {
					for (const m of s.shrooms) if (Math.random() < s.dt * m.r / 40) s.fx.add({x: m.x + m.lean + R(-.6, .6) * m.r, y: m.y - m.sh - m.ch * .6, t: now, vx: R(-6, 6), vy: -R(8, 22), grav: -R(1, 4), drag: .2, life: R(3500, 7000), size: R(1.5, 3.2), size2: .8, alpha: .9, color: mix(m.c, "#ffffff", .3), wob: R(.6, 1.6), wobA: R(6, 18), ph: R(0, 6), fadeIn: .2});
					s.fx.draw(g, now);
				}
				g.globalCompositeOperation = "lighter";
				for (const p of s.spores) { p.y += p.vy * s.dt; p.x += Math.sin(t * .7 + p.ph) * .3; if (p.y < -10) { p.y = h + 10; p.x = R(0, w); } g.globalAlpha = .4 + .35 * Math.sin(t * 2 + p.ph); g.drawImage(dot(p.c), p.x - 4, p.y - 4, 8, 8); }
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
			},
		},
	};

	function start (canvas, want) {
		const keys = Object.keys(SCENES); const key = SCENES[want] ? want : keys[Math.floor(Math.random() * keys.length)]; const sc = SCENES[key];
		const g = canvas.getContext("2d"); let w = 0, h = 0, st = null, last = performance.now(), raf = 0;
		const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
		let vig = null;
		const size = () => { const d = Math.min(2, devicePixelRatio || 1); w = canvas.clientWidth; h = canvas.clientHeight; canvas.width = w * d; canvas.height = h * d; g.setTransform(d, 0, 0, d, 0, 0); st = {...sc.init(w, h), dt: 0};
			vig = layer(w, h, gg => { const v = gg.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .2, w / 2, h / 2, Math.max(w, h) * .75); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.6)"); gg.fillStyle = v; gg.fillRect(0, 0, w, h); });
			if (still) requestAnimationFrame(frame); };
		const frame = now => {
			if (!canvas.isConnected || canvas.offsetParent === null && getComputedStyle(canvas).position !== "fixed") { raf = requestAnimationFrame(frame); return; }
			st.dt = Math.max(0, Math.min(.05, (now - last) / 1000)); last = now;
			sc.draw(g, w, h, now / 1000, st);
			// vignette so the menu stays readable
			g.drawImage(vig, 0, 0, w, h);
			if (!still) raf = requestAnimationFrame(frame);
		};
		size(); addEventListener("resize", size);
		raf = requestAnimationFrame(frame);
		return {key, name: sc.name, stop: () => { cancelAnimationFrame(raf); removeEventListener("resize", size); g.clearRect(0, 0, w, h); }};
	}

	/* the backdrop of this browser: a scene drawn at random the first time, then kept (on every page and every visit)
	 * until the DM changes it; "off" too. control(canvas) runs it on a canvas; next() goes to the following one. */
	const PREF = "dndt:scene";
	const getPref = () => { try { return JSON.parse(localStorage.getItem(PREF)); } catch (e) { return null; } };
	const setPref = v => { try { localStorage.setItem(PREF, JSON.stringify(v)); } catch (e) { /* private mode */ } };
	function control (canvas, force) {
		const order = [...Object.keys(SCENES), "off"];
		let choice = SCENES[force] ? force : getPref();
		if (!order.includes(choice)) { choice = pick(Object.keys(SCENES)); setPref(choice); }
		let run = null; const subs = [];
		const label = () => choice === "off" ? "Off" : run ? run.name : "";
		const apply = () => {
			if (run) { run.stop(); run = null; }
			canvas.style.visibility = choice === "off" ? "hidden" : "";
			document.body.classList.toggle("bg-off", choice === "off");
			if (choice !== "off") run = start(canvas, choice);
			for (const f of subs) f(label());
		};
		apply();
		return {
			get name () { return label(); }, get key () { return run ? run.key : null; },
			next () { choice = order[(order.indexOf(choice) + 1) % order.length]; setPref(choice); apply(); return label(); },
			onChange (f) { subs.push(f); f(label()); },
		};
	}
	/** the button that changes the backdrop */
	function button (ctl, cls = "") {
		const b = document.createElement("button");
		b.type = "button"; b.className = `bgswitch ${cls}`.trim(); b.title = "Change the background (remembered in this browser)";
		const txt = document.createElement("span"); b.append("Background: ", txt);
		ctl.onChange(n => { txt.textContent = n; });
		b.onclick = () => ctl.next();
		return b;
	}
	/** the DM's pages after the login: the same backdrop behind the page, dimmed, with its button at the bottom */
	function mount () {
		if (document.querySelector(".pagebg")) return null;
		const c = document.createElement("canvas"); c.className = "pagebg"; c.setAttribute("aria-hidden", "true");
		document.body.prepend(c); document.body.classList.add("hasbg");
		const ctl = control(c);
		const b = button(ctl, "bgswitch--page");
		document.body.append(b);
		// above a bar fixed at the bottom of the page (the campaign board's managers)
		const lift = () => { const bar = document.querySelector(".board__managers"); b.style.bottom = bar && bar.offsetParent ? `${Math.round(innerHeight - bar.getBoundingClientRect().top) + 8}px` : ""; };
		addEventListener("resize", lift); new MutationObserver(lift).observe(document.body, {childList: true, subtree: true}); lift();
		return ctl;
	}
	window.DTTitle = {start, control, button, mount, SCENES: Object.keys(SCENES)};
})();
