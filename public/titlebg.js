/* The title screen's living backdrop: one of six scenes, chosen at random at the first visit and kept until the DM changes it.
 *   peaks    — snowy mountains at night under an aurora, snow falling
 *   astral   — the Astral Sea: nebulae, floating islands of stone, a silver river of light
 *   hells    — the Nine Hells: obsidian spires, a river of lava, embers rising, ash falling, red lightning
 *   forest   — a forest at night: layers of trunks, mist, fireflies
 *   desert   — dunes under a dusk sky, a huge moon, sand blowing in the wind
 *   underdark— a cavern: stalactites, glowing mushrooms, drifting spores
 * Painted on a canvas behind the menu; still (one frame) when the system asks for reduced motion. */
(function () {
	"use strict";
	const R = (a = 0, b = 1) => a + Math.random() * (b - a);
	const pick = a => a[Math.floor(Math.random() * a.length)];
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
			init (w, h) {
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(2200) : null;
				// natural ridgelines (midpoint displacement), sharpened towards the summits
				const ridge = (n, top, base, sharp) => { const L = crags(n, .62, 0, 1).map(v => Math.pow(Math.min(1, Math.max(0, (v - .1) / .85)), sharp)); return {base: base * h, top: top * h, L}; };
				const st = {fx, acc: 0, mistAcc: 0, ranges: [ridge(6, .16, .62, .9), ridge(6, .38, .8, 1), ridge(5, .6, .96, 1.1)],
					stars: Array.from({length: 240}, () => ({x: R(0, w), y: R(0, h * .62), s: R(.4, 1.6), ph: R(0, 6), sp: R(.5, 2)}))};
				if (fx) { for (let k = 0; k < 160; k++) this.snow(st, w, h, performance.now() - R(0, 14000)); for (let k = 0; k < 40; k++) this.mist(st, w, h, performance.now() - R(0, 20000)); }
				return st;
			},
			yAt (rg, x, w) { const L = rg.L; const f = x / w * (L.length - 1); const i = Math.max(0, Math.min(L.length - 2, Math.floor(f))); const q = f - i; return rg.top + (1 - (L[i] * (1 - q) + L[i + 1] * q)) * (rg.base - rg.top); },
			snow (s, w, h, t) {
				const z = R(); const v = 16 + z * 60;
				s.fx.add({x: R(-.15, 1.05) * w, y: -10, t, vx: R(-6, 6) + 18 + z * 10, vy: v, life: (h + 20) / v * 1000, size: .7 + z * 2.8, alpha: .35 + z * .5, color: "#ffffff", wob: R(.4, 1.4), wobA: 6 + z * 16, ph: R(0, 6), fadeIn: .02});
			},
			/** banks of mist drifting along the valleys between the ranges */
			mist (s, w, h, t) {
				const rg = s.ranges[Math.floor(R(0, 3))];
				s.fx.add({x: R(-.2, 1) * w, y: rg.base + R(-.06, .02) * h, t, kind: "smoke", add: false, vx: R(8, 20), vy: R(-2, 2), life: R(14000, 24000), size: R(.12, .2) * w, size2: R(.2, .3) * w, alpha: .22, color: "#8ea6d6", fadeIn: .3});
			},
			draw (g, w, h, t, s) {
				const now = t * 1000;
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#02040c"); bg.addColorStop(.45, "#0a1630"); bg.addColorStop(.75, "#142444"); bg.addColorStop(1, "#0b1424"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				for (const st of s.stars) { g.globalAlpha = .3 + .4 * Math.max(0, Math.sin(t * st.sp + st.ph)); g.drawImage(dot("#dfe9ff"), st.x - st.s * 2, st.y - st.s * 2, st.s * 4, st.s * 4); }
				g.globalAlpha = 1;
				// the aurora: soft glows stretched into curtains, drifting along two waves (no hard edges)
				g.globalCompositeOperation = "lighter";
				for (let band = 0; band < 2; band++) {
					const col = band ? "#5ad8ff" : "#4dffb4";
					for (let i = 0; i <= 90; i++) {
						const x = i / 90 * w * 1.2 - w * .1;
						const y = h * (.1 + band * .07) + Math.sin(x * .003 + t * .18 + band * 2) * h * .06 + Math.sin(x * .009 - t * .3 + band) * h * .02;
						const a = Math.max(0, .1 + .09 * Math.sin(x * .011 + t * .7 + band * 1.7));
						const len = h * (.16 + .08 * Math.sin(x * .006 + t * .4 + band));
						g.globalAlpha = a; g.drawImage(dot(col), x - w * .03, y - len * .2, w * .06, len);
					}
				}
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// the moon
				const mx = w * .8, my = h * .16, mr = Math.min(w, h) * .05;
				g.globalCompositeOperation = "lighter"; g.globalAlpha = .35; g.drawImage(dot("#c8dcff"), mx - mr * 6, my - mr * 6, mr * 12, mr * 12); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				const mg = g.createRadialGradient(mx - mr * .3, my - mr * .3, mr * .1, mx, my, mr); mg.addColorStop(0, "#ffffff"); mg.addColorStop(1, "#cdd8ee"); g.fillStyle = mg; g.beginPath(); g.arc(mx, my, mr, 0, 7); g.fill();
				g.fillStyle = "rgba(150,170,210,.25)"; g.beginPath(); g.arc(mx - mr * .3, my - mr * .15, mr * .22, 0, 7); g.arc(mx + mr * .25, my + mr * .3, mr * .16, 0, 7); g.fill();
				// three ranges, far to near; each column lit by the moon on the slopes that face it, snow at the top
				const looks = [{snow: [170, 184, 214], rock: [31, 44, 74], body: "#18233c"}, {snow: [188, 200, 228], rock: [23, 34, 59], body: "#111a2e"}, {snow: [210, 220, 242], rock: [14, 22, 40], body: "#0a1120"}];
				const STEP = 3;
				s.ranges.forEach((rg, k) => {
					const L = looks[k];
					// a smooth outline, then the lit columns inside it (no stair steps on the ridge)
					g.save(); g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w + 4; x += 4) g.lineTo(x, this.yAt(rg, x, w)); g.lineTo(w, h); g.closePath(); g.clip();
					for (let x = 0; x <= w; x += STEP) {
						const y = this.yAt(rg, x, w);
						// the slope over a few squares around (smooth): going down to the right faces the moon
						const d = Math.max(18, w * .025); const slope = (this.yAt(rg, x + d, w) - this.yAt(rg, x - d, w)) / (2 * d);
						const lit = Math.max(.45, Math.min(1, .72 + slope * .6));
						const snowH = (rg.base - rg.top) * (.2 + .06 * Math.sin(x * .009 + k * 2));
						const gr = g.createLinearGradient(0, y - 2, 0, y + snowH * 2.2);
						const sc = L.snow.map(v => Math.round(v * lit)); const rc = L.rock.map(v => Math.round(v * (.8 + lit * .3)));
						gr.addColorStop(0, `rgb(${sc})`); gr.addColorStop(.45, `rgb(${sc.map((v, i) => Math.round(v * .7 + rc[i] * .3))})`); gr.addColorStop(1, `rgb(${rc})`);
						g.fillStyle = gr; g.fillRect(x, y - 3, STEP + 1, snowH * 2.2 + 4);
						g.fillStyle = L.body; g.fillRect(x, y + snowH * 2.2, STEP + 1, h - y);
					}
					g.restore();
				});
				if (s.fx) {
					s.acc += s.dt * w / 20; while (s.acc >= 1) { s.acc -= 1; this.snow(s, w, h, now); }
					s.mistAcc += s.dt * 1.6; while (s.mistAcc >= 1) { s.mistAcc -= 1; this.mist(s, w, h, now); }
					s.fx.draw(g, now);
				}
			},
		},
		astral: {
			name: "The Astral Sea",
			init (w, h) {
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(2400) : null;
				const isle = (x, y, r) => ({x, y, r, ph: R(0, 6), top: crags(4, .5, .4, .6), bot: crags(5, .6, .3, 1)});
				const st = {fx, acc: 0, nebAcc: 0,
					stars: Array.from({length: 280}, () => ({x: R(0, w), y: R(0, h), s: R(.4, 1.8), ph: R(0, 6), sp: R(.4, 1.8), c: pick(["#ffffff", "#d8ccff", "#bfe6ff"])})),
					isles: [isle(w * .1, h * .72, Math.min(w, h) * .09), isle(w * .9, h * .62, Math.min(w, h) * .12), isle(w * .2, h * .22, Math.min(w, h) * .05), isle(w * .76, h * .13, Math.min(w, h) * .04), isle(w * .64, h * .88, Math.min(w, h) * .06)],
					pool: {x: w * .84, y: h * .32, r: Math.min(w, h) * .1}, streaks: []};
				if (fx) { for (let k = 0; k < 60; k++) this.nebula(st, w, h, performance.now() - R(0, 30000)); for (let k = 0; k < 300; k++) this.mote(st, w, h, performance.now() - R(0, 11000)); }
				return st;
			},
			/** colored clouds of the silver void, slow and large */
			nebula (s, w, h, t) {
				s.fx.add({x: R(-.1, 1.1) * w, y: R(-.1, 1.1) * h, t, vx: R(-6, 6), vy: R(-4, 4), life: R(24000, 40000), size: R(.12, .25) * w, size2: R(.25, .4) * w, alpha: R(.07, .15), color: pick(["#6b3fd1", "#3a6bd6", "#b04fc8", "#2a9bb8", "#8a5cff", "#d65c9a"]), fadeIn: .35, nebula: true});
			},
			/** the silver river: motes streaming along a curve across the sky */
			mote (s, w, h, t) {
				const q = R(-.15, .25); const x = q * w; const y = h * (.85 - .6 * q) + R(-1, 1) * h * .06;
				s.fx.add({x, y, t, vx: w * R(.06, .1), vy: -h * R(.04, .06), life: R(7000, 12000), size: R(1.2, 3.4), size2: .8, alpha: .85, color: pick(["#ffffff", "#e2d6ff", "#c9e8ff", "#ffffff"]), wob: R(.3, .9), wobA: R(4, 16), ph: R(0, 6), fadeIn: .15});
			},
			draw (g, w, h, t, s) {
				const now = t * 1000;
				const bg = g.createRadialGradient(w * .5, h * .45, 0, w * .5, h * .45, Math.max(w, h) * .8); bg.addColorStop(0, "#1c1440"); bg.addColorStop(.6, "#0e0a24"); bg.addColorStop(1, "#05040e"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				if (s.fx) { s.fx.draw(g, now, p => p.nebula); }
				g.globalCompositeOperation = "lighter";
				for (const st of s.stars) { g.globalAlpha = .25 + .55 * Math.max(0, Math.sin(t * st.sp + st.ph)); g.drawImage(dot(st.c), st.x - st.s * 2, st.y - st.s * 2, st.s * 4, st.s * 4); }
				// the color pool: a whirl of light, a portal to another plane
				const pl = s.pool;
				g.globalAlpha = .3 + .1 * Math.sin(t * 1.3); g.drawImage(dot("#9d7bff"), pl.x - pl.r * 2.4, pl.y - pl.r * 2, pl.r * 4.8, pl.r * 4);
				for (let i = 0; i < 90; i++) {
					const a = i / 90 * Math.PI * 2 * 3 + t * (.5 + (i % 4) * .12); const rr = pl.r * (.15 + (i / 90) * .95);
					const c = ["#ffffff", "#c9a5ff", "#7fd6ff", "#ff9ad5"][i % 4]; const z = 6 + (i % 5) * 3;
					g.globalAlpha = .35 * (1 - i / 120); g.drawImage(dot(c), pl.x + Math.cos(a) * rr - z / 2, pl.y + Math.sin(a) * rr * .5 - z / 2, z, z);
				}
				g.globalAlpha = 1;
				// shooting light
				if (Math.random() < s.dt * .35) s.streaks.push({x: R(0, w), y: R(0, h * .5), a: R(.3, .7), l: R(80, 200), t0: t});
				s.streaks = s.streaks.filter(k => t - k.t0 < 1);
				for (const k of s.streaks) { const q = t - k.t0; const x = k.x + q * 400, y = k.y + q * 400 * k.a; for (let j = 0; j < 12; j++) { const f = j / 12; g.globalAlpha = (1 - q) * (1 - f) * .8; const z = 5 * (1 - f) + 1; g.drawImage(dot("#efeaff"), x - f * k.l - z / 2, y - f * k.l * k.a - z / 2, z, z); } }
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// floating islands of grey stone, bobbing slowly: soft rounded shapes, lit silver on top, a glow beneath
				for (const is of s.isles) {
					const y = is.y + Math.sin(t * .35 + is.ph) * is.r * .15; const r = is.r;
					g.globalCompositeOperation = "lighter"; g.globalAlpha = .18; g.drawImage(dot("#b9a8ff"), is.x - r * 2.2, y - r * 1.2, r * 4.4, r * 3.2); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
					const pts = [];
					const nT = is.top.length - 1, nB = is.bot.length - 1;
					for (let i = 0; i <= nT; i++) pts.push([is.x - r + i / nT * 2 * r, y - r * .1 - (is.top[i] - .5) * r * .2]);
					for (let i = nB; i >= 0; i--) { const q = i / nB; const e = Math.pow(Math.sin(q * Math.PI), .8); pts.push([is.x - r * .9 + q * 1.8 * r, y + r * .05 + is.bot[i] * r * 1.3 * e]); }
					g.beginPath(); g.moveTo((pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2);
					for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; g.quadraticCurveTo(x1, y1, (x1 + x2) / 2, (y1 + y2) / 2); }
					g.closePath();
					const gr = g.createLinearGradient(0, y - r * .2, 0, y + r * 1.3); gr.addColorStop(0, "#a49fc0"); gr.addColorStop(.12, "#5a5574"); gr.addColorStop(.6, "#25223a"); gr.addColorStop(1, "#100e1c"); g.fillStyle = gr; g.fill();
					g.globalCompositeOperation = "lighter"; g.globalAlpha = .5; g.drawImage(dot("#e8e2ff"), is.x - r, y - r * .3, r * 2, r * .4); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				}
				if (s.fx) {
					s.acc += s.dt * 90; while (s.acc >= 1) { s.acc -= 1; this.mote(s, w, h, now); }
					s.nebAcc += s.dt * 2; while (s.nebAcc >= 1) { s.nebAcc -= 1; this.nebula(s, w, h, now); }
					// motes rising from the islands
					for (const is of s.isles) if (Math.random() < s.dt * is.r / 20) s.fx.add({x: is.x + R(-.8, .8) * is.r, y: is.y + is.r * R(.2, .9), t: now, vx: R(-4, 4), vy: R(8, 20), life: R(3000, 6000), size: R(1, 2.4), size2: .5, alpha: .7, color: "#d8ccff", wob: R(.5, 1.5), wobA: R(4, 10), ph: R(0, 6)});
					s.fx.draw(g, now, p => !p.nebula);
				}
			},
		},
		hells: {
			name: "The Nine Hells",
			init (w, h) {
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(2600) : null;
				const spire = (x, ht, wd) => ({x, ht, wd, lean: R(-.05, .05) * w, L: crags(4, .6, .3, .9), Rr: crags(4, .6, .3, .9)});
				const back = Array.from({length: 7}, (_, i) => spire((i + R(.1, .9)) / 7 * w, R(.2, .42) * h, R(.07, .12) * w));
				const front = [spire(w * R(.02, .1), R(.42, .6) * h, R(.12, .16) * w), spire(w * R(.18, .24), R(.28, .4) * h, R(.08, .12) * w), spire(w * R(.76, .82), R(.3, .42) * h, R(.08, .12) * w), spire(w * R(.9, .98), R(.45, .62) * h, R(.12, .16) * w)];
				const st = {fx, acc: 0, smAcc: 0, flash: 0, bolt: null, far: crags(7, .6, .25, .75), back, front};
				if (fx) { for (let k = 0; k < 40; k++) this.cloud(st, w, h, performance.now() - R(0, 30000)); for (let k = 0; k < 160; k++) this.ember(st, w, h, h * .87, performance.now() - R(0, 5000)); }
				return st;
			},
			cloud (s, w, h, t) { s.fx.add({x: R(-.2, 1) * w, y: R(-.05, .4) * h, t, kind: "smoke", add: false, vx: R(6, 16), vy: R(-2, 2), life: R(25000, 40000), size: R(.15, .25) * w, size2: R(.25, .35) * w, alpha: .5, color: "#170403", fadeIn: .3, sky: true}); },
			ember (s, w, h, lavaY, t) { s.fx.add({x: R(0, w), y: lavaY + R(0, 12), t, vx: R(-15, 15), vy: -R(40, 130), grav: -R(0, 15), drag: .2, life: R(2500, 6500), size: R(1.2, 3.2), size2: .5, alpha: 1, color: pick(["#ffb347", "#ff8a3a", "#ffd27a", "#ff5a14"]), wob: R(1, 3), wobA: R(8, 22), ph: R(0, 6), fadeIn: .05}); },
			/** an obsidian spire: two ragged, curved edges meeting at the tip, lit red along them by the lava */
			spike (g, sp, baseY, col, rim, t) {
				const tx = sp.x + sp.lean, ty = baseY - sp.ht; const N = sp.L.length - 1;
				const edge = (arr, side) => arr.map((v, i) => { const q = i / N; const half = sp.wd / 2 * Math.pow(1 - q, 1.2) * (.75 + .5 * v); return [sp.x + (tx - sp.x) * q + side * half, baseY - sp.ht * q]; });
				const Lp = edge(sp.L, -1), Rp = edge(sp.Rr, 1).reverse();
				const pts = [[sp.x - sp.wd / 2, baseY + 8], ...Lp, [tx, ty], ...Rp, [sp.x + sp.wd / 2, baseY + 8]];
				g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
				for (let i = 1; i < pts.length - 1; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[i + 1]; g.quadraticCurveTo(x1, y1, (x1 + x2) / 2, (y1 + y2) / 2); }
				g.lineTo(...pts[pts.length - 1]); g.closePath();
				const gr = g.createLinearGradient(0, ty, 0, baseY); gr.addColorStop(0, col); gr.addColorStop(.75, col); gr.addColorStop(1, "#4a0d05"); g.fillStyle = gr; g.fill();
				// the lava light on the edges, strongest at the foot
				const rg = g.createLinearGradient(0, ty, 0, baseY); rg.addColorStop(0, "rgba(255,90,30,0)"); rg.addColorStop(1, rim); g.strokeStyle = rg; g.lineWidth = 2; g.stroke();
			},
			draw (g, w, h, t, s) {
				const now = t * 1000; const lavaY = h * .87;
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#070102"); bg.addColorStop(.45, "#240605"); bg.addColorStop(.8, "#6a160a"); bg.addColorStop(1, "#2a0603"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				// red lightning inside the clouds, now and then
				s.flash = Math.max(0, s.flash - s.dt * 2.5);
				if (!s.flash && Math.random() < s.dt * .12) { s.flash = 1; const x = R(.1, .9) * w; s.bolt = [[x, 0]]; let y = 0, xx = x; while (y < h * .35) { y += R(10, 30); xx += R(-25, 25); s.bolt.push([xx, y]); } }
				if (s.flash && s.bolt) {
					g.globalCompositeOperation = "lighter"; g.globalAlpha = s.flash * .5; g.drawImage(dot("#ff3a14"), s.bolt[0][0] - w * .3, -h * .2, w * .6, h * .7);
					g.globalAlpha = s.flash; for (const [x, y] of s.bolt) g.drawImage(dot("#ffb08a"), x - 6, y - 6, 12, 12);
					g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				}
				if (s.fx) s.fx.draw(g, now, p => p.sky);
				// a far ridge in the haze, a fortress on it with burning windows
				g.fillStyle = "#1c0403"; g.beginPath(); g.moveTo(0, h);
				s.far.forEach((v, i) => g.lineTo(i / (s.far.length - 1) * w, h * .52 + (1 - v) * h * .18)); g.lineTo(w, h); g.fill();
				const fx0 = w * .5, fy0 = h * .52 + (1 - s.far[Math.round((s.far.length - 1) / 2)]) * h * .18;
				g.fillStyle = "#170302";
				for (const [dx, tw, th] of [[-.06, .02, .12], [-.03, .025, .17], [0, .03, .22], [.035, .022, .15], [.065, .018, .1]]) { const x = fx0 + dx * w, ht = th * h; g.fillRect(x - tw * w / 2, fy0 - ht, tw * w, ht + 4); g.beginPath(); g.moveTo(x - tw * w * .7, fy0 - ht); g.lineTo(x, fy0 - ht - tw * w * 1.6); g.lineTo(x + tw * w * .7, fy0 - ht); g.closePath(); g.fill(); }
				g.globalCompositeOperation = "lighter";
				for (let i = 0; i < 14; i++) { const x = fx0 + ((i * 37) % 13 - 6) / 6 * w * .06, y = fy0 - ((i * 53) % 17) / 17 * h * .17 - 8; g.globalAlpha = .45 + .35 * Math.sin(t * 2 + i * 1.7); g.drawImage(dot("#ff8a3a"), x - 5, y - 5, 10, 12); }
				// haze over the far ridge: hides its hard edges
				g.globalAlpha = .55; g.drawImage(dot("#5a1206"), -w * .2, h * .3, w * 1.4, h * .5);
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// obsidian spires
				const rim = `rgba(255,110,40,${.55 + .15 * Math.sin(t * 2.3)})`;
				for (const sp of s.back) this.spike(g, sp, lavaY, "#140404", rim, t);
				// the lava: a glowing river with a living surface
				const lg = g.createLinearGradient(0, lavaY - 6, 0, h); lg.addColorStop(0, "#ff8a24"); lg.addColorStop(.2, "#e5420e"); lg.addColorStop(1, "#4a0a03"); g.fillStyle = lg;
				g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 8) g.lineTo(x, lavaY + Math.sin(x * .013 + t * .8) * 3 + Math.sin(x * .041 - t * 1.3) * 1.5); g.lineTo(w, h); g.fill();
				g.globalCompositeOperation = "lighter";
				for (let i = 0; i < 40; i++) { const x = ((i * 97.3 + t * (18 + i % 5 * 6)) % (w + 200)) - 100; const y = lavaY + 8 + (i * 37 % 23) / 23 * (h - lavaY - 12); g.globalAlpha = .25 + .15 * Math.sin(t * 1.7 + i); g.drawImage(dot(i % 3 ? "#ffb347" : "#ffe08a"), x - 40, y - 4, 80, 9); }
				g.globalAlpha = .35 + .05 * Math.sin(t * 3); g.drawImage(dot("#ff5a14"), -w * .1, lavaY - h * .22, w * 1.2, h * .36);
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// dark crust drifting on the lava (soft blobs)
				for (let i = 0; i < 9; i++) { const x = ((i * 173.1 + t * (10 + i % 3 * 5)) % (w + 300)) - 150; const y = lavaY + 10 + (i * 53 % 19) / 19 * (h - lavaY - 16); g.globalAlpha = .55; g.drawImage(dot("#2a0603"), x - 55, y - 7, 110, 14); }
				g.globalAlpha = 1;
				for (const sp of s.front) this.spike(g, sp, lavaY + h * .03, "#090202", rim, t);
				if (s.fx) {
					s.acc += s.dt * w / 26;
					while (s.acc >= 1) {
						s.acc -= 1;
						if (Math.random() < .75) this.ember(s, w, h, lavaY, now);
						else s.fx.add({x: R(0, w), y: -10, t: now, kind: "smoke", add: false, vx: R(5, 20), vy: R(15, 40), life: R(8000, 14000), size: R(1.5, 3), alpha: .55, color: "#6a5a55", wob: R(.5, 1.5), wobA: R(5, 15), ph: R(0, 6), fadeIn: .05});
					}
					s.smAcc += s.dt * .5; while (s.smAcc >= 1) { s.smAcc -= 1; this.cloud(s, w, h, now); }
					// lava fountains: a burst of drops and a puff of smoke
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
				const pulse = .82 + .18 * Math.sin(t * 1.3 + m.ph);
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
				// ceiling and stalactites
				const rock = g.createLinearGradient(0, 0, 0, h * .35); rock.addColorStop(0, "#0a0614"); rock.addColorStop(1, "#1d1233");
				g.fillStyle = rock; g.strokeStyle = "rgba(150,110,255,.25)"; g.lineWidth = 1.5;
				g.beginPath(); g.moveTo(0, 0); s.top.forEach((v, i) => g.lineTo(i * w / (s.top.length - 1), h * .06 + v)); g.lineTo(w, 0); g.fill();
				for (const tp of s.tips) { g.beginPath(); g.moveTo(tp.x - tp.wd / 2, 0); g.lineTo(tp.x, tp.len); g.lineTo(tp.x + tp.wd / 2, 0); g.fill(); g.stroke(); }
				// floor, with the mushrooms' light on it
				g.fillStyle = "#0d0818";
				g.beginPath(); g.moveTo(0, h); for (let i = 0; i <= 40; i++) g.lineTo(i * w / 40, s.floor(i * w / 40)); g.lineTo(w, h); g.fill();
				for (const m of s.shrooms) this.shroom(g, m, t);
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
		const size = () => { const d = Math.min(2, devicePixelRatio || 1); w = canvas.clientWidth; h = canvas.clientHeight; canvas.width = w * d; canvas.height = h * d; g.setTransform(d, 0, 0, d, 0, 0); st = {...sc.init(w, h), dt: 0}; if (still) requestAnimationFrame(frame); };
		const frame = now => {
			if (!canvas.isConnected || canvas.offsetParent === null && getComputedStyle(canvas).position !== "fixed") { raf = requestAnimationFrame(frame); return; }
			st.dt = Math.max(0, Math.min(.05, (now - last) / 1000)); last = now;
			sc.draw(g, w, h, now / 1000, st);
			// vignette so the menu stays readable
			const v = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .2, w / 2, h / 2, Math.max(w, h) * .75); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.6)"); g.fillStyle = v; g.fillRect(0, 0, w, h);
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
