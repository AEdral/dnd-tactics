/* The title screen's living backdrop: one of four scenes, chosen at random at every visit.
 *   brazier  — darkness, a brazier's glow from below, embers and golden dust rising
 *   forest   — a forest at night: layers of trunks, mist, fireflies
 *   desert   — dunes under a dusk sky, a huge moon, sand blowing in the wind
 *   underdark— a cavern: stalactites, glowing mushrooms, drifting spores
 * Painted on a canvas behind the menu; still (one frame) when the system asks for reduced motion. */
(function () {
	"use strict";
	const R = (a = 0, b = 1) => a + Math.random() * (b - a);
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
				return {parts: Array.from({length: 140}, () => this.ember(w, h, true))};
			},
			ember (w, h, any) { return {x: any ? R(w * .15, w * .85) : w / 2 + R(-1, 1) * Math.min(w * .09, 110), y: any ? R(0, h) : h * .9, vx: R(-12, 12), vy: R(-70, -25), s: R(1.2, 3.2), life: R(.6, 1), hue: Math.random() < .25 ? "#ffd27a" : Math.random() < .5 ? "#ff8a2a" : "#ffb347", ph: R(0, 6)}; },
			draw (g, w, h, t, s) {
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#07050a"); bg.addColorStop(.6, "#140b06"); bg.addColorStop(1, "#2a1206"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				// the fire's glow from below, flickering
				const f = .85 + Math.sin(t * 7.3) * .05 + Math.sin(t * 13.1) * .04 + Math.sin(t * 2.1) * .06;
				const r = g.createRadialGradient(w / 2, h * 1.08, 0, w / 2, h * 1.08, h * .95 * f);
				r.addColorStop(0, "rgba(255,150,50,.55)"); r.addColorStop(.35, "rgba(200,80,20,.22)"); r.addColorStop(1, "rgba(80,20,0,0)");
				g.fillStyle = r; g.fillRect(0, 0, w, h);
				// the brazier: an iron bowl and its flames
				const bx = w / 2, by = h * .97, bw = Math.min(w * .22, 260);
				g.globalCompositeOperation = "lighter";
				for (let i = 0; i < 26; i++) {
					const q = i / 26; const x = bx + (q - .5) * bw * .8; const fl = (Math.sin(t * 6 + i * 1.7) * .5 + .5) * (Math.sin(t * 3.1 + i) * .3 + .7);
					const hh = bw * (.35 + .55 * Math.sin(q * Math.PI)) * fl;
					const fg = g.createLinearGradient(0, by - hh, 0, by); fg.addColorStop(0, "rgba(255,120,30,0)"); fg.addColorStop(.5, "rgba(255,140,40,.25)"); fg.addColorStop(1, "rgba(255,220,140,.5)");
					g.fillStyle = fg; g.beginPath(); g.ellipse(x, by - hh / 2, bw * .05, hh / 2, Math.sin(t * 2 + i) * .1, 0, 7); g.fill();
				}
				g.globalCompositeOperation = "source-over";
				g.fillStyle = "#0b0605"; g.beginPath(); g.moveTo(bx - bw / 2, by - bw * .04); g.quadraticCurveTo(bx, by + bw * .3, bx + bw / 2, by - bw * .04); g.closePath(); g.fill();
				g.fillRect(bx - bw * .06, by, bw * .12, h - by);
				g.globalCompositeOperation = "lighter";
				for (const p of s.parts) {
					p.x += (p.vx + Math.sin(t * 1.3 + p.ph) * 14) * s.dt; p.y += p.vy * s.dt; p.life -= s.dt * .12;
					if (p.y < -20 || p.life <= 0) Object.assign(p, this.ember(w, h));
					const a = Math.max(0, Math.min(1, p.life)) * (.6 + .4 * Math.sin(t * 9 + p.ph));
					g.globalAlpha = a; const z = p.s * 6; g.drawImage(dot(p.hue), p.x - z / 2, p.y - z / 2, z, z);
				}
				g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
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
				return {top: ridge(2.2, 18, h * .08), tips: Array.from({length: 22}, () => ({x: R(0, w), len: R(h * .08, h * .3), wd: R(10, 34)})),
					shrooms: Array.from({length: 18}, () => ({x: R(0, w), y: R(h * .86, h * .96), r: R(12, 34), c: Math.random() < .5 ? "#6ff7ff" : Math.random() < .5 ? "#b583ff" : "#7dffb0", ph: R(0, 6)})),
					spores: Array.from({length: 90}, () => ({x: R(0, w), y: R(0, h), vy: R(-14, -4), ph: R(0, 6), c: Math.random() < .5 ? "#8ffcff" : "#c9a5ff"}))};
			},
			draw (g, w, h, t, s) {
				const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#030206"); bg.addColorStop(.6, "#0c0718"); bg.addColorStop(1, "#05030a"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
				// glow pools of the mushrooms
				for (const m of s.shrooms) { const a = .18 + .08 * Math.sin(t * 1.2 + m.ph); const r = g.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 7); r.addColorStop(0, m.c + Math.round(a * 255).toString(16).padStart(2, "0")); r.addColorStop(1, m.c + "00"); g.fillStyle = r; g.fillRect(m.x - m.r * 7, m.y - m.r * 7, m.r * 14, m.r * 14); }
				// ceiling and stalactites
				const rock = g.createLinearGradient(0, 0, 0, h * .35); rock.addColorStop(0, "#0a0614"); rock.addColorStop(1, "#1d1233");
				g.fillStyle = rock; g.strokeStyle = "rgba(150,110,255,.25)"; g.lineWidth = 1.5;
				g.beginPath(); g.moveTo(0, 0); s.top.forEach((v, i) => g.lineTo(i * w / (s.top.length - 1), h * .06 + v)); g.lineTo(w, 0); g.fill();
				for (const tp of s.tips) { g.beginPath(); g.moveTo(tp.x - tp.wd / 2, 0); g.lineTo(tp.x, tp.len); g.lineTo(tp.x + tp.wd / 2, 0); g.fill(); g.stroke(); }
				g.fillStyle = "#0d0818";
				// floor
				g.beginPath(); g.moveTo(0, h); for (let i = 0; i <= 20; i++) g.lineTo(i * w / 20, h * .93 + Math.sin(i * 1.7) * 12); g.lineTo(w, h); g.fill();
				for (const m of s.shrooms) { g.fillStyle = m.c; g.globalAlpha = .75 + .2 * Math.sin(t * 1.2 + m.ph); g.beginPath(); g.ellipse(m.x, m.y, m.r, m.r * .55, 0, Math.PI, 0); g.fill(); g.globalAlpha = .5; g.fillRect(m.x - m.r * .12, m.y, m.r * .24, m.r * .7); }
				g.globalAlpha = 1; g.globalCompositeOperation = "lighter";
				for (const p of s.spores) { p.y += p.vy * s.dt; p.x += Math.sin(t * .7 + p.ph) * .3; if (p.y < -10) { p.y = h + 10; p.x = R(0, w); } g.globalAlpha = .5 + .4 * Math.sin(t * 2 + p.ph); g.drawImage(dot(p.c), p.x - 5, p.y - 5, 10, 10); }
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

	/* the backdrop the DM chose (remembered in this browser): "random" (a new scene at every page), a scene, or "off".
	 * control(canvas) runs it on a canvas; next() goes to the following choice: Random, the four scenes, Off. */
	const PREF = "dndt:scene";
	const getPref = () => { try { return JSON.parse(localStorage.getItem(PREF)) || "random"; } catch (e) { return "random"; } };
	const setPref = v => { try { localStorage.setItem(PREF, JSON.stringify(v)); } catch (e) { /* private mode */ } };
	function control (canvas, force) {
		const order = ["random", ...Object.keys(SCENES), "off"];
		let choice = SCENES[force] ? force : getPref(); if (!order.includes(choice)) choice = "random";
		let run = null; const subs = [];
		const label = () => choice === "off" ? "Off" : choice === "random" ? `Random · ${run ? run.name : ""}` : run ? run.name : "";
		const apply = () => {
			if (run) { run.stop(); run = null; }
			canvas.style.visibility = choice === "off" ? "hidden" : "";
			document.body.classList.toggle("bg-off", choice === "off");
			if (choice !== "off") run = start(canvas, choice === "random" ? null : choice);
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
