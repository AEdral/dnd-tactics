/* The title screen's living backdrop: one of four scenes, chosen at random at the first visit and kept until the DM changes it.
 *   brazier  — a brazier burning in the dark: flames, smoke and sparks are particles of the spells' engine (fx.js)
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
		brazier: {
			name: "The brazier",
			init (w, h) {
				// two braziers framing the menu on a wide screen, one low in the middle on a narrow one
				const wide = w > 820;
				const bw = wide ? Math.min(w * .12, 170) : Math.min(w * .26, 110);
				const geo = wide ? [{bx: w * .15, by: h * .74, bw}, {bx: w * .85, by: h * .74, bw}] : [{bx: w / 2, by: h * .975, bw}];
				// the fire, the smoke and the sparks are particles of the spells' engine (fx.js); without it, a still glow
				const fx = window.DTFx && DTFx.pool ? DTFx.pool(3000) : null;
				const st = {geo, fx, acc: geo.map(() => 0), dust: Array.from({length: 70}, () => ({x: R(0, w), y: R(0, h), vy: R(-10, -3), ph: R(0, 6), s: R(.6, 1.6)}))};
				if (fx) for (let k = 0; k < 75; k++) this.emit(st, performance.now() - (75 - k) * 33, 1 / 30);   // already burning
				return st;
			},
			/** one slice of fire per brazier: tongues of flame converging upwards, a hot core, smoke at the tip, sparks */
			emit (s, now, dt) {
				const P = o => s.fx.add(o);
				s.geo.forEach(({bx, by, bw}, n) => {
					const gust = (Math.sin(now / 900 + n * 2) * 7 + Math.sin(now / 340 + n) * 5) * bw / 170;
					s.acc[n] += dt * 105;
					while (s.acc[n] >= 1) {
						s.acc[n] -= 1;
						const t = now - R(0, dt * 1000);
						const off = (R() + R() + R() - 1.5) / 1.5;
						const x = bx + off * bw * .42, y = by - bw * .07 + R(-3, 3);
						const life = R(700, 1250) * (1 - Math.abs(off) * .4);
						const up = -R(110, 170) * bw / 170;
						const toC = -off * bw * R(.3, .5);
						const lift = -R(150, 260) * bw / 170;
						// outer tongue: big, dim, red-orange
						P({x, y, t, vx: toC + gust, vy: up, grav: lift, drag: .3, life: life * .85, size: bw * R(.2, .26), size2: bw * .04, alpha: .34, color: pick(["#ff5a14", "#e8420f", "#ff6f1f"]), fadeIn: .2});
						// body: orange-gold
						P({x: x * .75 + bx * .25, y, t, vx: toC * .85 + gust, vy: up * 1.1, grav: lift * 1.1, drag: .35, life: life * .7, size: bw * R(.13, .17), size2: bw * .02, alpha: .3, color: pick(["#ffb347", "#ff9a30", "#ffbf5c"]), fadeIn: .12});
						// hot core near the coals
						if (Math.abs(off) < .5) P({x: bx + off * bw * .2, y: y + 2, t, vx: toC * .4 + gust * .4, vy: up * .6, grav: lift * .5, drag: .8, life: life * .3, size: bw * R(.08, .1), size2: bw * .04, alpha: .22, color: pick(["#fff1b8", "#ffe08a"]), fadeIn: .08});
					}
					if (Math.random() < dt * 7) P({x: bx + R(-.1, .1) * bw + gust, y: by - bw * R(.85, 1.05), t: now, kind: "smoke", add: false, vx: R(6, 18) + gust, vy: -R(35, 55), drag: .15, life: R(2400, 3800), size: bw * .22, size2: bw * R(.7, .9), alpha: .28, color: "#2b211b", fadeIn: .25});
					if (Math.random() < dt * 12) P({x: bx + R(-.25, .25) * bw, y: by - bw * R(.2, .6), t: now, vx: R(-35, 35) + gust * 2, vy: -R(90, 190), grav: -R(5, 25), drag: .35, life: R(1800, 3600), size: R(1.6, 2.8), size2: .6, alpha: 1, color: pick(["#ffd27a", "#ffb347", "#fff1b8"]), wob: R(2, 5), wobA: R(6, 16), ph: R(0, 6), fadeIn: .05});
				});
			},
			draw (g, w, h, t, s) {
				const now = t * 1000;
				const f = .9 + Math.sin(t * 7.3) * .04 + Math.sin(t * 13.1) * .03 + Math.sin(t * 2.1) * .05 + R(-.02, .02);
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#060408"); bg.addColorStop(.65, "#110906"); bg.addColorStop(1, "#1a0b05"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				// the fires' light on the room, flickering
				g.globalCompositeOperation = "lighter";
				for (const {bx, by, bw} of s.geo) {
					const r = g.createRadialGradient(bx, by - bw * .5, 0, bx, by - bw * .5, Math.max(w, h) * .5 * f);
					r.addColorStop(0, "rgba(255,130,45,.3)"); r.addColorStop(.3, "rgba(190,75,20,.12)"); r.addColorStop(1, "rgba(60,15,0,0)");
					g.fillStyle = r; g.fillRect(0, 0, w, h);
				}
				// golden dust in the light
				for (const d of s.dust) { d.y += d.vy * s.dt; d.x += Math.sin(t * .4 + d.ph) * .15; if (d.y < -5) { d.y = h + 5; d.x = R(0, w); } const near = Math.max(0, ...s.geo.map(b => 1 - Math.hypot(d.x - b.bx, d.y - b.by) / (Math.max(w, h) * .5))); g.globalAlpha = .12 + .5 * near; g.drawImage(dot("#ffcf8a"), d.x - d.s * 2, d.y - d.s * 2, d.s * 4, d.s * 4); }
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
				// the stands: three iron legs to the floor
				g.strokeStyle = "#0c0705"; g.lineCap = "round";
				for (const {bx, by, bw} of s.geo) for (const [dx, wd] of [[-.36, .05], [.36, .05], [0, .06]]) { g.lineWidth = bw * wd; g.beginPath(); g.moveTo(bx + dx * bw * .55, by + bw * .1); g.quadraticCurveTo(bx + dx * bw * 1.25, by + bw * .5, bx + dx * bw * 1.05, h + 10); g.stroke(); }
				if (s.fx) { this.emit(s, now, s.dt || 1 / 60); s.fx.draw(g, now, p => p.kind === "smoke"); }
				for (const {bx, by, bw} of s.geo) {
					const cg = g.createRadialGradient(bx, by - bw * .05, 0, bx, by - bw * .05, bw * .5); cg.addColorStop(0, "rgba(255,200,110,.85)"); cg.addColorStop(.4, "rgba(255,110,30,.4)"); cg.addColorStop(1, "rgba(255,60,0,0)");
					g.globalCompositeOperation = "lighter"; g.fillStyle = cg; g.beginPath(); g.ellipse(bx, by - bw * .05, bw * .5, bw * .16, 0, 0, 7); g.fill(); g.globalCompositeOperation = "source-over";
				}
				if (s.fx) s.fx.draw(g, now, p => p.kind !== "smoke");
				// the bowls, in front of the flames' roots, their rims lit by the fire
				for (const {bx, by, bw} of s.geo) {
					g.beginPath(); g.moveTo(bx - bw * .56, by - bw * .05); g.bezierCurveTo(bx - bw * .52, by + bw * .3, bx + bw * .52, by + bw * .3, bx + bw * .56, by - bw * .05); g.closePath();
					const bf = g.createLinearGradient(0, by - bw * .05, 0, by + bw * .25); bf.addColorStop(0, "#3a2416"); bf.addColorStop(.35, "#1a0f0a"); bf.addColorStop(1, "#070403"); g.fillStyle = bf; g.fill();
					g.strokeStyle = `rgba(255,${150 + 40 * f | 0},70,${.55 * f})`; g.lineWidth = Math.max(2, bw * .025);
					g.beginPath(); g.ellipse(bx, by - bw * .05, bw * .56, bw * .06, 0, Math.PI * .02, Math.PI * .98); g.stroke();
					g.fillStyle = "rgba(255,170,90,.3)"; for (let i = -3; i <= 3; i++) { g.beginPath(); g.arc(bx + i * bw * .13, by + bw * .08 - Math.abs(i) * bw * .025, bw * .012, 0, 7); g.fill(); }
					if (!s.fx) { g.globalCompositeOperation = "lighter"; g.globalAlpha = .6; g.drawImage(dot("#ff9a30"), bx - bw * .3, by - bw * .7, bw * .6, bw * .7); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; }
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
			st.dt = Math.min(.05, (now - last) / 1000); last = now;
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
