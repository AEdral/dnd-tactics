/* Encounter building with the DMG (2014) rules: XP thresholds per character level, the multiplier for the number of
 * monsters, the difficulty of a fight, and a generator that fills a fight with a theme of creatures for a difficulty
 * and places them on the map away from the heroes. Used by the campaign board (guided "+ Fight", difficulty badges). */
(function () {
	const XP = {"0": 10, "1/8": 25, "1/4": 50, "1/2": 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900, 11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000, 21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000, 28: 120000, 29: 135000, 30: 155000};
	// easy, medium, hard, deadly per character level 1-20
	const TH = [[25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500], [250, 500, 750, 1100], [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400], [600, 1200, 1900, 2800],
		[800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400], [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700]];
	const LEVELS = ["easy", "medium", "hard", "deadly"];
	const MULT = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
	const xpOf = cr => XP[String(cr)] ?? 0;
	const multIndex = n => n <= 1 ? 1 : n === 2 ? 2 : n <= 6 ? 3 : n <= 10 ? 4 : n <= 14 ? 5 : 6;
	/** adjusted XP of a group of monsters for a party of this size (fewer than 3 heroes: one step up; 6 or more: one step down) */
	function adjusted (crs, partySize) {
		const base = crs.reduce((a, c) => a + xpOf(c), 0);
		let i = multIndex(crs.length);
		if (partySize < 3) i++; else if (partySize >= 6) i--;
		return {base, adj: Math.round(base * MULT[Math.max(0, Math.min(MULT.length - 1, i))])};
	}
	const thresholds = levels => levels.reduce((t, l) => TH[Math.max(1, Math.min(20, l)) - 1].map((x, i) => t[i] + x), [0, 0, 0, 0]);
	/** {label, adj, base, th} for monsters (their CRs) against heroes (their levels) */
	function difficulty (crs, levels) {
		if (!crs.length || !levels.length) return null;
		const th = thresholds(levels); const {base, adj} = adjusted(crs, levels.length);
		let label = "trivial"; for (let i = 0; i < 4; i++) if (adj >= th[i]) label = LEVELS[i];
		return {label, adj, base, th};
	}

	/* themes: creatures that belong together (Monster Manual names); the generator keeps those the party can face */
	const THEMES = {
		goblins: {name: "Goblins", list: ["Goblin", "Goblin Boss", "Hobgoblin", "Hobgoblin Captain", "Bugbear", "Bugbear Chief", "Wolf", "Worg"]},
		kobolds: {name: "Kobolds", list: ["Kobold", "Winged Kobold", "Giant Centipede", "Giant Weasel", "Young Red Dragon", "Red Dragon Wyrmling"]},
		orcs: {name: "Orcs and ogres", list: ["Orc", "Orog", "Orc Eye of Gruumsh", "Orc War Chief", "Ogre", "Half-Ogre"]},
		undead: {name: "Undead", list: ["Skeleton", "Zombie", "Ghoul", "Ghast", "Shadow", "Wight", "Specter", "Wraith", "Ogre Zombie", "Minotaur Skeleton", "Mummy", "Vampire Spawn"]},
		bandits: {name: "Bandits", list: ["Bandit", "Thug", "Scout", "Bandit Captain", "Veteran", "Spy", "Gladiator", "Mastiff"]},
		cultists: {name: "Cultists", list: ["Cultist", "Cult Fanatic", "Acolyte", "Priest", "Mage", "Imp", "Quasit"]},
		beasts: {name: "Wild beasts", list: ["Wolf", "Dire Wolf", "Brown Bear", "Giant Spider", "Giant Boar", "Panther", "Giant Hyena", "Owlbear", "Winter Wolf", "Giant Wolf Spider"]},
		gnolls: {name: "Gnolls", list: ["Gnoll", "Gnoll Pack Lord", "Gnoll Fang of Yeenoghu", "Hyena", "Giant Hyena"]},
		aquatic: {name: "Lizardfolk and sahuagin", list: ["Lizardfolk", "Lizardfolk Shaman", "Sahuagin", "Sahuagin Priestess", "Sahuagin Baron", "Merrow", "Crocodile", "Giant Frog"]},
		giants: {name: "Giants and trolls", list: ["Ogre", "Hill Giant", "Troll", "Ettin", "Stone Giant", "Frost Giant"]},
		fiends: {name: "Fiends", list: ["Imp", "Quasit", "Hell Hound", "Bearded Devil", "Barbed Devil", "Vrock", "Hezrou", "Shadow Demon"]},
		dragons: {name: "A dragon", list: ["Red Dragon Wyrmling", "Black Dragon Wyrmling", "White Dragon Wyrmling", "Young Black Dragon", "Young White Dragon", "Young Green Dragon", "Young Red Dragon", "Kobold"]},
		any: {name: "Anything", list: null},
	};

	/** a group of creatures for a difficulty: the strongest one first, then companions, as close as possible to the budget */
	function generate (bestiary, levels, diff, theme) {
		const th = thresholds(levels); const di = LEVELS.indexOf(diff); const target = th[di]; const ceil = di < 3 ? th[di + 1] - 1 : th[3] * 1.4;
		const maxLvl = Math.max(...levels);
		const T = THEMES[theme] || THEMES.any;
		let pool = T.list ? T.list.map(n => bestiary.find(m => m.name === n && m.source === "MM") || bestiary.find(m => m.name === n)).filter(Boolean)
			: bestiary.filter(m => m.source === "MM" && !["swarm"].includes(m.type));
		pool = pool.filter(m => m.crn <= Math.max(1, maxLvl + 2) && xpOf(m.cr) > 0 && xpOf(m.cr) <= target * 1.2);
		if (!pool.length) return [];
		let best = null;
		for (let tries = 0; tries < 300; tries++) {
			const group = [];
			// a leader in the upper half of the theme
			const big = pool.filter(m => xpOf(m.cr) <= target * (0.35 + Math.random() * 0.4));
			if (big.length) group.push(big.sort((a, b) => b.crn - a.crn)[Math.floor(Math.random() * Math.min(2, big.length))]);
			for (let k = 0; k < 10; k++) {
				const pick = pool.filter(m => !group.length || m.crn <= group[0].crn);
				const m = pick[Math.floor(Math.random() * pick.length)]; if (!m) break;
				const next = adjusted([...group, m].map(x => x.cr), levels.length).adj;
				if (next > ceil || group.length >= 8) break;
				group.push(m);
				if (next >= target && Math.random() < 0.5) break;
			}
			const a = adjusted(group.map(x => x.cr), levels.length).adj;
			const score = a >= target && a <= ceil ? Math.abs(a - (target + ceil) / 2) * 0.2 : Math.abs(a - target) + 1000;
			if (group.length && (!best || score < best.score)) best = {group, score};
		}
		return (best?.group || []).sort((a, b) => b.crn - a.crn);
	}

	const SZ = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};
	const BLOCK = new Set(["#", "p", "T", "W"]);
	/** places creatures on the map: as far as possible from the heroes' starting squares, not on each other */
	function place (map, monsters) {
		const used = new Set(); const out = [];
		const spawns = map.partySpawns?.length ? map.partySpawns : [[1, 1]];
		const cx = spawns.reduce((a, s) => a + s[0], 0) / spawns.length; const cy = spawns.reduce((a, s) => a + s[1], 0) / spawns.length;
		const free = (x0, y0, n) => { for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) if (x < 0 || y < 0 || x >= map.w || y >= map.h || BLOCK.has(map.tiles[y][x]) || used.has(`${x},${y}`) || spawns.some(s => s[0] === x && s[1] === y)) return false; return true; };
		// the far side of the map, with some spread: the leader in the back, the others in front of it
		const far = Math.hypot(map.w, map.h);
		monsters.forEach((m, i) => {
			const n = SZ[m.size] || 1; let best = null;
			const want = i === 0 ? 0.85 : 0.55 + Math.random() * 0.25;
			for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
				if (!free(x, y, n)) continue;
				const d = Math.hypot(x - cx, y - cy) / far;
				const near = out.reduce((a, o) => Math.min(a, Math.hypot(o.x - x, o.y - y)), 99);
				const score = Math.abs(d - want) + (near < 2 ? 0.5 : 0) + Math.random() * 0.08;
				if (!best || score < best.s) best = {x, y, s: score};
			}
			if (!best) return;
			for (let y = best.y; y < best.y + n; y++) for (let x = best.x; x < best.x + n; x++) used.add(`${x},${y}`);
			out.push({monster: m.name, source: m.source, size: m.size, x: best.x, y: best.y, side: "enemy"});
		});
		return out;
	}

	window.DTEnc = {XP, xpOf, difficulty, generate, place, THEMES, LEVELS, thresholds};
})();
