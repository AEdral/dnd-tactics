/* Example library: 4 heroes (5etools Characters format), 3 maps, a campaign with 3 fights and an NPC folder.
 * Writes ./examples/{characters,maps,dungeons}/*.json, which the server copies into ./library the first time
 * (and again with "Restore the examples" on the DM home). Run: node tools/make-examples.js */
"use strict";
const fs = require("fs"); const path = require("path");
const {CS, D, load} = require("../lib/data");
const R = CS.rules;
const OUT = path.join(__dirname, "..", "examples");

/* ---------------- heroes (level 3) ---------------- */
const item = (name, src = "PHB", equipped = true, qty = 1) => {
	const it = D.items.find(i => i.name.toLowerCase() === name.toLowerCase() && i.source === src);
	if (!it) throw new Error("item " + name);
	return {id: CS.uid(), name: it.name, source: it.source, qty, equipped, attuned: false, snap: R.itemSnapshot(it)};
};
const spells = (list, cls) => list.map(([n, s = "PHB"]) => {
	const sp = D.spells.find(x => x.name === n && x.source === s); if (!sp) throw new Error("spell " + n);
	return {name: sp.name, source: sp.source, level: sp.level, cls, prepared: true};
});
const opt = (...names) => names.map(n => ({name: n, source: "PHB"}));
const HEROES = [
	{id: "ex-pc-thorin", name: "Thorin Ashbeard", race: {name: "Dwarf", source: "PHB"}, subrace: {name: "Mountain", source: "PHB"},
		cls: {name: "Paladin", source: "PHB", subclass: {name: "Oath of Devotion", source: "PHB", shortName: "Devotion"}},
		base: {str: 15, dex: 10, con: 14, int: 8, wis: 12, cha: 13}, main: "str",
		inv: () => [item("Chain Mail"), item("Longsword"), item("Shield"), item("Javelin", "PHB", true, 3)],
		spells: () => spells([["Bless"], ["Cure Wounds"], ["Shield of Faith"], ["Thunderous Smite"]], "Paladin"),
		choices: {"cls0>opt:Fighting Style": opt("Defense"), "cls0:prof>skill": ["athletics", "religion"], "race>tool": ["smith's tools"]},
		notes: "Example hero: a sturdy front-liner. Stands between the enemies and the others, heals with Lay on Hands and Cure Wounds."},
	{id: "ex-pc-lyra", name: "Lyra Swiftarrow", race: {name: "Elf", source: "PHB"}, subrace: {name: "Wood", source: "PHB"},
		cls: {name: "Ranger", source: "PHB", subclass: {name: "Hunter", source: "PHB", shortName: "Hunter"}},
		base: {str: 10, dex: 15, con: 13, int: 8, wis: 14, cha: 12}, main: "dex",
		inv: () => [item("Studded Leather Armor"), item("Longbow"), item("Shortsword", "PHB", true, 2)],
		spells: () => spells([["Hunter's Mark"], ["Cure Wounds"], ["Fog Cloud"]], "Ranger"),
		choices: {"cls0>opt:Fighting Style": opt("Archery"), "cls0:prof>skill": ["perception", "stealth", "survival"]},
		notes: "Example hero: an archer. Keeps her distance, uses Hunter's Mark on the strongest foe."},
	{id: "ex-pc-vex", name: "Mordai Vex", race: {name: "Tiefling", source: "PHB"},
		cls: {name: "Warlock", source: "PHB", subclass: {name: "The Fiend", source: "PHB", shortName: "Fiend"}},
		base: {str: 8, dex: 14, con: 14, int: 12, wis: 10, cha: 15}, main: "cha",
		inv: () => [item("Leather Armor"), item("Light Crossbow"), item("Dagger", "PHB", true, 2)],
		spells: () => spells([["Eldritch Blast"], ["Minor Illusion"], ["Hex"], ["Armor of Agathys"], ["Hellish Rebuke"], ["Misty Step"]], "Warlock"),
		choices: {"cls0>opt:Eldritch Invocations": opt("Agonizing Blast", "Repelling Blast"), "cls0>opt:Pact Boon": opt("Pact of the Tome"), "cls0:prof>skill": ["arcana", "deception"],
			"cls0>opt:Pact Boon>pact of the tome|phb>spell0": ["Guidance|PHB", "Sacred Flame|PHB", "Thaumaturgy|PHB"]},
		notes: "Example hero: a blaster. Eldritch Blast with Agonizing and Repelling Blast every turn, Hex on a tough target."},
	{id: "ex-pc-wren", name: "Wren Tumblefoot", race: {name: "Gnome", source: "PHB"}, subrace: {name: "Forest", source: "PHB"},
		cls: {name: "Bard", source: "PHB", subclass: {name: "College of Lore", source: "PHB", shortName: "Lore"}},
		base: {str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 15}, main: "cha",
		inv: () => [item("Leather Armor"), item("Rapier"), item("Dagger", "PHB", false, 1)],
		spells: () => spells([["Vicious Mockery"], ["Minor Illusion"], ["Healing Word"], ["Dissonant Whispers"], ["Faerie Fire"], ["Sleep"], ["Hold Person"], ["Shatter"]], "Bard"),
		choices: {"cls0:prof>skill": ["persuasion", "performance", "insight"], "cls0:exp@3": ["persuasion", "performance"], "cls0:prof>tool": ["lute", "flute", "drum"]},
		notes: "Example hero: the support. Healing Word on fallen friends, Faerie Fire and Hold Person on enemies, Cutting Words."},
];
function makeHero (h) {
	const c = R.newChar();
	c.id = h.id; c.name = h.name; c.race = h.race; if (h.subrace) c.subrace = h.subrace;
	c.base = {...h.base}; c.classes = [{...h.cls, level: 3}];
	c.inventory = h.inv(); c.spells = h.spells(); c.notes = h.notes;
	Object.assign(c.choices, h.choices);
	for (let i = 0; i < 6; i++) {
		for (const ch of R.compute(c).choices) {
			if (ch.id in c.choices) continue;
			if (ch.kind === "ability" && ch.section === "race") { const j = Math.max(0, ch.options.findIndex(o => /^Standard/.test(o._label || ""))); c.choices[ch.id] = {opt: j, picks: []}; }
			else if (ch.kind === "ability") { const slots = R.optionSlots(ch.options[0]); c.choices[ch.id] = {opt: 0, picks: slots.map((sl, n) => n === 0 ? h.main : ["con", "dex", "wis"].find(a => sl.from.includes(a) && a !== h.main))}; }
		}
	}
	const k = R.compute(c);
	console.log(`${c.name}: ${k.classes?.map?.(x => x.cls?.name).join("/") || ""} HP ${k.hp.max} AC ${k.ac.value} · ${k.attacks.map(a => `${a.name} ${a.toHit} ${a.damage}`).join("; ")} · open choices: ${k.choices.filter(x => !(x.id in c.choices)).map(x => x.id).join(", ") || "none"}`);
	return c;
}

/* ---------------- maps ---------------- */
// . floor  , dirt  = wood  # wall  D door  ~ shallow water  W deep water  r rubble  x brush  s stairs  T tree  p pillar/boulder  c crate/coffin/low wall
const MAPS = [
	{id: "ex-map-cave", name: "Example — Goblin cave", theme: "crypt", light: "dark", tiles: [
		"##############################",
		"#####......######....#########",
		"###.........####......########",
		"##....p......,,........r..####",
		"#............,,..........~~###",
		"#...rr.......,,.....p....~~~##",
		"##...........,,..........~~~##",
		"###....c.....,,..........~~###",
		"####.........,,,.............#",
		"###....p.......,,.....r......#",
		"##.............,,.....rr.....#",
		"#........s......,,...........#",
		"#.......ss.......,,....p....##",
		"##..............,,.........###",
		"###....c.......,,....c....####",
		"####..........,,.........#####",
		"######.......,,.......########",
		"##############################"],
		partySpawns: [[4, 9], [4, 10], [5, 10], [3, 11], [4, 11], [5, 11]]},
	{id: "ex-map-road", name: "Example — Forest road", theme: "outdoor", light: "bright", tiles: [
		"TT..xx....T.......~~.....TT...TT",
		"T....x.........T..~~....T....xTT",
		"..........TT......W~.......x...T",
		"....T.....T.......W~...........T",
		",,,,,,,,,..........~~..T......xT",
		".......,,,,,,.......~~.........T",
		"..x.........,,,,,,,,==,,,,......",
		"..xx..T...........~~==..,,,,,,,,",
		"......T....c......~~.........,,,",
		"...........c.......~~...p......T",
		"..T.................~~.........T",
		".....p...............~~....T...T",
		"..........T..TT......~~...TT...T",
		"T...x....T...T........~~......TT",
		"TT..xx.........x......~~.....TTT",
		"TTT...........xx.......~~...TTTT"],
		partySpawns: [[1, 4], [2, 4], [3, 4], [1, 5], [2, 5], [3, 5]]},
	{id: "ex-map-chapel", name: "Example — Ruined chapel", theme: "crypt", light: "dark", tiles: [
		"########################",
		"#######..........#######",
		"#######...cccc...#######",
		"#######..........#######",
		"######p..........p######",
		"#####======..======#####",
		"#####=cc=cc==cc=cc=#####",
		"#####==============#####",
		"#####=cc=cc==cc=cc=#####",
		"#####==============#####",
		"#####p=cc=cc=cc=cc=p####",
		"#####======rr======#####",
		"##########.rr.##########",
		"#....#............#....#",
		"#.r..D............D..c.#",
		"#....#....ss......#....#",
		"######....ss......######",
		"########################"],
		partySpawns: [[9, 15], [10, 15], [12, 15], [13, 15], [9, 16], [13, 16]]},
];

/* ---------------- campaign ---------------- */
const NPCS = [
	{id: "ex-npc-grik", name: "Grik the Boss", monster: "Goblin Boss", source: "MM", size: "S", side: "enemy", token: null, notes: "Leader of the cave goblins. Hides behind his wolves; flees at half hit points."},
	{id: "ex-npc-vex", name: "Captain Vex", monster: "Bandit Captain", source: "MM", size: "M", side: "enemy", token: null, notes: "Pays the goblins for the travellers they capture. Can be persuaded to surrender."},
	{id: "ex-npc-priest", name: "The Bone Priest", monster: "Cult Fanatic", source: "MM", size: "M", side: "enemy", token: null, notes: "Raises the dead of the old chapel. The final enemy."},
	{id: "ex-npc-hermit", name: "Old Hask", monster: "Commoner", source: "MM", size: "M", side: "neutral", token: null, notes: "A hermit caught in the middle of the ambush on the road: neutral, he only wants to hide."},
];
const SZ = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};
// difficulty for 4 heroes of level 3 (DMG 2014: medium 600 XP, hard 900, deadly 1600, adjusted for the number of monsters)
const FIGHTS = [
	{id: "ex-fight-1", level: 1, name: "The cave mouth", mapId: "ex-map-cave", light: "map", description: "Goblins and their wolf guard the way in (medium: 700 XP).", enemies: [
		{npc: "ex-npc-grik", x: 23, y: 11}, {monster: "Goblin", source: "MM", x: 20, y: 9}, {monster: "Goblin", source: "MM", x: 19, y: 13},
		{monster: "Wolf", source: "MM", x: 17, y: 7}]},
	{id: "ex-fight-2", level: 2, name: "Ambush on the road", mapId: "ex-map-road", light: "map", description: "Captain Vex's bandits wait at the bridge (hard: 1050 XP); old Hask hides nearby.", enemies: [
		{npc: "ex-npc-vex", x: 24, y: 7}, {monster: "Bandit", source: "MM", x: 22, y: 5}, {monster: "Bandit", source: "MM", x: 22, y: 9}, {monster: "Bandit", source: "MM", x: 26, y: 6},
		{npc: "ex-npc-hermit", x: 12, y: 9, side: "neutral"}]},
	// level 2 has two ways to the chapel: the road (the bandits) or the woods (the wolves); play one, or both
	{id: "ex-fight-2b", level: 2, name: "Wolves in the woods", mapId: "ex-map-road", light: "map", description: "The shortcut through the woods: a dire wolf and its pack (medium: 700 XP).", enemies: [
		{monster: "Dire Wolf", source: "MM", size: "L", x: 20, y: 12}, {monster: "Wolf", source: "MM", x: 17, y: 9}, {monster: "Wolf", source: "MM", x: 24, y: 9}, {monster: "Wolf", source: "MM", x: 15, y: 13}]},
	{id: "ex-fight-3", level: 3, name: "The Bone Priest", mapId: "ex-map-chapel", light: "map", description: "The dead rise in the old chapel (hard: 1300 XP). Take a short rest before.", enemies: [
		{npc: "ex-npc-priest", x: 11, y: 3}, {monster: "Skeleton", source: "MM", x: 8, y: 4}, {monster: "Skeleton", source: "MM", x: 15, y: 4},
		{monster: "Zombie", source: "MM", x: 9, y: 7}, {monster: "Zombie", source: "MM", x: 14, y: 7}]},
];

/* placements are checked like the editors do: inside the map, on walkable squares, not on each other */
const BLOCK = new Set(["#", "p", "T", "W"]);
function check (m, f) {
	const used = [];
	for (const e of f.enemies) {
		const npc = e.npc && NPCS.find(n => n.id === e.npc);
		const name = npc ? npc.monster : e.monster;
		const n = SZ[npc?.size || e.size || "M"] || 1;
		const ok = (x0, y0) => { for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) if (x < 0 || y < 0 || x >= m.w || y >= m.h || BLOCK.has(m.tiles[y][x]) || used.includes(`${x},${y}`) || m.partySpawns.some(([a, b]) => a === x && b === y)) return false; return true; };
		if (!ok(e.x, e.y)) {
			// the nearest free square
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
	const t = Date.UTC(2026, 10, 26);
	const heroes = HEROES.map(makeHero);
	for (const c of heroes) fs.writeFileSync(path.join(OUT, "characters", `${c.id}.json`), JSON.stringify({...c, updatedAt: t}, null, 1));
	for (const m of MAPS) {
		m.h = m.tiles.length; m.w = m.tiles[0].length;
		m.tiles.forEach((r, i) => { if (r.length !== m.w) throw new Error(`${m.name}: row ${i} is ${r.length} wide, not ${m.w}`); });
		m.props = []; m.updatedAt = t;
		fs.writeFileSync(path.join(OUT, "maps", `${m.id}.json`), JSON.stringify(m, null, 1));
	}
	for (const f of FIGHTS) check(MAPS.find(m => m.id === f.mapId), f);
	const dg = {id: "ex-campaign", name: "Example — Shadows over Millbrook", description: "A short adventure for 4 heroes of level 3: a goblin cave, an ambush on the road, a haunted chapel.",
		party: heroes.map(c => c.id), npcs: NPCS, fights: FIGHTS, status: {}, done: [], updatedAt: t,
		levels: 3, levelNames: {1: "The goblin cave", 2: "Two ways to the chapel", 3: "The haunted chapel"}};
	fs.writeFileSync(path.join(OUT, "dungeons", `${dg.id}.json`), JSON.stringify(dg, null, 1));
	console.log("examples written to", OUT);
})().catch(e => { console.error(e); process.exit(1); });
