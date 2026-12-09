/* Ready-made map layouts for the map editor: a cave, dungeon rooms with corridors, a forest clearing, a road with a stream.
 * Every layout has the party's starting squares on the left and room for the creatures on the right. */
(function () {
	const R = n => Math.floor(Math.random() * n);
	const grid = (w, h, c) => Array.from({length: h}, () => Array(w).fill(c));
	const out = (g, spawns, extra) => ({tiles: g.map(r => r.join("")), partySpawns: spawns, ...extra});
	/** starting squares: free squares near the left edge, around the middle */
	function spawnsOf (g, n = 6) {
		const h = g.length; const w = g[0].length; const cells = [];
		for (let y = 1; y < h - 1; y++) for (let x = 1; x < w / 3; x++) if (".,=".includes(g[y][x])) cells.push([x, y]);
		const x0 = Math.min(...cells.map(c => c[0])); const near = cells.filter(c => c[0] <= x0 + 3);
		const cy = near.reduce((a, c) => a + c[1], 0) / Math.max(1, near.length);
		return cells.sort((a, b) => (a[0] - x0) * 1.2 + Math.abs(a[1] - cy) - ((b[0] - x0) * 1.2 + Math.abs(b[1] - cy))).slice(0, n);
	}
	/** a winding cave: random walk carved out of rock, then smoothed */
	function cave (w, h) {
		let g = grid(w, h, "#");
		let x = 2, y = Math.floor(h / 2); let open = 0; const want = w * h * 0.45;
		for (let i = 0; i < w * h * 8 && open < want; i++) {
			for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X > 0 && Y > 0 && X < w - 1 && Y < h - 1 && g[Y][X] === "#") { g[Y][X] = "."; open++; } }
			const r = Math.random(); x += r < 0.4 ? 1 : r < 0.55 ? -1 : 0; y += r >= 0.55 && r < 0.78 ? 1 : r >= 0.78 ? -1 : 0;
			x = Math.max(1, Math.min(w - 2, x)); y = Math.max(1, Math.min(h - 2, y)); if (x >= w - 3) x = 2 + R(4);
		}
		for (let k = 0; k < 2; k++) g = g.map((row, Y) => row.map((c, X) => { if (!X || !Y || X === w - 1 || Y === h - 1) return "#"; let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (g[Y + dy][X + dx] === "#") n++; return n >= 6 ? "#" : n <= 2 ? "." : c; }));
		for (let i = 0; i < w * h / 40; i++) { const X = 1 + R(w - 2), Y = 1 + R(h - 2); if (g[Y][X] === ".") g[Y][X] = ["r", "p", ","][R(3)]; }
		const pool = 2 + R(w - 6); for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 4; dx++) { const Y = Math.floor(h / 3) + dy, X = Math.floor(w / 2) + dx - 2 + (pool % 3); if (g[Y]?.[X] === ".") g[Y][X] = "~"; }
		return out(g, spawnsOf(g), {theme: "crypt", light: "dark", floor: "cave"});
	}
	/** dungeon rooms joined by corridors, with doors */
	function rooms (w, h) {
		const g = grid(w, h, "#"); const list = [];
		for (let t = 0; t < 60 && list.length < 7; t++) {
			const rw = 4 + R(6), rh = 4 + R(4), x = 1 + R(w - rw - 2), y = 1 + R(h - rh - 2);
			if (list.some(r => x < r.x + r.w + 1 && x + rw + 1 > r.x && y < r.y + r.h + 1 && y + rh + 1 > r.y)) continue;
			list.push({x, y, w: rw, h: rh});
		}
		list.sort((a, b) => a.x - b.x);
		for (const r of list) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) g[y][x] = ".";
		const mid = r => [r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2)];
		for (let i = 1; i < list.length; i++) {
			const [ax, ay] = mid(list[i - 1]); const [bx, by] = mid(list[i]);
			for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) if (g[ay][x] === "#") g[ay][x] = ".";
			for (let y = Math.min(ay, by); y <= Math.max(ay, by); y++) if (g[y][bx] === "#") g[y][bx] = ".";
		}
		// doors where a corridor enters a room
		for (const r of list) for (let x = r.x; x < r.x + r.w; x++) for (const y of [r.y - 1, r.y + r.h]) if (g[y]?.[x] === "." && g[y][x - 1] === "#" && g[y][x + 1] === "#") g[y][x] = "D";
		for (const r of list) for (let y = r.y; y < r.y + r.h; y++) for (const x of [r.x - 1, r.x + r.w]) if (g[y]?.[x] === "." && g[y - 1]?.[x] === "#" && g[y + 1]?.[x] === "#") g[y][x] = "D";
		for (const r of list.slice(1)) { if (r.w > 5 && r.h > 4) { g[r.y + 1][r.x + 1] = "p"; g[r.y + 1][r.x + r.w - 2] = "p"; } if (Math.random() < 0.5) g[r.y + r.h - 1][r.x + R(r.w)] = "c"; }
		const first = list[0];
		const sp = []; for (let y = first.y; y < first.y + first.h && sp.length < 6; y++) for (let x = first.x; x < first.x + first.w && sp.length < 6; x++) if (g[y][x] === ".") sp.push([x, y]);
		return out(g, sp, {theme: "crypt", light: "dark", floor: "built"});
	}
	/** a clearing in the woods: trees at the edges, brush, rocks */
	function forest (w, h) {
		const g = grid(w, h, ".");
		const cx = w / 2, cy = h / 2;
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
			const d = Math.hypot((x - cx) / (w / 2), (y - cy) / (h / 2));
			const r = Math.random();
			if (d > 0.85 && r < 0.7) g[y][x] = "T";
			else if (d > 0.5 && r < 0.12) g[y][x] = "T";
			else if (r < 0.07) g[y][x] = "x";
			else if (r < 0.085) g[y][x] = "p";
		}
		for (let y = 0; y < h; y++) for (let x = 0; x < 4; x++) if (Math.abs(y - cy) < 3) g[y][x] = ".";
		return out(g, spawnsOf(g), {theme: "outdoor", light: "bright"});
	}
	/** a road across the map, a stream with a wooden bridge */
	function road (w, h) {
		const g = grid(w, h, ".");
		let y = Math.floor(h / 2);
		for (let x = 0; x < w; x++) { g[y][x] = ","; if (g[y + 1]) g[y + 1][x] = ","; if (Math.random() < 0.15) y = Math.max(2, Math.min(h - 3, y + (Math.random() < 0.5 ? -1 : 1))); }
		const sx = Math.floor(w * 0.55);
		for (let yy = 0; yy < h; yy++) { const x = sx + Math.round(Math.sin(yy / 3) * 1.5); for (const X of [x, x + 1]) g[yy][X] = g[yy][X] === "," ? "=" : yy % 7 === 3 ? "W" : "~"; }
		for (let i = 0; i < w * h / 9; i++) { const X = R(w), Y = R(h); if (g[Y][X] === ".") g[Y][X] = Math.random() < 0.6 ? "T" : "x"; }
		return out(g, spawnsOf(g), {theme: "outdoor", light: "bright"});
	}
	window.DTMapGen = {cave, rooms, forest, road, KINDS: {cave: "Cave (generated)", rooms: "Dungeon rooms (generated)", forest: "Forest clearing (generated)", road: "Road and stream (generated)"}};
})();
