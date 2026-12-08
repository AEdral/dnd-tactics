/* Campaign templates and ready-to-play heroes for the library (./examples, copied into ./library by the server):
 * - 12 heroes of level 3, one per PHB class (tools/heroes.js);
 * - "The Kobold Warren": 3 fights for 4 heroes of level 1 (its own party of level 1);
 * - "Arena of Trials": 3 fights for 4 heroes of level 3, a showcase of the class features;
 * - "The Sunken Temple": 3 fights for 4 heroes of level 5 (its own party of level 5), a young black dragon at the end.
 * Run: DATA_DIR=... node tools/make-templates.js */
"use strict";
const fs = require("fs"); const path = require("path");
const {load} = require("../lib/data");
const {CLASSES, makeHero} = require("../lib/heroes");
const OUT = path.join(__dirname, "..", "examples");
const T = Date.UTC(2026, 11, 8);
const hero = key => CLASSES.find(c => c.key === key);

/* ---------------- maps ---------------- */
// . floor  , dirt  = wood  # wall  D door  ~ shallow water  W deep water  r rubble  x brush  s stairs  T tree  p pillar  c crate/low wall
const MAPS = [
	{id: "tpl-map-warren", name: "Template — Kobold warren", theme: "crypt", light: "dark", tiles: [
		"############################",
		"#####....#######.....#######",
		"###.......#####.......######",
		"##....r....###....p....#####",
		"#.........,,,,,,.........###",
		"#....p....,....,..........##",
		"##........,....,....rr....##",
		"###.......,,,,,,..........##",
		"####....................####",
		"###...........x.......######",
		"##......p..........c..######",
		"#..........###.........#####",
		"#.........#####.........####",
		"##.......#######.......#####",
		"###.....#########.....######",
		"############################",
	], partySpawns: [[2, 11], [3, 11], [2, 12], [3, 12], [4, 12], [3, 13]]},
	{id: "tpl-map-arena", name: "Template — Arena of Trials", theme: "outdoor", light: "bright", tiles: [
		"##########################",
		"#,,,,,,,,,,,,,,,,,,,,,,,,#",
		"#,,p,,,,,,,,,,,,,,,,,,p,,#",
		"#,,,,,,,,,c,,,,c,,,,,,,,,#",
		"#,,,,,,,,,,,,,,,,,,,,,,,,#",
		"#,,,,,p,,,,,,,,,,,,p,,,,,#",
		"#,,,,,,,,,,,rr,,,,,,,,,,,#",
		"#,,,,,,,,,,,rr,,,,,,,,,,,#",
		"#,,,,,p,,,,,,,,,,,,p,,,,,#",
		"#,,,,,,,,,,,,,,,,,,,,,,,,#",
		"#,,,,,,,,,c,,,,c,,,,,,,,,#",
		"#,,p,,,,,,,,,,,,,,,,,,p,,#",
		"#,,,,,,,,,,,,,,,,,,,,,,,,#",
		"##########################",
	], partySpawns: [[2, 6], [2, 7], [3, 6], [3, 7], [2, 5], [2, 8]]},
	{id: "tpl-map-temple", name: "Template — Sunken temple", theme: "crypt", light: "dark", tiles: [
		"##############################",
		"#######..........#############",
		"######....p..p....####WWWWW###",
		"#####..............##WWWWWWW##",
		"####....~~~~~~.....##WWWWWWW##",
		"###....~~WWWW~~.......~~WWWW##",
		"##.....~WWWWWW~........~~~~###",
		"#......~~WWWW~~.....p.......##",
		"#.......~~~~~~..............##",
		"#..p.................rr.....##",
		"#.........s..........rr...p.##",
		"##.......sss................##",
		"###.......s.......p......#####",
		"####...............~~~..######",
		"#####.............~~~~~#######",
		"##############################",
	], partySpawns: [[2, 9], [2, 10], [3, 10], [2, 8], [3, 8], [4, 9]]},
];

/* ---------------- campaigns ---------------- */
const SZ = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};
const CAMPAIGNS = [
	{id: "tpl-campaign-warren", name: "Template — The Kobold Warren", level: 1,
		description: "A first adventure for 4 heroes of level 1 (fighter, cleric, rogue, wizard): kobolds have dug into the mill's cellar. Three short fights in their warren.",
		party: [["fighter", 1], ["cleric", 1], ["rogue", 1], ["wizard", 1]],
		npcs: [{id: "tpl-npc-snagtooth", name: "Chief Snagtooth", monster: "Winged Kobold", source: "MM", size: "S", side: "enemy", token: null, notes: "The kobolds' chief: drops rocks from above and flees when the last of his guards falls."}],
		levelNames: {1: "The tunnels", 2: "The nest", 3: "Snagtooth's hall"},
		fights: [
			{id: "tpl-warren-1", level: 1, name: "The tunnels", mapId: "tpl-map-warren", light: "map", description: "Four kobolds guard the tunnel (medium: 200 XP).", enemies: [
				{monster: "Kobold", source: "MM", x: 15, y: 5}, {monster: "Kobold", source: "MM", x: 16, y: 7}, {monster: "Kobold", source: "MM", x: 18, y: 4}, {monster: "Kobold", source: "MM", x: 19, y: 8}]},
			{id: "tpl-warren-2", level: 2, name: "The nest", mapId: "tpl-map-warren", light: "map", description: "Giant rats breed among the kobolds' rubbish (hard: 250 XP).", enemies: [
				{monster: "Giant Rat", source: "MM", x: 12, y: 5}, {monster: "Giant Rat", source: "MM", x: 13, y: 6}, {monster: "Giant Rat", source: "MM", x: 12, y: 7},
				{monster: "Kobold", source: "MM", x: 22, y: 6}, {monster: "Kobold", source: "MM", x: 21, y: 9}]},
			{id: "tpl-warren-3", level: 3, name: "Snagtooth's hall", mapId: "tpl-map-warren", light: "map", description: "The chief, his guards and their pet centipede (hard: 350 XP). Take a short rest before.", enemies: [
				{npc: "tpl-npc-snagtooth", x: 22, y: 3}, {monster: "Kobold", source: "MM", x: 18, y: 6}, {monster: "Kobold", source: "MM", x: 19, y: 9}, {monster: "Kobold", source: "MM", x: 16, y: 10},
				{monster: "Giant Centipede", source: "MM", x: 14, y: 8}]},
		]},
	{id: "tpl-campaign-arena", name: "Template — Arena of Trials", level: 3,
		description: "Three trials for 4 heroes of level 3: a showcase of the class features (Rage, Martial Arts and Ki, Wild Shape, Bardic Inspiration). Swap the party for any heroes of level 3.",
		party: [["barbarian", 3], ["monk", 3], ["druid", 3], ["bard", 3]],
		npcs: [{id: "tpl-npc-champion", name: "The Arena Champion", monster: "Veteran", source: "MM", size: "M", side: "enemy", token: null, notes: "A veteran gladiator, the crowd's favourite. Saves the final trial for himself; yields when bloodied if the heroes fought fairly."}],
		levelNames: {1: "First trial", 2: "Second trial", 3: "The champion"},
		fights: [
			{id: "tpl-arena-1", level: 1, name: "The goblin pack", mapId: "tpl-map-arena", light: "map", description: "A goblin boss and his raiders (medium: 600 XP).", enemies: [
				{monster: "Goblin Boss", source: "MM", x: 21, y: 6}, {monster: "Goblin", source: "MM", x: 18, y: 4}, {monster: "Goblin", source: "MM", x: 18, y: 9}, {monster: "Goblin", source: "MM", x: 20, y: 3},
				{monster: "Goblin", source: "MM", x: 20, y: 10}]},
			{id: "tpl-arena-2", level: 2, name: "The bone gate", mapId: "tpl-map-arena", light: "map", description: "The dead walk out of the gate (hard: 900 XP): Turn Undead works well here.", enemies: [
				{monster: "Skeleton", source: "MM", x: 19, y: 4}, {monster: "Skeleton", source: "MM", x: 19, y: 9}, {monster: "Skeleton", source: "MM", x: 21, y: 6},
				{monster: "Zombie", source: "MM", x: 17, y: 6}, {monster: "Zombie", source: "MM", x: 17, y: 8}, {monster: "Ghoul", source: "MM", x: 22, y: 8}]},
			{id: "tpl-arena-3", level: 3, name: "The champion", mapId: "tpl-map-arena", light: "map", description: "The champion of the arena and his orc sparring partner (hard: 1200 XP).", enemies: [
				{npc: "tpl-npc-champion", x: 21, y: 6}, {monster: "Orc", source: "MM", x: 18, y: 4}]},
		]},
	{id: "tpl-campaign-temple", name: "Template — The Sunken Temple", level: 5,
		description: "For 4 heroes of level 5 (paladin, ranger, sorcerer, warlock): a flooded temple of a sea god, sahuagin raiders, the hungry dead, and a young black dragon in the deep pool.",
		party: [["paladin", 5], ["ranger", 5], ["sorcerer", 5], ["warlock", 5]],
		npcs: [
			{id: "tpl-npc-priestess", name: "Priestess Shaal", monster: "Sahuagin Priestess", source: "MM", size: "M", side: "enemy", token: null, notes: "Leads the raiders; offers the heroes to the dragon if she is captured."},
			{id: "tpl-npc-dragon", name: "Vithrax the Drowned", monster: "Young Black Dragon", source: "MM", size: "L", side: "enemy", token: null, notes: "Lairs in the deep pool. Breathes acid on the first round, then fights from the water."},
		],
		levelNames: {1: "The flooded nave", 2: "The crypt below", 3: "The dragon's pool"},
		fights: [
			{id: "tpl-temple-1", level: 1, name: "The flooded nave", mapId: "tpl-map-temple", light: "map", description: "Sahuagin raiders and their priestess (hard: 2600 XP).", enemies: [
				{monster: "Sahuagin", source: "MM", x: 12, y: 3}, {monster: "Sahuagin", source: "MM", x: 24, y: 11},
				{npc: "tpl-npc-priestess", x: 20, y: 7}, {monster: "Sahuagin", source: "MM", x: 16, y: 5}, {monster: "Sahuagin", source: "MM", x: 17, y: 9}, {monster: "Sahuagin", source: "MM", x: 22, y: 9},
				{monster: "Sahuagin", source: "MM", x: 14, y: 11}]},
			{id: "tpl-temple-2", level: 2, name: "The crypt below", mapId: "tpl-map-temple", light: "map", description: "Ghouls led by two ghasts (deadly: 4000 XP). Take a short rest after.", enemies: [
				{monster: "Ghast", source: "MM", x: 12, y: 4},
				{monster: "Ghast", source: "MM", x: 20, y: 9}, {monster: "Ghoul", source: "MM", x: 16, y: 6}, {monster: "Ghoul", source: "MM", x: 17, y: 11}, {monster: "Ghoul", source: "MM", x: 22, y: 6},
				{monster: "Ghoul", source: "MM", x: 14, y: 9}]},
			{id: "tpl-temple-3", level: 3, name: "The dragon's pool", mapId: "tpl-map-temple", light: "map", description: "Vithrax the young black dragon (hard: 2900 XP).", enemies: [
				{npc: "tpl-npc-dragon", x: 21, y: 6}]},
		]},
];

/* placements are checked like the editors do: inside the map, on walkable squares, not on each other */
const BLOCK = new Set(["#", "p", "T", "W"]);
function check (m, f, npcs) {
	const used = [];
	for (const e of f.enemies) {
		const npc = e.npc && npcs.find(n => n.id === e.npc);
		const name = npc ? npc.monster : e.monster;
		const n = SZ[npc?.size || e.size || "M"] || 1;
		const ok = (x0, y0) => { for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) if (x < 0 || y < 0 || x >= m.w || y >= m.h || BLOCK.has(m.tiles[y][x]) || used.includes(`${x},${y}`) || m.partySpawns.some(([a, b]) => a === x && b === y)) return false; return true; };
		if (!ok(e.x, e.y)) {
			let best = null;
			for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (ok(x, y)) { const d = Math.hypot(x - e.x, y - e.y); if (!best || d < best.d) best = {x, y, d}; }
			console.log(`  ${f.name}: ${name} moved from ${e.x},${e.y} to ${best.x},${best.y}`);
			e.x = best.x; e.y = best.y;
		}
		for (let y = e.y; y < e.y + n; y++) for (let x = e.x; x < e.x + n; x++) used.push(`${x},${y}`);
		if (npc) { e.monster = npc.monster; e.source = npc.source; e.size = npc.size; e.side = e.side || npc.side; }
		e.side = e.side || "enemy";
	}
	for (const [x, y] of m.partySpawns) if (BLOCK.has(m.tiles[y][x])) throw new Error(`${m.name}: party start ${x},${y} on a wall`);
}

(async () => {
	await load();
	for (const d of ["characters", "maps", "dungeons"]) fs.mkdirSync(path.join(OUT, d), {recursive: true});
	// the roster: every class at level 3
	for (const h of CLASSES) {
		const c = makeHero(h, 3, `tpl-pc-${h.key}`);
		fs.writeFileSync(path.join(OUT, "characters", `${c.id}.json`), JSON.stringify({...c, updatedAt: T}, null, 1));
	}
	for (const m of MAPS) {
		m.h = m.tiles.length; m.w = m.tiles[0].length;
		m.tiles.forEach((r, i) => { if (r.length !== m.w) throw new Error(`${m.name}: row ${i} is ${r.length} wide, not ${m.w}`); });
		m.props = []; m.updatedAt = T;
		fs.writeFileSync(path.join(OUT, "maps", `${m.id}.json`), JSON.stringify(m, null, 1));
	}
	for (const cp of CAMPAIGNS) {
		for (const f of cp.fights) check(MAPS.find(m => m.id === f.mapId), f, cp.npcs);
		// the campaign's own party (heroes of its level); the level-3 arena uses the roster
		const party = cp.party.map(([key, lvl]) => {
			if (lvl === 3) return `tpl-pc-${key}`;
			const c = makeHero(hero(key), lvl, `tpl-pc-${key}-l${lvl}`);
			fs.writeFileSync(path.join(OUT, "characters", `${c.id}.json`), JSON.stringify({...c, updatedAt: T}, null, 1));
			return c.id;
		});
		const dg = {id: cp.id, name: cp.name, description: cp.description, party, npcs: cp.npcs, fights: cp.fights, status: {}, done: [], updatedAt: T,
			levels: Math.max(...cp.fights.map(f => f.level)), levelNames: cp.levelNames, template: true};
		fs.writeFileSync(path.join(OUT, "dungeons", `${dg.id}.json`), JSON.stringify(dg, null, 1));
		console.log(`${cp.name}: party ${party.join(", ")}`);
	}
	console.log("templates written to", OUT);
})().catch(e => { console.error(e); process.exit(1); });
