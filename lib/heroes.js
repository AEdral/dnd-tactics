/* Ready-to-play heroes: one per PHB class (with a PHB subclass), buildable at any level 1-5.
 * Used by tools/make-templates.js (the library templates) and tools/playtest.js (the class playtest). */
"use strict";
const {CS, D} = require("./data");
const R = CS.rules;

const item = (name, src = "PHB", equipped = true, qty = 1) => {
	const it = D.items.find(i => i.name.toLowerCase() === name.toLowerCase() && i.source === src);
	if (!it) throw new Error("item " + name);
	return {id: CS.uid(), name: it.name, source: it.source, qty, equipped, attuned: false, snap: R.itemSnapshot(it)};
};
const opt = (...names) => names.map(n => ({name: n, source: "PHB"}));
// [name, minimum hero level]
const S = (...list) => list.map(x => (Array.isArray(x) ? x : [x, 1]));

const CLASSES = [
	{key: "barbarian", name: "Kael Stonefist", race: {name: "Half-Orc", source: "PHB"},
		cls: {name: "Barbarian", source: "PHB", subclass: {name: "Path of the Berserker", source: "PHB", shortName: "Berserker"}},
		base: {str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10}, main: "str",
		inv: () => [item("Greataxe"), item("Handaxe", "PHB", true, 2), item("Javelin", "PHB", false, 4)],
		spells: [], choices: {"cls0:prof>skill": ["athletics", "perception"]},
		notes: "Barbarian (Berserker). Rage as a bonus action on the first turn, then Reckless Attack with the greataxe. From level 3, Frenzy gives an extra attack each turn while raging."},
	{key: "bard", name: "Lirael Songweaver", race: {name: "Halfling", source: "PHB"}, subrace: {name: "Lightfoot", source: "PHB"},
		cls: {name: "Bard", source: "PHB", subclass: {name: "College of Lore", source: "PHB", shortName: "Lore"}},
		base: {str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15}, main: "cha",
		inv: () => [item("Leather Armor"), item("Rapier"), item("Dagger", "PHB", true, 2)],
		spells: S("Vicious Mockery", "Minor Illusion", "Healing Word", "Dissonant Whispers", "Thunderwave", "Faerie Fire", ["Heroism", 2], ["Hold Person", 3], ["Shatter", 3], ["Hypnotic Pattern", 5], ["Mass Healing Word", 5]),
		choices: {"cls0:prof>skill": ["persuasion", "performance", "insight"], "cls0:exp@3": ["persuasion", "performance"], "cls0:prof>tool": ["lute", "flute", "drum"]},
		notes: "Bard (College of Lore). Bardic Inspiration on the fighters (bonus action), Healing Word on the fallen, Cutting Words as a reaction from level 3."},
	{key: "cleric", name: "Sister Maren", race: {name: "Dwarf", source: "PHB"}, subrace: {name: "Hill", source: "PHB"},
		cls: {name: "Cleric", source: "PHB", subclass: {name: "Life Domain", source: "PHB", shortName: "Life"}},
		base: {str: 14, dex: 8, con: 13, int: 10, wis: 15, cha: 12}, main: "wis",
		inv: () => [item("Chain Mail"), item("Shield"), item("Mace"), item("Light Crossbow", "PHB", false)],
		spells: S("Sacred Flame", "Guidance", "Spare the Dying", "Healing Word", "Guiding Bolt", "Shield of Faith", "Cure Wounds", "Bless", ["Spiritual Weapon", 3], ["Aid", 3], ["Lesser Restoration", 3], ["Spirit Guardians", 5], ["Revivify", 5], ["Beacon of Hope", 5]),
		choices: {"cls0:prof>skill": ["medicine", "religion"], "race>tool": ["smith's tools"]},
		notes: "Cleric (Life Domain). Healing spells heal 2 + spell level more (Disciple of Life). Channel Divinity: Preserve Life or Turn Undead."},
	{key: "druid", name: "Thistle Greenbough", race: {name: "Elf", source: "PHB"}, subrace: {name: "Wood", source: "PHB"},
		cls: {name: "Druid", source: "PHB", subclass: {name: "Circle of the Moon", source: "PHB", shortName: "Moon"}},
		base: {str: 10, dex: 14, con: 13, int: 12, wis: 15, cha: 8}, main: "wis",
		inv: () => [item("Leather Armor"), item("Shield"), item("Quarterstaff"), item("Sling", "PHB", false)],
		spells: S("Shillelagh", "Produce Flame", "Healing Word", "Entangle", "Thunderwave", "Cure Wounds", ["Moonbeam", 3], ["Barkskin", 3], ["Flaming Sphere", 3], ["Call Lightning", 5], ["Conjure Animals", 5]),
		choices: {"cls0:prof>skill": ["nature", "perception"]},
		notes: "Druid (Circle of the Moon). Wild Shape as a bonus action into a beast (Brown Bear, Dire Wolf...), heals itself with spell slots while transformed. Moonbeam and Entangle from afar."},
	{key: "fighter", name: "Sir Aldric Vane", race: {name: "Human", source: "PHB"},
		cls: {name: "Fighter", source: "PHB", subclass: {name: "Champion", source: "PHB", shortName: "Champion"}},
		base: {str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10}, main: "str",
		inv: () => [item("Chain Mail"), item("Longsword"), item("Shield"), item("Light Crossbow", "PHB", false)],
		spells: [], choices: {"cls0>opt:Fighting Style": opt("Dueling"), "cls0:prof>skill": ["athletics", "intimidation"]},
		notes: "Fighter (Champion). Longsword and shield, Second Wind and Action Surge; critical hits on 19-20 from level 3."},
	{key: "monk", name: "Kiri Windstep", race: {name: "Human", source: "PHB"},
		cls: {name: "Monk", source: "PHB", subclass: {name: "Way of the Open Hand", source: "PHB", shortName: "Open Hand"}},
		base: {str: 10, dex: 15, con: 13, int: 8, wis: 14, cha: 12}, main: "dex",
		inv: () => [item("Shortsword"), item("Dart", "PHB", true, 10)],
		spells: [], choices: {"cls0:prof>skill": ["acrobatics", "insight"], "cls0:prof>tool": ["flute"]},
		notes: "Monk (Way of the Open Hand). Attack, then Martial Arts or Flurry of Blows (1 ki) as a bonus action; Flurry hits knock enemies prone. Stunning Strike from level 5."},
	{key: "paladin", name: "Seraphine Dawnshield", race: {name: "Human", source: "PHB"},
		cls: {name: "Paladin", source: "PHB", subclass: {name: "Oath of Devotion", source: "PHB", shortName: "Devotion"}},
		base: {str: 15, dex: 8, con: 13, int: 10, wis: 12, cha: 14}, main: "str",
		inv: () => [item("Chain Mail"), item("Longsword"), item("Shield"), item("Javelin", "PHB", true, 4)],
		spells: S(["Bless", 2], ["Cure Wounds", 2], ["Searing Smite", 2], ["Divine Favor", 2], ["Aid", 5], ["Magic Weapon", 5]),
		choices: {"cls0>opt:Fighting Style": opt("Defense"), "cls0:prof>skill": ["athletics", "religion"]},
		notes: "Paladin (Oath of Devotion). Lay on Hands, Divine Smite on a critical hit (or always: set it in On hit), Sacred Weapon with Channel Divinity."},
	{key: "ranger", name: "Oren Thorne", race: {name: "Elf", source: "PHB"}, subrace: {name: "Wood", source: "PHB"},
		cls: {name: "Ranger", source: "PHB", subclass: {name: "Hunter", source: "PHB", shortName: "Hunter"}},
		base: {str: 12, dex: 15, con: 13, int: 8, wis: 14, cha: 10}, main: "dex",
		inv: () => [item("Studded Leather Armor"), item("Longbow"), item("Shortsword", "PHB", true, 2)],
		spells: S(["Hunter's Mark", 2], ["Hail of Thorns", 2], ["Cure Wounds", 3], ["Lightning Arrow", 9], ["Spike Growth", 5]),
		choices: {"cls0>opt:Fighting Style": opt("Archery"), "cls0:prof>skill": ["perception", "stealth", "survival"]},
		notes: "Ranger (Hunter). A longbow archer: Hunter's Mark on the toughest enemy, Colossus Slayer adds 1d8 against wounded ones."},
	{key: "rogue", name: "Sable Quickfingers", race: {name: "Halfling", source: "PHB"}, subrace: {name: "Lightfoot", source: "PHB"},
		cls: {name: "Rogue", source: "PHB", subclass: {name: "Thief", source: "PHB", shortName: "Thief"}},
		base: {str: 8, dex: 15, con: 14, int: 12, wis: 10, cha: 13}, main: "dex",
		inv: () => [item("Leather Armor"), item("Rapier"), item("Shortbow"), item("Dagger", "PHB", true, 2)],
		spells: [], choices: {"cls0:prof>skill": ["stealth", "perception", "acrobatics", "sleight of hand"], "cls0:exp@1": ["stealth", "perception"]},
		notes: "Rogue (Thief). Sneak Attack once per turn with an ally next to the target or with advantage; Cunning Action to Disengage; Uncanny Dodge from level 5."},
	{key: "sorcerer", name: "Ignis Varr", race: {name: "Tiefling", source: "PHB"},
		cls: {name: "Sorcerer", source: "PHB", subclass: {name: "Draconic Bloodline", source: "PHB", shortName: "Draconic"}},
		base: {str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 15}, main: "cha",
		inv: () => [item("Dagger", "PHB", true, 2), item("Light Crossbow", "PHB", false)],
		spells: S("Fire Bolt", "Ray of Frost", "Mage Hand", "Light", "Shield", "Magic Missile", ["Burning Hands", 2], ["Scorching Ray", 3], ["Fireball", 5]),
		choices: {"cls0:prof>skill": ["arcana", "intimidation"], "cls0>opt:Metamagic": opt("Quickened Spell", "Twinned Spell")},
		notes: "Sorcerer (Draconic Bloodline). Fire Bolt and Scorching Ray; Quickened and Twinned Spell with sorcery points; Shield when hit."},
	{key: "warlock", name: "Corvin Ashe", race: {name: "Human", source: "PHB"},
		cls: {name: "Warlock", source: "PHB", subclass: {name: "The Fiend", source: "PHB", shortName: "Fiend"}},
		base: {str: 8, dex: 14, con: 14, int: 12, wis: 10, cha: 15}, main: "cha",
		inv: () => [item("Leather Armor"), item("Dagger", "PHB", true, 2), item("Light Crossbow", "PHB", false)],
		spells: S("Eldritch Blast", "Chill Touch", "Hex", "Armor of Agathys", ["Hellish Rebuke", 2], ["Misty Step", 3], ["Fireball", 5]),
		choices: {"cls0:prof>skill": ["arcana", "deception"], "cls0>opt:Eldritch Invocations": opt("Agonizing Blast", "Devil's Sight", "Repelling Blast"), "cls0>opt:Pact Boon": opt("Pact of the Blade")},
		notes: "Warlock (The Fiend). Hex and Eldritch Blast (Agonizing); temporary hit points when an enemy falls (Dark One's Blessing); Armor of Agathys and Hellish Rebuke."},
	{key: "wizard", name: "Elara Quill", race: {name: "Gnome", source: "PHB"}, subrace: {name: "Rock", source: "PHB"},
		cls: {name: "Wizard", source: "PHB", subclass: {name: "School of Evocation", source: "PHB", shortName: "Evocation"}},
		base: {str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10}, main: "int",
		inv: () => [item("Quarterstaff"), item("Dagger", "PHB", false)],
		spells: S("Fire Bolt", "Ray of Frost", "Mage Hand", "Magic Missile", "Shield", "Mage Armor", "Sleep", "Thunderwave", "Burning Hands", ["Scorching Ray", 3], ["Misty Step", 3], ["Mirror Image", 3], ["Fireball", 5], ["Counterspell", 5]),
		choices: {"cls0:prof>skill": ["arcana", "investigation"]},
		notes: "Wizard (School of Evocation). Sculpt Spells keeps allies safe inside Burning Hands and Fireball; Shield and Mirror Image for defence; Arcane Recovery on a short rest."},
];

/** a hero of the class at a level (5etools Characters format), every choice filled */
function makeHero (h, level, id) {
	const c = R.newChar();
	c.id = id || `tpl-pc-${h.key}-${level}`; c.name = h.name; c.race = h.race; if (h.subrace) c.subrace = h.subrace;
	c.base = {...h.base}; c.classes = [{...h.cls, level}];
	c.inventory = h.inv();
	c.spells = h.spells.filter(([, min]) => min <= level).map(([n]) => {
		const sp = D.spells.find(x => x.name === n && x.source === "PHB"); if (!sp) throw new Error("spell " + n);
		return {name: sp.name, source: sp.source, level: sp.level, cls: h.cls.name, prepared: true};
	});
	c.notes = h.notes;
	Object.assign(c.choices, JSON.parse(JSON.stringify(h.choices)));
	for (let i = 0; i < 6; i++) {
		for (const ch of R.compute(c).choices) {
			if (ch.id in c.choices) continue;
			if (ch.kind === "ability" && ch.section === "race") { const j = Math.max(0, ch.options.findIndex(o => /^Standard/.test(o._label || ""))); c.choices[ch.id] = {opt: j, picks: []}; }
			else if (ch.kind === "asi") c.choices[ch.id] = {mode: "asi"};
			else if (ch.kind === "ability" && /asi@/.test(ch.id)) c.choices[ch.id] = {opt: 0, picks: [h.main]};
			else if (ch.kind === "ability") { const slots = R.optionSlots(ch.options[0]); c.choices[ch.id] = {opt: 0, picks: slots.map((sl, n) => n === 0 ? h.main : ["con", "dex", "wis"].find(a => sl.from.includes(a) && a !== h.main))}; }
		}
	}
	return c;
}

module.exports = {CLASSES, makeHero, item};
