/* Spell and attack effects made of particles (canvas 2D, additive light): projectiles with trails, explosions that fill
 * the area of the spell, cones and lines, sword swings with sparks, healing motes, casting runes, and the lingering
 * areas (Moonbeam, Flaming Sphere, Cloud of Daggers, clouds, darkness...) that keep moving while they last.
 * Positions are in squares; DTFx.draw(ctx, now, view) paints in screen pixels and says if anything is still moving. */
(function () {
	"use strict";
	const TAU = Math.PI * 2;
	const R = (a = 0, b = 1) => a + Math.random() * (b - a);
	const PAL = {
		fire: ["#fff1b8", "#ffb347", "#ff6a1f", "#c8320f"], cold: ["#ffffff", "#d6f3ff", "#8fd6ff", "#4aa3e0"], lightning: ["#ffffff", "#fff7a8", "#9fd8ff", "#6d8cff"],
		acid: ["#f2ffb0", "#b7f23c", "#6fbf1f", "#3d7a10"], poison: ["#e9ffb0", "#a6d84a", "#6f9a2a", "#41581a"], necrotic: ["#e6ffd9", "#8fd17a", "#4a8a5a", "#3a2a4f"],
		radiant: ["#ffffff", "#fff3b0", "#ffd86b", "#e8a93a"], force: ["#ffffff", "#e2c7ff", "#b583ff", "#6f3fd1"], thunder: ["#ffffff", "#e6ecff", "#a9b8ff", "#6f7fd8"],
		psychic: ["#ffffff", "#ffc7f0", "#ff7ad9", "#b23fa0"], heal: ["#ffffff", "#d9ffd0", "#8fe08f", "#3fa35a"], magic: ["#ffffff", "#eedcff", "#c9a5ff", "#7f5cd8"],
		piercing: ["#ffffff", "#fff0d0", "#e0c79a", "#8a7350"], slashing: ["#ffffff", "#fff0d0", "#e0c79a", "#8a7350"], bludgeoning: ["#ffffff", "#f0e2c8", "#c9b08a", "#7a6448"],
	};
	const pal = t => PAL[t] || PAL.magic;
	const pick = a => a[Math.floor(Math.random() * a.length)];

	/* sprites drawn once per colour */
	const cache = new Map();
	function sprite (kind, color) {
		const key = kind + color; if (cache.has(key)) return cache.get(key);
		const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d");
		if (kind === "glow") { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, color); r.addColorStop(.25, color + "cc"); r.addColorStop(1, color + "00"); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
		else if (kind === "smoke") { for (let i = 0; i < 9; i++) { const x = R(18, 46), y = R(18, 46), rr = R(10, 20); const r = g.createRadialGradient(x, y, 0, x, y, rr); r.addColorStop(0, color + "55"); r.addColorStop(1, color + "00"); g.fillStyle = r; g.fillRect(0, 0, 64, 64); } }
		else if (kind === "shard") { g.fillStyle = color; g.beginPath(); g.moveTo(32, 4); g.lineTo(40, 32); g.lineTo(32, 60); g.lineTo(24, 32); g.closePath(); g.fill(); g.fillStyle = "#ffffffaa"; g.beginPath(); g.moveTo(32, 10); g.lineTo(35, 32); g.lineTo(32, 40); g.closePath(); g.fill(); }
		else if (kind === "ring") { g.strokeStyle = color; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 26, 0, TAU); g.stroke(); }
		else if (kind === "blade") { g.fillStyle = color; g.beginPath(); g.moveTo(32, 2); g.lineTo(37, 40); g.lineTo(32, 62); g.lineTo(27, 40); g.closePath(); g.fill(); }
		else if (kind === "rune") { g.strokeStyle = color; g.lineWidth = 3; g.beginPath(); g.arc(32, 32, 27, 0, TAU); g.stroke(); g.beginPath(); g.arc(32, 32, 19, 0, TAU); g.stroke(); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; g.beginPath(); g.moveTo(32 + Math.cos(a) * 19, 32 + Math.sin(a) * 19); g.lineTo(32 + Math.cos(a + 2.1) * 19, 32 + Math.sin(a + 2.1) * 19); g.stroke(); } }
		cache.set(key, c); return c;
	}

	/* particles */
	const parts = []; const bolts = []; const MAX = 1400;
	function P (o) { if (parts.length < MAX) parts.push({vx: 0, vy: 0, drag: 0, grav: 0, size: .3, size2: null, alpha: 1, kind: "glow", add: true, rot: 0, spin: 0, delay: 0, ...o, t: o.t ?? performance.now(), life: o.life ?? 600}); }
	/** a jagged lightning line (redrawn with fresh kinks while it lasts) */
	function zap (x1, y1, x2, y2, t, color, life = 260, width = .08) { bolts.push({x1, y1, x2, y2, t, color, life, width}); }

	/* bursts used by many effects */
	function burst (x, y, type, t, {n = 24, r = 1, speed = 2.5, life = 700} = {}) {
		const c = pal(type);
		P({x, y, t, life: life * .5, size: r * 1.4, size2: r * 2.2, alpha: .9, color: c[0]});
		P({x, y, t, life: life * .7, size: r * .9, size2: r * 2.6, alpha: .6, color: c[2]});
		for (let i = 0; i < n; i++) {
			const a = R(0, TAU), v = R(.3, 1) * speed * r;
			const base = {x, y, t, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2.5, life: R(.5, 1) * life, size: R(.08, .18) * Math.max(1, r * .6), size2: .02, color: pick(c.slice(0, 3))};
			if (type === "cold") P({...base, kind: "shard", add: false, rot: a + Math.PI / 2, size: R(.15, .28), size2: .1, color: pick(["#e9f8ff", "#bfe9ff"])});
			else if (type === "acid" || type === "poison") P({...base, grav: 2.5, size: R(.08, .16), color: pick(c.slice(1, 3))});
			else P(base);
		}
		if (["fire", "acid", "poison", "necrotic", "thunder", "bludgeoning"].includes(type)) for (let i = 0; i < Math.round(n / 3); i++) P({x: x + R(-.3, .3) * r, y: y + R(-.3, .3) * r, t: t + R(80, 250), kind: "smoke", add: false, life: R(900, 1500), vx: R(-.3, .3), vy: R(-.8, -.3), size: r * R(.5, .8), size2: r * R(1, 1.5), alpha: .55, color: type === "fire" ? "#4a3a30" : type === "thunder" || type === "bludgeoning" ? "#a89a85" : c[3]});
		if (type === "fire") for (let i = 0; i < n / 2; i++) P({x, y, t: t + R(0, 200), vx: R(-1, 1), vy: R(-2.5, -.8), grav: -.4, drag: 1, life: R(700, 1300), size: .06, size2: .02, color: pick(["#ffd27a", "#ff9d3a"])});
		if (type === "thunder" || type === "force") for (let k = 0; k < 2; k++) P({x, y, t: t + k * 90, kind: "ring", life: 500, size: r * .4, size2: r * 2.4, alpha: .8, color: c[1]});
		if (type === "lightning") for (let k = 0; k < 5; k++) { const a = R(0, TAU); zap(x, y, x + Math.cos(a) * r * R(.6, 1.3), y + Math.sin(a) * r * R(.6, 1.3), t + k * 40, c[1], 200); }
		if (type === "radiant") for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; P({x, y, t, vx: Math.cos(a) * 4 * r, vy: Math.sin(a) * 4 * r, drag: 4, life: 450, size: .25 * r, size2: .05, color: c[1]}); }
	}

	/* ---- effects by type (from the game's log: bolt, arrow, slash, touch, area, heal, cast, shield, summon, cond) ---- */
	const EFX = {
		bolt (f, a, b, t) {
			const c = pal(f.dmg); const dist = Math.hypot(b[0] - a[0], b[1] - a[1]); const travel = Math.max(220, Math.min(650, dist * 55));
			if (f.dmg === "lightning") { for (let k = 0; k < 4; k++) zap(a[0], a[1], b[0], b[1], t + k * 70, k % 2 ? c[0] : c[2], 220, .1); if (f.hit !== false) burst(b[0], b[1], "lightning", t + 120, {n: 18, r: .7}); return 500; }
			if (f.dmg === "radiant" && f.spell && /sacred flame/i.test(f.spell)) { for (let i = 0; i < 26; i++) P({x: b[0] + R(-.25, .25), y: b[1] + R(-.2, .3), t: t + R(0, 300), vy: R(-2.5, -1), life: R(400, 800), size: R(.12, .25), size2: .03, color: pick(c)}); P({x: b[0], y: b[1], t, life: 600, size: .9, size2: 1.4, alpha: .7, color: c[1]}); return 650; }
			// the projectile: a bright head and a trail of sparks
			const steps = 26;
			for (let i = 0; i <= steps; i++) {
				const q = i / steps; const x = a[0] + (b[0] - a[0]) * q; const y = a[1] + (b[1] - a[1]) * q; const tt = t + travel * q;
				P({x, y, t: tt, life: 90, size: f.dmg === "force" ? .28 : .36, alpha: 1, color: c[1]});
				for (let k = 0; k < 2; k++) P({x: x + R(-.08, .08), y: y + R(-.08, .08), t: tt, life: R(250, 500), vx: R(-.5, .5), vy: R(-.5, .5), drag: 2, size: R(.08, .16), size2: .02, color: pick(c.slice(1)), ...(f.dmg === "cold" && Math.random() < .3 ? {kind: "shard", add: false, rot: R(0, TAU), size: .14, color: "#e9f8ff"} : {})});
				if (f.dmg === "fire" && i % 3 === 0) P({x, y, t: tt + 60, kind: "smoke", add: false, life: 700, vy: -.4, size: .25, size2: .6, alpha: .35, color: "#3a2e28"});
			}
			if (f.hit !== false) burst(b[0], b[1], f.dmg || "magic", t + travel, {n: 22, r: .75});
			else P({x: b[0] + R(-.6, .6), y: b[1] + R(-.6, .6), t: t + travel, life: 300, size: .4, alpha: .4, color: c[2]});
			return travel + 400;
		},
		arrow (f, a, b, t) {
			const dist = Math.hypot(b[0] - a[0], b[1] - a[1]); const travel = Math.max(160, Math.min(420, dist * 35));
			const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
			const miss = f.hit === false ? [R(-.7, .7), R(-.7, .7)] : [0, 0];
			for (let i = 0; i <= 16; i++) { const q = i / 16; P({x: a[0] + (b[0] + miss[0] - a[0]) * q, y: a[1] + (b[1] + miss[1] - a[1]) * q, t: t + travel * q, life: 160, kind: "blade", add: false, rot: ang + Math.PI / 2, size: .45, size2: .4, alpha: i === 16 ? 1 : .35, color: "#e8dcc4"}); }
			if (f.hit !== false) for (let i = 0; i < 10; i++) { const a2 = ang + Math.PI + R(-.8, .8); P({x: b[0], y: b[1], t: t + travel, vx: Math.cos(a2) * R(1, 3), vy: Math.sin(a2) * R(1, 3), drag: 4, life: 300, size: .07, size2: .02, color: "#fff2cf"}); }
			return travel + 250;
		},
		slash (f, a, b, t) {
			// a sweeping arc of light across the target, sparks if it lands
			const r = (b[2] || 1) * .6; const start = a ? Math.atan2(b[1] - a[1], b[0] - a[0]) - 2.2 : -2.4;
			for (let i = 0; i < 18; i++) { const q = i / 18; const an = start + q * 2.4; P({x: b[0] + Math.cos(an) * r, y: b[1] + Math.sin(an) * r, t: t + q * 140, life: 220, size: .22 - q * .05, size2: .04, alpha: .9, color: pick(["#ffffff", "#fff3d6"])}); }
			if (f.hit !== false) for (let i = 0; i < 12; i++) { const an = R(0, TAU); P({x: b[0], y: b[1], t: t + 120, vx: Math.cos(an) * R(1.5, 3.5), vy: Math.sin(an) * R(1.5, 3.5), drag: 5, life: R(200, 400), size: .06, size2: .015, color: pick(["#fff7c2", "#ffd27a", "#ffffff"])}); }
			return 450;
		},
		touch (f, a, b, t) { burst(b[0], b[1], f.dmg || "magic", t, {n: 16, r: .55, life: 550}); return 500; },
		area (f, a, b, t, ctx2) {
			const ar = f.area; const type = f.dmg || "magic"; const c = pal(type); const sz = ar.size / 5;
			const center = ar.self && a ? [a[0], a[1]] : [f.point.x + .5, f.point.y + .5];
			if (ar.shape === "sphere" || ar.shape === "cylinder") {
				// a casting streak to the point, then the explosion fills the radius
				let delay = 0;
				if (!ar.self && a && type === "fire") { delay = 280; for (let i = 0; i <= 14; i++) { const q = i / 14; P({x: a[0] + (center[0] - a[0]) * q, y: a[1] + (center[1] - a[1]) * q, t: t + delay * q, life: 120, size: .2, color: c[0]}); } }
				const n = Math.min(160, 30 + sz * sz * 4);
				P({x: center[0], y: center[1], t: t + delay, life: 220, size: sz * .4, size2: sz * 1.1, alpha: .6, color: c[0]});
				P({x: center[0], y: center[1], t: t + delay + 40, life: 750, size: sz * .8, size2: sz * 1.3, alpha: .45, color: c[2]});
				for (let i = 0; i < n; i++) { const an = R(0, TAU); const d = Math.sqrt(Math.random()) * sz; const x = center[0] + Math.cos(an) * d; const y = center[1] + Math.sin(an) * d; P({x: center[0] + Math.cos(an) * d * .2, y: center[1] + Math.sin(an) * d * .2, t: t + delay + R(0, 140), vx: (x - center[0]) * 2.4, vy: (y - center[1]) * 2.4, drag: 3.2, life: R(500, 900), size: R(.2, .45), size2: .08, alpha: .7, color: pick(c.slice(1, 4)), ...(type === "cold" && Math.random() < .35 ? {kind: "shard", add: false, rot: an + 1.57, size: .25, size2: .15, color: "#eaf9ff"} : {})}); }
				if (type === "thunder" || type === "force" || ar.self) for (let k = 0; k < 3; k++) P({x: center[0], y: center[1], t: t + delay + k * 110, kind: "ring", life: 600, size: .4, size2: sz * 2.1, alpha: .7, color: c[1]});
				if (type === "lightning") for (let k = 0; k < 6; k++) zap(center[0], center[1] - sz * 2.5, center[0] + R(-.4, .4) * sz, center[1] + R(-.4, .4) * sz, t + k * 50, k % 2 ? c[0] : c[2], 260, .14);
				if (["fire", "acid", "poison", "necrotic", "thunder"].includes(type)) for (let i = 0; i < n / 3; i++) { const an = R(0, TAU); const d = Math.sqrt(Math.random()) * sz * .9; P({x: center[0] + Math.cos(an) * d, y: center[1] + Math.sin(an) * d, t: t + delay + R(150, 450), kind: "smoke", add: false, life: R(1100, 1900), vx: R(-.3, .3), vy: R(-.7, -.2), size: R(.6, 1), size2: R(1.3, 1.9), alpha: .45, color: type === "fire" ? "#3c3029" : type === "thunder" ? "#9d927f" : c[3]}); }
				if (type === "fire") for (let i = 0; i < n / 2; i++) P({x: center[0] + R(-sz, sz) * .7, y: center[1] + R(-sz, sz) * .7, t: t + delay + R(200, 700), vy: R(-1.8, -.6), grav: -.3, life: R(800, 1400), size: .07, size2: .02, color: pick(["#ffd27a", "#ff9d3a"])});
				if (type === "heal" || type === "radiant") for (let i = 0; i < n / 2; i++) { const an = R(0, TAU); const d = Math.sqrt(Math.random()) * sz; P({x: center[0] + Math.cos(an) * d, y: center[1] + Math.sin(an) * d, t: t + delay + R(0, 500), vy: -1, life: R(700, 1100), size: .12, size2: .03, color: pick(c.slice(0, 3))}); }
				return delay + 1000;
			}
			if (ar.shape === "cube") {
				const ox = ar.self && a ? a[0] - sz / 2 : f.point.x; const oy = ar.self && a ? a[1] - sz / 2 : f.point.y;
				const n = Math.min(150, 20 + sz * sz * 5);
				for (let i = 0; i < n; i++) { const x = ox + Math.random() * sz; const y = oy + Math.random() * sz; P({x, y, t: t + R(0, 300), vx: R(-.3, .3), vy: R(-.6, .1), life: R(500, 1000), size: R(.25, .5), size2: .1, alpha: .7, color: pick(c.slice(0, 3)), ...(type === "magic" ? {} : {})}); }
				if (type === "thunder") for (let k = 0; k < 2; k++) P({x: ox + sz / 2, y: oy + sz / 2, t: t + k * 100, kind: "ring", life: 500, size: .5, size2: sz * 1.6, alpha: .7, color: c[1]});
				return 1000;
			}
			// cone and line: the spray leaves the caster and widens
			if (!a) return 0;
			const ang = Math.atan2(f.point.y + .5 - a[1], f.point.x + .5 - a[0]);
			if (ar.shape === "cone") {
				const n = Math.min(170, 40 + sz * 10);
				for (let i = 0; i < n; i++) { const an = ang + R(-.46, .46); const d = R(.2, 1) * sz; const v = d * 2.6; P({x: a[0] + Math.cos(an) * .3, y: a[1] + Math.sin(an) * .3, t: t + R(0, 220), vx: Math.cos(an) * v, vy: Math.sin(an) * v, drag: 2.5, life: R(450, 800), size: R(.12, .22), size2: R(.35, .6), alpha: .5, color: pick(c.slice(1, 4)), ...(type === "cold" && Math.random() < .3 ? {kind: "shard", add: false, rot: an + 1.57, size: .2, size2: .15, color: "#eaf9ff"} : {})}); }
				if (type === "fire") for (let i = 0; i < n / 4; i++) { const an = ang + R(-.4, .4); const d = R(.4, 1) * sz; P({x: a[0] + Math.cos(an) * d, y: a[1] + Math.sin(an) * d, t: t + R(250, 500), kind: "smoke", add: false, life: R(900, 1400), vy: -.5, size: .5, size2: 1.2, alpha: .4, color: "#3c3029"}); }
				return 950;
			}
			const L = sz; const ex = a[0] + Math.cos(ang) * L; const ey = a[1] + Math.sin(ang) * L;
			if (type === "lightning") { for (let k = 0; k < 6; k++) zap(a[0], a[1], ex, ey, t + k * 60, k % 2 ? c[0] : c[2], 240, .14); }
			const n = Math.min(160, L * 8);
			for (let i = 0; i < n; i++) { const q = Math.random(); const w = R(-.35, .35) * (ar.width || 5) / 5; P({x: a[0] + Math.cos(ang) * L * q - Math.sin(ang) * w, y: a[1] + Math.sin(ang) * L * q + Math.cos(ang) * w, t: t + q * 200, vx: R(-.4, .4), vy: R(-.4, .4), life: R(400, 750), size: R(.2, .4), size2: .06, alpha: .85, color: pick(c.slice(0, 3))}); }
			return 900;
		},
		heal (f, a, b, t) {
			const c = pal("heal"); const r = (b[2] || 1) * .55;
			P({x: b[0], y: b[1], t, life: 900, size: r * 1.2, size2: r * 2.2, alpha: .55, color: "#c8ffb0"});
			P({x: b[0], y: b[1], t, kind: "ring", life: 700, size: r * .5, size2: r * 2, alpha: .8, color: "#d9ffd0"});
			for (let i = 0; i < 36; i++) { const an = R(0, TAU); const d = R(.1, 1) * r; P({x: b[0] + Math.cos(an) * d, y: b[1] + Math.sin(an) * d + .2, t: t + R(0, 450), vy: R(-1.6, -.7), vx: R(-.15, .15), life: R(600, 1000), size: R(.12, .22), size2: .04, color: pick(["#ffffff", "#e9ffd9", "#b8f5a0"])}); }
			return 900;
		},
		cast (f, a, b, t) {
			const c = pal(f.dmg); const r = (a[2] || 1) * .75;
			P({x: a[0], y: a[1], t, kind: "rune", life: 700, size: r, size2: r * 1.5, alpha: .8, spin: 2.5, color: c[1]});
			for (let i = 0; i < 14; i++) { const an = i / 14 * TAU; P({x: a[0] + Math.cos(an) * r * .9, y: a[1] + Math.sin(an) * r * .9, t: t + i * 15, vx: -Math.cos(an) * 1.2, vy: -Math.sin(an) * 1.2, life: 500, size: .09, size2: .02, color: pick(c.slice(0, 3))}); }
			return 600;
		},
		shield (f, a, b, t) { const r = (b[2] || 1) * .65; P({x: b[0], y: b[1], t, kind: "ring", life: 600, size: r, size2: r * 1.15, alpha: .95, color: "#a9d8ff"}); P({x: b[0], y: b[1], t, life: 450, size: r * 1.4, size2: r * 1.8, alpha: .35, color: "#7fc0ff"}); return 600; },
		summon (f, a, b, t) {
			const r = (b[2] || 1) * .7;
			for (let i = 0; i < 18; i++) { const an = R(0, TAU); P({x: b[0], y: b[1], t: t + R(0, 150), kind: "smoke", add: false, vx: Math.cos(an) * R(.6, 1.4), vy: Math.sin(an) * R(.6, 1.4), drag: 2.5, life: R(800, 1300), size: r * .6, size2: r * 1.3, alpha: .6, color: "#cfc6e6"}); }
			P({x: b[0], y: b[1], t, life: 600, size: r, size2: r * 2.2, alpha: .7, color: "#fff0c0"});
			return 900;
		},
		cond (f, a, b, t) { const r = (b[2] || 1) * .5; for (let i = 0; i < 10; i++) { const an = i / 10 * TAU; P({x: b[0] + Math.cos(an) * r, y: b[1] + Math.sin(an) * r, t: t + i * 20, vx: Math.cos(an + 1.57) * 1.2, vy: Math.sin(an + 1.57) * 1.2, drag: 1, life: 600, size: .09, size2: .02, color: "#e6c06b"}); } return 600; },
	};

	/** start an effect (positions [x, y, size] in squares, centres of the creatures); returns how long it plays */
	function start (f, a, b, t) {
		const fn = EFX[f.type]; if (!fn) return 0;
		if ((f.type === "bolt" || f.type === "arrow") && !(a && b)) return 0;
		if (["slash", "touch", "heal", "shield", "summon", "cond"].includes(f.type) && !b) return 0;
		if (f.type === "cast" && !a) return 0;
		if (f.type === "area" && !(f.area && f.point)) return 0;
		return fn(f, a, b, t);
	}

	/* the lingering areas keep a little life: flames, motes, spinning blades, fog, darkness */
	let lastAmbient = 0;
	function ambient (zones, now, posOfOwner) {
		if (now - lastAmbient < 60) return; const dt = Math.min(200, now - lastAmbient); lastAmbient = now;
		const k = dt / 60;
		for (const z of zones) {
			if (z.kind === "spiritGuardians") {
				const o = posOfOwner(z.owner); if (!o) continue; const r = 3 + o[2] / 2;
				for (let i = 0; i < 2 * k; i++) { const an = R(0, TAU); P({x: o[0] + Math.cos(an) * r * R(.3, 1), y: o[1] + Math.sin(an) * r * R(.3, 1), t: now, vx: Math.cos(an + 1.57) * 1.5, vy: Math.sin(an + 1.57) * 1.5, life: 900, size: .1, size2: .03, alpha: .8, color: pick(["#fff3b0", "#ffd86b"])}); }
				continue;
			}
			if (!z.point || !z.area) continue;
			const sz = z.area.size / 5; const cube = z.area.shape === "cube";
			const at = () => { if (cube) return [z.point.x + Math.random() * sz, z.point.y + Math.random() * sz]; const an = R(0, TAU); const d = Math.sqrt(Math.random()) * (sz + .5); return [z.point.x + .5 + Math.cos(an) * d, z.point.y + .5 + Math.sin(an) * d]; };
			const n = Math.max(1, Math.round(Math.min(6, sz * sz * .15 + 1) * k));
			const kind = z.kind;
			for (let i = 0; i < n; i++) {
				const [x, y] = at();
				if (kind === "flamingSphere") { P({x: z.point.x + .5 + R(-.3, .3), y: z.point.y + .5 + R(-.3, .3), t: now, vy: R(-1.5, -.5), life: R(400, 700), size: R(.25, .4), size2: .05, color: pick(PAL.fire.slice(0, 3))}); continue; }
				if (kind === "moonbeam") { P({x, y, t: now, vy: -.6, life: R(700, 1200), size: R(.08, .14), size2: .02, color: pick(["#ffffff", "#dfe9ff"])}); continue; }
				if (kind === "cloudOfDaggers") { P({x, y, t: now, kind: "blade", add: false, rot: R(0, TAU), spin: R(-12, 12), life: 400, size: .3, size2: .3, alpha: .9, color: "#e6e9f2"}); continue; }
				if (kind === "stinkingCloud" || kind === "cloudkill" || kind === "fog") { P({x, y, t: now, kind: "smoke", add: false, vx: R(-.2, .2), vy: R(-.2, .2), life: R(1500, 2500), size: .8, size2: 1.6, alpha: .45, color: kind === "fog" ? "#c9cfd8" : "#8fb33a"}); continue; }
				if (kind === "hungerOfHadar" || kind === "darkness") { P({x, y, t: now, kind: "smoke", add: false, vx: R(-.15, .15), vy: R(-.15, .15), life: R(1500, 2200), size: 1, size2: 1.8, alpha: .6, color: "#0b0712"}); if (Math.random() < .3) P({x, y, t: now, life: 700, size: .07, size2: .02, color: "#b583ff"}); continue; }
				if (kind === "sleetStorm") { P({x, y: y - .5, t: now, vx: R(-.3, .3), vy: 2.5, life: 450, size: .06, size2: .05, color: "#ffffff"}); continue; }
				if (kind === "spikeGrowth") { if (Math.random() < .15) P({x, y, t: now, life: 900, size: .05, size2: .05, alpha: .6, color: "#a6d84a"}); continue; }
				if (kind === "tentacles") { P({x, y, t: now, kind: "smoke", add: false, life: R(900, 1400), size: .5, size2: .9, alpha: .4, color: "#1a1222"}); continue; }
				P({x, y, t: now, vy: -.4, life: 800, size: .1, size2: .02, alpha: .6, color: pick(pal(z.type).slice(0, 3))});
			}
		}
	}

	/** paint every particle; true while something is still moving */
	function draw (ctx, now, view, zones, posOfOwner) {
		if (zones?.length) ambient(zones, now, posOfOwner);
		const s = view.s; const X = x => view.ox + x * s; const Y = y => view.oy + y * s;
		let alive = false;
		ctx.save();
		for (let i = parts.length - 1; i >= 0; i--) {
			const p = parts[i]; const age = now - p.t;
			if (age < 0) { alive = true; continue; }
			if (age > p.life) { parts.splice(i, 1); continue; }
			alive = true;
			const q = age / p.life; const sec = age / 1000;
			// motion with drag (closed form) and gravity
			const dragF = p.drag ? (1 - Math.exp(-p.drag * sec)) / p.drag : sec;
			const x = p.x + p.vx * dragF; const y = p.y + p.vy * dragF + .5 * p.grav * sec * sec;
			const size = (p.size2 == null ? p.size : p.size + (p.size2 - p.size) * q) * s;
			const fade = q < .15 ? q / .15 : 1 - (q - .15) / .85;
			ctx.globalAlpha = Math.max(0, p.alpha * fade);
			ctx.globalCompositeOperation = p.add ? "lighter" : "source-over";
			const img = sprite(p.kind, p.color);
			if (p.rot || p.spin) { ctx.save(); ctx.translate(X(x), Y(y)); ctx.rotate(p.rot + p.spin * sec); ctx.drawImage(img, -size, -size, size * 2, size * 2); ctx.restore(); }
			else ctx.drawImage(img, X(x) - size, Y(y) - size, size * 2, size * 2);
		}
		ctx.globalCompositeOperation = "lighter";
		for (let i = bolts.length - 1; i >= 0; i--) {
			const z = bolts[i]; const age = now - z.t;
			if (age < 0) { alive = true; continue; }
			if (age > z.life) { bolts.splice(i, 1); continue; }
			alive = true;
			const n = Math.max(4, Math.round(Math.hypot(z.x2 - z.x1, z.y2 - z.y1) * 2));
			ctx.globalAlpha = 1 - age / z.life;
			for (const [w, col] of [[z.width * 2.6, z.color + "55"], [z.width, z.color], [z.width * .35, "#ffffff"]]) {
				ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, w * s); ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(X(z.x1), Y(z.y1));
				const seed = Math.floor(age / 45) * 17 + i * 31;
				for (let j = 1; j < n; j++) { const q = j / n; const jit = Math.sin(seed + j * 12.9898) * 43758.5453 % 1; const jit2 = Math.sin(seed * 3.1 + j * 78.233) * 12345.678 % 1; ctx.lineTo(X(z.x1 + (z.x2 - z.x1) * q + jit * .35), Y(z.y1 + (z.y2 - z.y1) * q + jit2 * .35)); }
				ctx.lineTo(X(z.x2), Y(z.y2)); ctx.stroke();
			}
		}
		ctx.restore();
		return alive || !!zones?.length;
	}

	/** a particle system of its own (the title screen's scenes): the same sprites, motion and fading as the spells.
	 *  add({x, y, vx, vy, drag, grav, size, size2, alpha, kind, add, color, life, t}) in pixels; draw(ctx, now) */
	function pool (max = 1600) {
		const list = [];
		return {
			add (o) { if (list.length < max) list.push({vx: 0, vy: 0, drag: 0, grav: 0, size: 4, size2: null, alpha: 1, kind: "glow", add: true, rot: 0, spin: 0, ...o, t: o.t ?? performance.now(), life: o.life ?? 600}); },
			count: () => list.length,
			draw (ctx, now, filter) {
				for (let i = 0; i < list.length; i++) {
					const p = list[i]; const age = now - p.t;
					if (age > p.life) { list[i] = list[list.length - 1]; list.pop(); i--; continue; }
					if (age < 0 || (filter && !filter(p))) continue;
					const q = age / p.life; const sec = age / 1000;
					const dragF = p.drag ? (1 - Math.exp(-p.drag * sec)) / p.drag : sec;
					const x = p.x + p.vx * dragF + (p.wob ? Math.sin(sec * p.wob + p.ph) * p.wobA : 0); const y = p.y + p.vy * dragF + .5 * p.grav * sec * sec;
					const size = p.size2 == null ? p.size : p.size + (p.size2 - p.size) * q;
					const fade = q < (p.fadeIn ?? .15) ? q / (p.fadeIn ?? .15) : 1 - (q - (p.fadeIn ?? .15)) / (1 - (p.fadeIn ?? .15));
					ctx.globalAlpha = Math.max(0, p.alpha * fade);
					ctx.globalCompositeOperation = p.add ? "lighter" : "source-over";
					const img = sprite(p.kind, p.color);
					if (p.rot || p.spin) { ctx.save(); ctx.translate(x, y); ctx.rotate(p.rot + p.spin * sec); ctx.drawImage(img, -size, -size, size * 2, size * 2); ctx.restore(); }
					else ctx.drawImage(img, x - size, y - size, size * 2, size * 2);
				}
				ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
			},
		};
	}

	window.DTFx = {start, draw, burst, pool, sprite, PAL, count: () => parts.length};
})();
