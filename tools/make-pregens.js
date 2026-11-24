/* Pre-generated heroes, saved in the format of the "5etools Characters" extension (importable there too). */
"use strict";
const fs = require("fs"); const path = require("path");
const {CS, D, load} = require("../lib/data");
const R = CS.rules;
const item = (name, src = "PHB", equipped = true, qty = 1) => {
	const it = D.items.find(i => i.name.toLowerCase() === name.toLowerCase() && i.source === src);
	if (!it) throw new Error("item " + name);
	return {id: CS.uid(), name: it.name, source: it.source, qty, equipped, attuned: false, snap: R.itemSnapshot(it)};
};
const spells = (list, cls) => list.map(([n, s = "PHB"]) => { const sp = D.spells.find(x => x.name === n && x.source === s); if (!sp) throw new Error(n); return {name: sp.name, source: sp.source, level: sp.level, cls, prepared: true}; });
const HEROES = [
	{file: "brannoc", name: "Brannoc Ironhand", race: {name: "Human", source: "PHB"}, cls: {name: "Fighter", source: "PHB", subclass: {name: "Champion", source: "PHB", shortName: "Champion"}},
		base: {str: 15, dex: 12, con: 14, int: 9, wis: 12, cha: 10}, inv: () => [item("Chain Mail"), item("Longsword"), item("Shield"), item("Handaxe", "PHB", true, 2)], choices: {"cls0:optfeature@FS:F": [{name: "Defense", source: "PHB"}]}},
	{file: "pip", name: "Pip Underbough", race: {name: "Halfling", source: "PHB"}, subrace: {name: "Lightfoot", source: "PHB"}, cls: {name: "Rogue", source: "PHB", subclass: {name: "Thief", source: "PHB", shortName: "Thief"}},
		base: {str: 8, dex: 15, con: 14, int: 12, wis: 12, cha: 13}, inv: () => [item("Leather Armor"), item("Shortsword"), item("Shortbow"), item("Dagger", "PHB", false, 2)]},
	{file: "ilsa", name: "Sister Ilsa", race: {name: "Dwarf", source: "PHB"}, subrace: {name: "Hill", source: "PHB"}, cls: {name: "Cleric", source: "PHB", subclass: {name: "Life Domain", source: "PHB", shortName: "Life"}},
		base: {str: 14, dex: 10, con: 13, int: 8, wis: 15, cha: 12}, inv: () => [item("Chain Mail"), item("Mace"), item("Shield")],
		spells: lvl => spells([["Sacred Flame"], ["Toll the Dead", "XGE"], ["Guidance"], ["Cure Wounds"], ["Healing Word"], ["Guiding Bolt"], ["Bless"], ...(lvl >= 3 ? [["Spiritual Weapon"], ["Hold Person"]] : []), ...(lvl >= 5 ? [["Spirit Guardians"], ["Mass Healing Word"]] : [])], "Cleric")},
	{file: "aelar", name: "Aelar Moonwhisper", race: {name: "Elf", source: "PHB"}, subrace: {name: "High", source: "PHB"}, cls: {name: "Wizard", source: "PHB", subclass: {name: "School of Evocation", source: "PHB", shortName: "Evocation"}},
		base: {str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10}, inv: () => [item("Quarterstaff"), item("Dagger", "PHB", false, 1)],
		spells: lvl => spells([["Fire Bolt"], ["Ray of Frost"], ["Shocking Grasp"], ["Magic Missile"], ["Burning Hands"], ["Thunderwave"], ["Shield"], ["Mage Armor"], ...(lvl >= 3 ? [["Scorching Ray"], ["Shatter"]] : []), ...(lvl >= 5 ? [["Fireball"], ["Lightning Bolt"]] : [])], "Wizard")},
];
(async () => {
	await load();
	for (const lvl of [3, 5]) for (const h of HEROES) {
		const c = R.newChar();
		c.name = h.name; c.race = h.race; if (h.subrace) c.subrace = h.subrace;
		c.base = {...h.base};
		c.classes = [{...h.cls, level: lvl}];
		c.inventory = h.inv();
		c.spells = h.spells ? h.spells(lvl) : [];
		const main = {Fighter: "str", Rogue: "dex", Cleric: "wis", Wizard: "int"}[h.cls.name];
		for (let i = 0; i < 6; i++) {
			const k0 = R.compute(c);
			for (const ch of k0.choices) {
				if (ch.id in c.choices) continue;
				if (ch.kind === "ability" && ch.section === "race") { const j = Math.max(0, ch.options.findIndex(o => /^Standard/.test(o._label || ""))); c.choices[ch.id] = {opt: j, picks: []}; }
				else if (ch.kind === "asi") c.choices[ch.id] = {mode: "asi"};
				else if (ch.kind === "ability") { const slots = R.optionSlots(ch.options[0]); c.choices[ch.id] = {opt: 0, picks: slots.map((sl, n) => n === 0 ? main : ["con", "dex", "wis"].find(a => sl.from.includes(a) && a !== main))}; }
				else if (ch.kind === "optfeature" && (ch.featureType || []).some(t => /^FS/.test(t))) c.choices[ch.id] = [{name: "Defense", source: "PHB"}];
			}
		}
		const k = R.compute(c);
		console.log(`${h.name} L${lvl}: HP ${k.hp.max} AC ${k.ac.value} init ${k.initiative} atk ${k.attacks.map(a => a.name + " " + a.toHit + " " + a.damage).join("; ")}`);
		fs.writeFileSync(path.join(__dirname, "..", "scenarios", "pregens", `${h.file}-${lvl}.json`), JSON.stringify(c, null, 1));
	}
})().catch(e => { console.error(e); process.exit(1); });
