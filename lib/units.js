/* Combatants ("units") built from 5etools data: monsters from statblocks, PCs from characters of the
 * "5etools Characters" extension (stats computed by its own rules engine), spells from the spell data. */
"use strict";
const {CS, D} = require("./data");

const strip = s => String(s ?? "").replace(/\{@\w+\s*([^|}]*)[^}]*\}/g, "$1");
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const ABIL_NAME = {strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha"};
const mod = n => Math.floor((Number(n) - 10) / 2);
const fmtB = n => (n >= 0 ? `+${n}` : `${n}`);
const SIZE = {T: 1, S: 1, M: 1, L: 2, H: 3, G: 4};
const flat = e => { const out = []; const w = x => { if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(w); else if (x && typeof x === "object") ["entries", "items", "entry"].forEach(k => x[k] && w(x[k])); }; w(e); return out.join(" "); };
const crPb = cr => { const n = typeof cr === "object" ? cr.cr : cr; const v = String(n).includes("/") ? 0 : Number(n); return v >= 29 ? 9 : v >= 25 ? 8 : v >= 21 ? 7 : v >= 17 ? 6 : v >= 13 ? 5 : v >= 9 ? 4 : v >= 5 ? 3 : 2; };
const WORD = {one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, twice: 2, thrice: 3};
const dmgList = arr => (arr || []).flatMap(x => typeof x === "string" ? [x] : (x[Object.keys(x).find(k => Array.isArray(x[k]))] || []).filter(y => typeof y === "string")).map(x => x.toLowerCase());

/* ====================== spells ====================== */

function areaOf (text, sp) {
	const t = text.toLowerCase();
	let m;
	const r0 = sp?.range;
	if (r0 && ["radius", "sphere", "cone", "line", "cube", "emanation", "hemisphere"].includes(r0.type)) {
		const lm = r0.type === "line" && t.match(/(\d+) feet wide/);
		return {shape: ["radius", "emanation", "hemisphere"].includes(r0.type) ? "sphere" : r0.type, size: r0.distance?.amount || 5, self: true, width: lm ? Number(lm[1]) : undefined};
	}
	if ((m = t.match(/(\d+)-foot[- ]radius/))) return {shape: "sphere", size: Number(m[1])};
	if ((m = t.match(/(\d+)-foot cone/))) return {shape: "cone", size: Number(m[1])};
	if ((m = t.match(/line (\d+) feet long and (\d+) feet? wide/))) return {shape: "line", size: Number(m[1]), width: Number(m[2])};
	if ((m = t.match(/(\d+)-foot cube/))) return {shape: "cube", size: Number(m[1])};
	const r = sp?.range;
	if (r && ["radius", "sphere", "cone", "line", "cube", "emanation"].includes(r.type)) return {shape: r.type === "radius" || r.type === "emanation" ? "sphere" : r.type, size: r.distance?.amount || 5, self: true};
	return null;
}

/* spells the generic rules get wrong, with the exact PHB effect (fx: hand-written rules in the engine) */
const ENERGY = ["acid", "cold", "fire", "lightning", "thunder"];
const SPELL_FIX = {
	"blade ward": {fx: "bladeWard", target: "self"},
	"true strike": {fx: "trueStrike", target: "enemy", sight: true},
	"resistance": {fx: "resistance", target: "ally", range: 5},
	"spare the dying": {fx: "spareDying", target: "ally", range: 5},
	"thorn whip": {fx: "thornWhip", target: "enemy"},
	"shillelagh": {fx: "shillelagh", target: "self", damage: null},
	"produce flame": {area: null, range: 30, target: "enemy", attack: "ranged"},
	"armor of agathys": {fx: "agathys", target: "self"},
	"false life": {fx: "falseLife", target: "self"},
	"heroism": {fx: "heroism", target: "ally"},
	"color spray": {fx: "colorSpray", target: "area"},
	"compelled duel": {fx: "compelledDuel", target: "enemy"},
	"expeditious retreat": {fx: "expeditious", target: "self"},
	"longstrider": {fx: "longstrider", target: "ally"},
	"protection from evil and good": {fx: "protEvil", target: "ally"},
	"divine favor": {fx: "divineFavor", target: "self", damage: null},
	"chromatic orb": {variants: ["acid", "cold", "fire", "lightning", "poison", "thunder"], variantType: true},
	"guiding bolt": {fx: "guidingBolt"},
	"witch bolt": {fx: "witchBolt"},
	"hellish rebuke": {fx: "hellishRebuke", target: "enemy"},
	"arms of hadar": {half: true},
	"entangle": {area: {shape: "cube", size: 20}, target: "area"},
	"grease": {area: {shape: "cube", size: 10}, target: "area"},
	"thunderwave": {push: 10},
	"alter self": {supported: false, damage: null}, "cordon of arrows": {supported: false, damage: null}, "phantasmal force": {supported: false, damage: null},
	"meld into stone": {supported: false, damage: null, conditions: []}, "wind wall": {supported: false, damage: null}, "control water": {supported: false, damage: null},
	"mordenkainen's faithful hound": {supported: false, damage: null}, "modify memory": {supported: false, conditions: []}, "crown of madness": {supported: false},
	"enlarge/reduce": {fx: "enlarge", variants: ["Enlarge", "Reduce"], target: "any", damage: null},
	"flame blade": {fx: "flameBlade", target: "self", area: null},
	"heat metal": {fx: "heatMetal"},
	"melf's acid arrow": {fx: "acidArrow"},
	"web": {damage: null, conditions: ["restrained"], repeatSave: false},
	"bestow curse": {fx: "bestowCurse"},
	"call lightning": {fx: "callLightning", target: "area", area: {shape: "cylinder", size: 5}},
	"crusader's mantle": {fx: "crusaderMantle", target: "self", area: null},
	"elemental weapon": {fx: "elementalWeapon", target: "ally", variants: ENERGY},
	"vampiric touch": {fx: "vampiricTouch", heal: null, target: "enemy", range: 5, attack: "melee"},
	"banishment": {fx: "banishment"},
	"dimension door": {fx: "mistyStep", range: 500, damage: null},
	"fire shield": {fx: "fireShield", variants: ["Warm (resist cold)", "Chill (resist fire)"], target: "self", area: null},
	"phantasmal killer": {fx: "phantasmalKiller"},
	"contagion": {fx: "contagion", conditions: []},
	"destructive wave": {damage: {dice: "5d6", type: "thunder"}, damage2: {dice: "5d6", type: "radiant"}, choice: true},
	"flame strike": {damage2: {dice: "4d6", type: "radiant"}},
	"ice storm": {damage2: {dice: "4d6", type: "cold"}},
	"aid": {fx: "aid", target: "ally", targets: {base: 3}},
	"barkskin": {fx: "barkskin", target: "ally"},
	"enhance ability": {fx: "enhance", target: "ally"},
	"lesser restoration": {fx: "lesserRestoration", target: "ally", range: 5},
	"magic weapon": {fx: "magicWeapon", target: "ally", range: 5},
	"mirror image": {fx: "mirrorImage", target: "self"},
	"ray of enfeeblement": {fx: "enfeeble", attack: "ranged"},
	"warding bond": {fx: "wardingBond", target: "ally", range: 5},
	"see invisibility": {fx: "seeInvisibility", target: "self"},
	"beacon of hope": {fx: "beacon", target: "ally", targets: {base: 6}},
	"dispel magic": {fx: "dispel", target: "any"},
	"protection from energy": {fx: "protEnergy", target: "ally", range: 5, variants: ENERGY},
	"revivify": {fx: "revivify", target: "ally", range: 5},
	"conjure animals": {fx: "conjure", target: "point", range: 60, variants: ["Two Dire Wolves (CR 1)", "Four Black Bears (CR 1/2)", "Eight Wolves (CR 1/4)", "One Giant Boar (CR 2)"]},
	"cloud of daggers": {fx: "zone", zone: {kind: "cloudOfDaggers", trigger: "start-enter", dice: "4d4", up: "2d4", type: "slashing"}, area: {shape: "cube", size: 5}, target: "area", damage: null},
	"moonbeam": {fx: "zone", zone: {kind: "moonbeam", trigger: "start-enter", dice: "2d10", up: "1d10", type: "radiant", save: "con", half: true, move: {time: "action", feet: 60}}, area: {shape: "cylinder", size: 5}, target: "area", damage: null},
	"flaming sphere": {fx: "zone", zone: {kind: "flamingSphere", trigger: "end-near", dice: "2d6", up: "1d6", type: "fire", save: "dex", half: true, move: {time: "bonus", feet: 30}}, area: {shape: "sphere", size: 5}, target: "area", damage: null, range: 60},
	"spike growth": {fx: "zone", zone: {kind: "spikeGrowth", trigger: "walk", dice: "2d4", type: "piercing", difficult: true}, target: "area", damage: null},
	"hunger of hadar": {fx: "zone", zone: {kind: "hungerOfHadar", trigger: "start", dice: "2d6", type: "cold", end: {dice: "2d6", type: "acid", save: "dex"}}, target: "area", damage: null, conditions: []},
	"evard's black tentacles": {fx: "zone", zone: {kind: "tentacles", trigger: "start-enter", dice: "3d6", type: "bludgeoning", save: "dex", cond: "restrained", difficult: true}, area: {shape: "cube", size: 20}, target: "area", damage: null, conditions: []},
	"cloudkill": {fx: "zone", zone: {kind: "cloudkill", trigger: "start-enter", dice: "5d8", up: "1d8", type: "poison", save: "con", half: true}, target: "area", damage: null},
	"sleet storm": {fx: "zone", zone: {kind: "sleetStorm", trigger: "start-enter", save: "dex", cond: "prone", difficult: true}, target: "area", conditions: []},
	"spirit guardians": {choice: true},
	"sleep": {area: {shape: "sphere", size: 20}},
	"mass cure wounds": {area: null},
};
/* "your next weapon hit" spells (paladin smites, ranger strikes): the bonus action readies them, the next hit delivers */
const SMITES = {
	"searing smite": {dice: "1d6", up: "1d6", type: "fire", rider: "burning", melee: true},
	"thunderous smite": {dice: "2d6", type: "thunder", save: "str", rider: "push", melee: true},
	"wrathful smite": {dice: "1d6", type: "psychic", save: "wis", cond: "frightened", melee: true},
	"branding smite": {dice: "2d6", up: "1d6", type: "radiant", rider: "branded"},
	"blinding smite": {dice: "3d8", type: "radiant", save: "con", cond: "blinded", repeat: true, melee: true},
	"staggering smite": {dice: "4d6", type: "psychic", save: "wis", rider: "staggered", melee: true},
	"banishing smite": {dice: "5d10", type: "force", rider: "banish", melee: true},
	"ensnaring strike": {save: "str", cond: "restrained", dot: "1d6", up: "1d6", type: "piercing"},
	"hail of thorns": {burst: {dice: "1d10", up: "1d10", type: "piercing", save: "dex", half: true, size: 5}, ranged: true},
	"lightning arrow": {replace: {dice: "4d8", up: "1d8", type: "lightning"}, burst: {dice: "2d8", up: "1d8", type: "lightning", save: "dex", half: true, size: 10, notTarget: true}, ranged: true},
};

/** spell -> what the game engine can do with it */
function spellModel (sp) {
	const text = flat(sp.entries);
	const t = strip(text).toLowerCase();
	const time = sp.time?.[0]?.unit || "action";
	let range = 0;
	if (sp.range?.type === "point") range = sp.range.distance?.type === "touch" ? 5 : sp.range.distance?.type === "self" ? 0 : sp.range.distance?.type === "miles" ? 99999 : Number(sp.range.distance?.amount || 0);
	const area = areaOf(strip(text), sp);
	if (area?.self) range = 0;
	const dmgTypes = sp.damageInflict || [];
	let damage = null;
	if (sp.scalingLevelDice) {
		const sc = Array.isArray(sp.scalingLevelDice) ? sp.scalingLevelDice[0] : sp.scalingLevelDice;
		damage = {scale: sc.scaling, type: dmgTypes[0] || "force"};
	} else {
		const m = text.match(/\{@damage ([^}|]+)\}/);
		if (m) damage = {dice: m[1].replace(/\s/g, ""), type: dmgTypes[0] || "force"};
	}
	const hl = flat(sp.entriesHigherLevel || []);
	const up = hl.match(/\{@scaledamage [^|]+\|[^|]+\|([^}|]+)\}/) || hl.match(/\{@scaledice [^|]+\|[^|]+\|([^}|]+)\}/);
	const heal = (sp.miscTags || []).includes("HL") && /regains? (?:a number of )?hit points/.test(t) ? {dice: (text.match(/\{@dice ([^}|]+)\}/) || [])[1] || (text.match(/\{@damage ([^}|]+)\}/) || [])[1] || "1d4", addMod: /spellcasting ability modifier/.test(t)} : null;
	const save = sp.savingThrow?.[0] ? ABIL_NAME[sp.savingThrow[0]] : null;
	const attack = sp.spellAttack?.[0] === "M" ? "melee" : sp.spellAttack?.[0] ? "ranged" : null;
	let darts = null;
	if (/^magic missile$/i.test(sp.name)) darts = {n: 3, dice: "1d4+1", perLevel: 1, auto: true};
	if (/^scorching ray$/i.test(sp.name)) darts = {n: 3, perLevel: 1};
	if (/^eldritch blast$/i.test(sp.name)) darts = {beams: true};
	const conditions = (sp.conditionInflict || []).filter(c => ["paralyzed", "prone", "frightened", "restrained", "blinded", "charmed", "poisoned", "stunned", "incapacitated"].includes(c));
	// spells with hand-written rules (exact effects of the PHB text)
	const FX = {
		"invisibility": "invisibility", "greater invisibility": "greaterInvisibility", "haste": "haste", "hex": "hex", "hunter's mark": "hex",
		"shield": "shield", "counterspell": "counterspell", "sanctuary": "sanctuary", "hypnotic pattern": "hypnotic", "stinking cloud": "stinkingCloud",
		"aura of vitality": "auraVitality", "dominate person": "dominate", "dominate monster": "dominate", "dominate beast": "dominate", "suggestion": "suggestion",
		"misty step": "mistyStep", "bless": "bless", "bane": "bane", "shield of faith": "shieldOfFaith", "spiritual weapon": "spiritualWeapon",
		"spirit guardians": "spiritGuardians", "mage armor": "mageArmor", "healing word": null, "mass healing word": "massHeal", "mass cure wounds": "massHeal",
		"slow": "slow", "faerie fire": "faerieFire", "sleep": "sleep", "command": "command", "blur": "blur", "mirror image": null, "witch bolt": null,
	};
	const fx = FX[sp.name.toLowerCase()] ?? (/^summon /i.test(sp.name) && sp.source !== "PHB" ? "summon" : null);
	const baseTargets = (t.match(/up to (two|three|four|five|six) (?:willing )?creatures/) || [])[1];
	const extra = hl.match(/one additional (?:creature|humanoid|beast|target)s? for each (?:slot )?level above (\d)/i);
	const model = {
		key: `${sp.name}|${sp.source}`, name: sp.name, source: sp.source, level: sp.level, time, range, area,
		attack, save, half: /half as much damage/.test(t), damage, upcast: up ? up[1].replace(/\s/g, "") : null, heal, darts,
		conditions, repeatSave: /end of each of its turns/.test(t), concentration: (sp.duration || []).some(d => d.concentration),
		target: area ? "area" : heal || /willing creature|a creature you touch/.test(t) && !damage ? "ally" : "enemy",
		fx, targets: {base: WORD[baseTargets] || 1, perLevel: extra ? 1 : 0, from: extra ? Number(extra[1]) : null},
		sight: /\b(?:you can see|that you can see)\b/.test(t), selfOnly: sp.range?.type === "point" && sp.range.distance?.type === "self",
		ritual: !!sp.meta?.ritual, components: sp.components || {},
	};
	model.school = sp.school || null;
	model.choice = /creatures? of your choice/.test(t);
	model.supported = !!(damage || heal || darts || (save && conditions.length) || fx);
	if (attack === "melee" && range > 5 && fx !== "spiritualWeapon") model.supported = !!fx;
	if (!fx && /\bconjure|moonbeam|flaming sphere|cloud of daggers|wall of/i.test(sp.name)) model.supported = false;
	if (["shield", "counterspell", "auraVitality", "spiritGuardians", "blur"].includes(fx)) model.target = "self";
	if (fx === "mistyStep") model.range = 30;
	if (fx === "haste" || fx === "invisibility" || fx === "greaterInvisibility" || fx === "bless" || fx === "shieldOfFaith" || fx === "sanctuary" || fx === "mageArmor") model.target = "ally";
	if (fx === "massHeal") { model.target = "ally"; model.targets.base = 6; }
	if (fx === "summon" || fx === "mistyStep") model.target = "point";
	if (fx === "spiritualWeapon") { model.target = "enemy"; model.range = 60; }
	if (fx === "hypnotic" || fx === "stinkingCloud" || fx === "sleep" || fx === "faerieFire") model.target = "area";
	if (fx === "slow") { model.target = "area"; model.area = {shape: "cube", size: 40}; }
	const fix = SPELL_FIX[sp.name.toLowerCase()];
	if (fix) {
		Object.assign(model, fix, {targets: {...model.targets, ...(fix.targets || {})}});
		if (fix.supported === undefined) model.supported = true;
	}
	if (SMITES[sp.name.toLowerCase()]) Object.assign(model, {fx: "smite", smite: SMITES[sp.name.toLowerCase()], target: "self", area: null, range: 0, supported: true});
	return model;
}

/* ====================== monsters ====================== */

function parseAttack (name, text) {
	const raw = text;
	const m = raw.match(/\{@atk ([^}]+)\}\s*\{@hit (-?\d+)\}/);
	if (!m) return null;
	const kinds = m[1].split(",");
	const reach = Number((raw.match(/reach (\d+) ft/) || [])[1] || 5);
	const rm = raw.match(/range (\d+)\/(\d+) ft/);
	const dmg = [];
	const after = raw.split("{@h}")[1] || raw;
	for (const d of after.matchAll(/\{@damage ([^}]+)\}\)?\s*(\w+)? damage/g)) dmg.push({dice: d[1].replace(/\s/g, ""), type: (d[2] || "bludgeoning").toLowerCase()});
	if (!dmg.length) { const n = after.match(/(\d+) (\w+) damage/); if (n) dmg.push({dice: n[1], type: n[2]}); }
	let onHit = null;
	const sv = after.match(/\{@dc (\d+)\}\s*(\w+) saving throw/);
	const cond = [...new Set([...after.matchAll(/\{@condition (\w+)/g)].map(x => x[1].toLowerCase()))].filter(c => c !== "grappled");
	if (sv && cond.length) onHit = {dc: Number(sv[1]), save: ABIL_NAME[sv[2].toLowerCase()], conditions: cond, repeat: /end of each of its turns/.test(after)};
	const grapple = after.match(/grappled \(escape \{@dc (\d+)\}\)/);
	return {
		onHit, grapple: grapple ? Number(grapple[1]) : null,
		// Celestial Spirit (Defender): "the celestial can choose itself or another creature it can see within 10 feet of the target. The chosen creature gains 1d10 temporary hit points"
		tempHpOnHit: (after.match(/gains \{@dice ([^}]+)\} temporary hit points/) || [])[1] || null,
		id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: strip(name), toHit: Number(m[2]), melee: kinds.some(k => k.startsWith("m")), ranged: kinds.some(k => k.startsWith("r")),
		reach, range: rm ? [Number(rm[1]), Number(rm[2])] : null, damage: dmg, text: strip(raw),
	};
}

function parseSaveAction (name, text) {
	const dc = text.match(/\{@dc (\d+)\}\s*(\w+) saving throw/);
	if (!dc) return null;
	const area = areaOf(strip(text));
	const dmg = [...text.matchAll(/\{@damage ([^}]+)\}\)?\s*(\w+) damage/g)].map(d => ({dice: d[1].replace(/\s/g, ""), type: d[2].toLowerCase()}));
	const rech = name.match(/\{@recharge ?(\d)?\}/) || name.match(/\(Recharge (\d)/);
	const perDay = name.match(/\((\d)\/Day\)/i);
	const conds = [...new Set([...strip(text).toLowerCase().matchAll(/\b(prone|poisoned|frightened|restrained|paralyzed|stunned|blinded|charmed|grappled)\b/g)].map(x => x[1]))];
	return {
		id: strip(name).toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: strip(name).replace(/\s*\(.*\)$/, ""), save: ABIL_NAME[dc[2].toLowerCase()], dc: Number(dc[1]),
		area, range: area ? 0 : Number((strip(text).match(/within (\d+) feet/) || [])[1] || 5), damage: dmg, half: /half as much damage/i.test(text),
		conditions: dmg.length ? [] : conds, recharge: rech ? Number(rech[1] || 6) : null, perDay: perDay ? Number(perDay[1]) : null, text: strip(text),
	};
}

function monsterUnit (m, opts = {}) {
	const scores = Object.fromEntries(ABIL.map(a => [a, m[a] ?? 10]));
	const mods = Object.fromEntries(ABIL.map(a => [a, mod(scores[a])]));
	const pb = crPb(m.cr);
	const saves = Object.fromEntries(ABIL.map(a => [a, m.save?.[a] != null ? Number(String(m.save[a]).replace(/[^\d-]/g, "")) : mods[a]]));
	const ac0 = Array.isArray(m.ac) ? m.ac[0] : m.ac;
	const attacks = []; const specials = [];
	let multi = null;
	for (const a of [...(m.action || [])]) {
		const text = flat(a.entries);
		if (/^multiattack/i.test(a.name)) { multi = {text: strip(text)}; continue; }
		const atk = parseAttack(a.name, text);
		if (atk) { attacks.push(atk); continue; }
		const sv = parseSaveAction(a.name, text);
		if (sv) specials.push(sv);
	}
	if (multi) {
		const t = multi.text.toLowerCase();
		const seq = [];
		for (const atk of attacks) {
			const nm = atk.name.toLowerCase().replace(/\s*\(.*\)$/, "");
			const re = new RegExp(`(one|two|three|four|five|\\d+) (?:attacks? )?(?:with (?:its|his|her) )?${nm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
			const mm = t.match(re);
			if (mm) for (let i = 0; i < (WORD[mm[1]] || Number(mm[1]) || 1); i++) seq.push(atk.id);
		}
		const total = WORD[(t.match(/makes (one|two|three|four|five|six) /) || [])[1]];
		multi = {count: total || seq.length || 2, seq: seq.length ? seq : null, text: multi.text};
	}
	const traits = (m.trait || []).map(x => strip(x.name).toLowerCase());
	const bonusText = [...(m.trait || []), ...(m.bonus || [])].map(x => `${x.name}: ${flat(x.entries)}`).join(" ").toLowerCase();
	const unit = {
		kind: "monster", name: opts.name || m.name, source: m.source, size: SIZE[(m.size || ["M"])[0]] || 1,
		maxHp: m.hp?.average || 10, ac: typeof ac0 === "number" ? ac0 : ac0?.ac || 10, speed: typeof m.speed?.walk === "number" ? m.speed.walk : m.speed?.walk?.number || 30,
		fly: !!m.speed?.fly, scores, mods, saves, pb, init: mods.dex,
		attacks, specials, multi,
		resist: dmgList(m.resist), immune: dmgList(m.immune), vuln: dmgList(m.vulnerable), condImmune: (m.conditionImmune || []).map(x => String(typeof x === "string" ? x : "").toLowerCase()),
		packTactics: traits.includes("pack tactics"), nimbleEscape: /disengage or hide action as a bonus action/.test(bonusText),
		aggressive: traits.includes("aggressive"), undeadFortitude: traits.includes("undead fortitude"),
		spells: [], slots: {}, spellDc: null, spellAtk: null,
		darkvision: Number((String((m.senses || []).join(" ")).match(/(?:darkvision|blindsight|truesight) (\d+)/) || [])[1] || 0),
		cr: typeof m.cr === "object" ? m.cr.cr : m.cr, type: typeof m.type === "object" ? m.type.type : m.type,
		policy: {opportunity: true, shield: true, counterspell: 1, favored: true},
	};
	for (const sc of m.spellcasting || []) {
		const hdr = flat(sc.headerEntries);
		const dc = hdr.match(/\{@dc (\d+)\}/); const hit = hdr.match(/\{@hit (-?\d+)\}/);
		if (dc) unit.spellDc = Number(dc[1]);
		if (hit) unit.spellAtk = Number(hit[1]);
		for (const [lvl, v] of Object.entries(sc.spells || {})) {
			if (v.slots) unit.slots[lvl] = {max: v.slots, used: 0};
			for (const s of v.spells || []) {
				const mm = String(s).match(/\{@spell ([^}|]+)(?:\|([^}|]+))?/);
				const sp = mm && D.spells.find(x => x.name.toLowerCase() === mm[1].toLowerCase() && (!mm[2] || x.source.toLowerCase() === mm[2].toLowerCase()))
					|| mm && D.spells.find(x => x.name.toLowerCase() === mm[1].toLowerCase() && x.source === "PHB");
				if (sp) unit.spells.push(spellModel(sp));
			}
		}
		for (const s of [...(sc.will || []), ...Object.values(sc.daily || {}).flat()]) {
			const mm = String(s).match(/\{@spell ([^}|]+)/);
			const sp = mm && D.spells.find(x => x.name.toLowerCase() === mm[1].toLowerCase() && x.source === "PHB");
			if (sp) unit.spells.push({...spellModel(sp), innate: true});
		}
	}
	const castMod = Math.max(mods.int, mods.wis, mods.cha);
	for (const sp of unit.spells) sp.abilMod = castMod;
	if (unit.spellDc == null && unit.spells.length) unit.spellDc = 8 + pb + castMod;
	if (unit.spellAtk == null && unit.spells.length) unit.spellAtk = pb + Math.max(mods.int, mods.wis, mods.cha);
	return unit;
}

/* ====================== player characters ====================== */

function pcUnit (char) {
	const R = CS.rules;
	const k = R.compute(char);
	const mods = Object.fromEntries(ABIL.map(a => [a, k.scores[a].mod]));
	const scores = Object.fromEntries(ABIL.map(a => [a, k.scores[a].total]));
	const lvl = (name) => k.classes.filter(c => c.cls.name === name).reduce((s, c) => s + c.level, 0);
	const attacks = k.attacks.map((a, i) => {
		const s = a.item.snap || {};
		const props = (s.property || []).map(p => String(typeof p === "object" ? p.uid : p).split("|")[0]);
		const rng = String(s.range || "").split("/").map(Number).filter(Boolean);
		const dm = String(a.damage).match(/^(\d+d\d+)([+-]\d+)?/);
		return {
			id: `w${i}`, name: a.name, toHit: a.atkBonus, melee: !a.ranged, ranged: a.ranged || props.includes("T"),
			reach: props.includes("R") ? 10 : 5, range: rng.length ? [rng[0], rng[1] || rng[0]] : null,
			damage: dm ? [{dice: `${dm[1]}${dm[2] || ""}`, type: (a.dmgType || "bludgeoning").toLowerCase()}] : [{dice: "1", type: "bludgeoning"}],
			finesse: props.includes("F"), light: props.includes("L"),
		};
	});
	attacks.push({id: "unarmed", name: "Unarmed Strike", toHit: k.pb + mods.str, melee: true, reach: 5, damage: [{dice: String(Math.max(1, 1 + mods.str)), type: "bludgeoning"}]});
	// which ability each weapon uses (Rage and Reckless Attack need Strength)
	for (const a of attacks) a.abil = a.ranged && !a.melee ? "dex" : a.finesse && mods.dex > mods.str ? "dex" : "str";
	const cls = classFeatures(k, mods, lvl);
	// the beasts' statistics travel with the hero, so Wild Shape and Conjure Animals work where there is no bestiary (online sessions)
	if (cls.cf.wildShape) cls.cf.forms = beastForms(cls.cf.wildShape).map(f => ({...f, unit: beastUnit(f.name)}));
	// Martial Arts: Dexterity and the martial arts die for unarmed strikes and monk weapons
	if (cls.cf.martialDie) {
		const md = cls.cf.martialDie; const m = Math.max(mods.str, mods.dex);
		const un = attacks.find(a => a.id === "unarmed");
		Object.assign(un, {toHit: k.pb + m, damage: [{dice: `1d${md}${fmtB(m)}`, type: "bludgeoning"}], abil: mods.dex > mods.str ? "dex" : "str", monk: true});
		attacks.forEach((a, i) => {
			const it = k.attacks[i]?.item?.snap || {}; const props = (it.property || []).map(p => String(typeof p === "object" ? p.uid : p).split("|")[0]);
			const monkW = a.melee && !a.ranged && (/^shortsword$/i.test(it.name || a.name) || (String(it.weaponCategory || "").toLowerCase() === "simple" && !props.includes("2H") && !props.includes("H")));
			if (!monkW) return;
			a.monk = true;
			if (mods.dex > mods.str && !a.finesse) { a.toHit += mods.dex - mods.str; a.abil = "dex"; a.damage = a.damage.map((d, j) => j ? d : {...d, dice: d.dice.replace(/([+-]\d+)?$/, x => fmtB(Number(x || 0) + mods.dex - mods.str))}); }
			const dm = a.damage[0].dice.match(/^1d(\d+)(.*)$/);
			if (dm && Number(dm[1]) < md) a.damage[0] = {...a.damage[0], dice: `1d${md}${dm[2]}`};
		});
	}
	const feat = n => k.features.some(f => f.name.toLowerCase() === n.toLowerCase());
	const extra = k.features.filter(f => /^extra attack/i.test(f.name)).map(f => Number((f.name.match(/\((\d)\)/) || [])[1] || 1)).reduce((a, b) => Math.max(a, b), 0);
	// spells: known/prepared + granted
	const spells = [];
	const pcFor = cls => k.spellcasting.perClass.find(p => p.cls === cls) || k.spellcasting.perClass[0];
	const addSpell = (sp, pc, extraInfo = {}) => {
		if (!sp || spells.some(s => s.key === `${sp.name}|${sp.source}`)) return;
		const mdl = spellModel(sp);
		spells.push({...mdl, dc: pc?.dc ?? 8 + k.pb, atk: pc?.attack ?? k.pb, abilMod: pc ? pc.mod : 0, ...extraInfo});
	};
	for (const s of char.spells || []) if (s.prepared !== false || s.level === 0) addSpell(D.getSpell(s), pcFor(s.cls));
	for (const g of k.grants.spells || []) {
		const [n, src] = String(g.uid).split("|");
		const sp = D.spells.find(x => x.name.toLowerCase() === n.toLowerCase() && x.source.toLowerCase() === (src || "phb").toLowerCase());
		if (!sp) continue;
		const pc = k.spellcasting.perClass.find(p => p.abil === g.ability) || k.spellcasting.perClass[0];
		const known = spells.find(x => x.key === `${sp.name}|${sp.source}`);
		const free = /innate/i.test(g.how || "") && sp.level > 0 ? {max: Number(String(g.uses || "1").match(/\d+/)?.[0] || 1), used: 0} : null;
		if (known) { if (free) known.free = free; continue; }
		addSpell(sp, pc, free ? {free} : {});
	}
	for (const sp of spells) if (sp.fx === "conjure") sp.beasts = Object.fromEntries(["Dire Wolf", "Black Bear", "Wolf", "Giant Boar"].map(n => [n, monsterByName(n)]).filter(([, u]) => u));
	const slots = {};
	(k.spellcasting.slots || []).forEach((n, i) => { if (n) slots[i + 1] = {max: n, used: 0}; });
	if (k.spellcasting.pact) slots.pact = {max: k.spellcasting.pact.count, used: 0, level: k.spellcasting.pact.level};
	const agonizing = (k.optfeatures || []).some(o => /^agonizing blast$/i.test(o.of?.name || ""));
	const metamagic = (k.optfeatures || []).filter(o => (o.of.featureType || []).includes("MM")).map(o => o.of.name.replace(/ Spell$/, "").toLowerCase());
	const genie = (k.riders || []).find(r => r.name === "Genie's Wrath");
	const race = (char.race?.name || "").toLowerCase();
	if (race === "tabaxi") { const un = attacks.find(a => a.id === "unarmed"); Object.assign(un, {name: "Cat's Claws", damage: [{dice: `1d4${mods.str ? fmtB(mods.str) : ""}`, type: "slashing"}]}); }
	return {
		kind: "pc", name: char.name || "Hero", size: 1, maxHp: k.hp.max, ac: k.ac.value, speed: k.speed.walk, scores, mods,
		saves: Object.fromEntries(ABIL.map(a => [a, k.saves[a].value])), pb: k.pb, init: k.initiative, level: k.level,
		attacks, extraAttacks: extra, sneak: lvl("Rogue") ? Math.ceil(lvl("Rogue") / 2) : 0, cunning: lvl("Rogue") >= 2,
		secondWind: lvl("Fighter") ? {dice: `1d10+${lvl("Fighter")}`, used: false} : null,
		spells, slots, agonizing: agonizing ? mods.cha : 0, charLevel: k.level,
		sorcery: lvl("Sorcerer") >= 2 ? {max: lvl("Sorcerer"), used: 0} : null, metamagic, chaMod: mods.cha,
		favored: k.features.some(f => f.name === "Divine Soul") ? {used: false} : null,
		genieWrath: genie ? {bonus: k.pb, type: genie.type || "bludgeoning"} : null,
		felineAgility: race === "tabaxi" ? {ready: true} : null,
		policy: {opportunity: true, shield: true, counterspell: 1, favored: true, smite: "crit", stun: true, uncanny: true, deflect: true, cutting: true, rebuke: true},
		resist: (k.resist || []).map(x => String(x).toLowerCase()), immune: [], vuln: [], condImmune: [], portrait: char.portrait || null,
		darkvision: Number(k.darkvision || 0), race: char.race?.name || "", mainClass: k.classes[0]?.cls.name || "",
		armored: (char.inventory || []).some(i => i.equipped && ["LA", "MA", "HA"].includes(String(i.snap?.type || "").split("|")[0])),
		everLiving: (k.optfeatures || []).some(o => /ever-living/i.test(o.of?.name || "")),
		classes: k.classes.map(c => `${c.cls.name} ${c.level}`).join(" / "),
		hitDice: k.classes.map(c => ({faces: Number(c.cls.hd?.faces || 8), max: c.level, used: 0})),
		cf: cls.cf, res: cls.res, wis: mods.wis,
	};
}

/** class features the engine plays (PHB 2014): what the hero can do (cf) and the uses it has (res, per short/long rest) */
function classFeatures (k, mods, lvl) {
	const sub = name => String(k.classes.find(c => c.cls.name === name)?.sc?.name || "").toLowerCase();
	const has = n => k.features.some(f => f.name.toLowerCase() === n.toLowerCase());
	const cf = {}; const res = {};
	const R = (key, name, max, per) => { if (max > 0) res[key] = {name, max, used: 0, per}; };
	const pb = k.pb;
	const bar = lvl("Barbarian");
	if (bar) {
		R("rage", "Rage", bar >= 20 ? 99 : bar >= 17 ? 6 : bar >= 12 ? 5 : bar >= 6 ? 4 : bar >= 3 ? 3 : 2, "long");
		cf.rageDmg = bar >= 16 ? 4 : bar >= 9 ? 3 : 2;
		if (bar >= 2) { cf.reckless = true; cf.dangerSense = true; }
		if (bar >= 3 && /berserker/.test(sub("Barbarian"))) cf.frenzy = true;
	}
	const bard = lvl("Bard");
	if (bard) {
		R("inspiration", "Bardic Inspiration", Math.max(1, mods.cha), bard >= 5 ? "short" : "long");
		cf.bardDie = bard >= 15 ? 12 : bard >= 10 ? 10 : bard >= 5 ? 8 : 6;
		if (bard >= 3 && /lore/.test(sub("Bard"))) cf.cuttingWords = true;
	}
	const cle = lvl("Cleric");
	if (cle >= 2) {
		R("channel", "Channel Divinity", cle >= 18 ? 3 : cle >= 6 ? 2 : 1, "short");
		cf.turnUndead = true;
		cf.destroyUndead = cle >= 17 ? 4 : cle >= 14 ? 3 : cle >= 11 ? 2 : cle >= 8 ? 1 : cle >= 5 ? 0.5 : 0;
		if (/life/.test(sub("Cleric"))) cf.preserveLife = 5 * cle;
	}
	if (cle && /life/.test(sub("Cleric"))) cf.discipleOfLife = true;
	const dru = lvl("Druid");
	if (dru >= 2) {
		R("wildShape", "Wild Shape", dru >= 20 ? 99 : 2, "short");
		const moon = /moon/.test(sub("Druid"));
		cf.wildShape = {moon, maxCr: moon ? Math.max(1, Math.floor(dru / 3)) : dru >= 8 ? 1 : dru >= 4 ? 0.5 : 0.25, fly: dru >= 8, swim: dru >= 4, level: dru};
	}
	const fig = lvl("Fighter");
	if (fig >= 2) R("actionSurge", "Action Surge", fig >= 17 ? 2 : 1, "short");
	if (fig >= 3 && /champion/.test(sub("Fighter"))) cf.critRange = fig >= 15 ? 18 : 19;
	const monk = lvl("Monk");
	if (monk) {
		cf.martialDie = monk >= 17 ? 10 : monk >= 11 ? 8 : monk >= 5 ? 6 : 4;
		cf.kiDc = 8 + pb + mods.wis;
		if (monk >= 2) R("ki", "Ki", monk, "short");
		if (monk >= 3) cf.deflect = monk;
		if (monk >= 5) cf.stunning = true;
		if (monk >= 7) cf.evasion = true;
		if (monk >= 3 && /open hand/.test(sub("Monk"))) cf.openHand = true;
	}
	const pal = lvl("Paladin");
	if (pal) {
		R("layOnHands", "Lay on Hands", 5 * pal, "long");
		if (pal >= 2) cf.smite = true;
		if (pal >= 3) { R("channel", "Channel Divinity", 1, "short"); if (/devotion/.test(sub("Paladin"))) { cf.sacredWeapon = true; cf.turnUnholy = true; } }
		if (pal >= 11) cf.improvedSmite = true;
	}
	const ran = lvl("Ranger");
	if (ran >= 3 && /hunter/.test(sub("Ranger"))) cf.colossus = true;
	const rog = lvl("Rogue");
	if (rog >= 3 && has("Steady Aim")) cf.steadyAim = true;
	if (rog >= 5) cf.uncannyDodge = true;
	if (rog >= 7) cf.evasion = true;
	const wl = lvl("Warlock");
	if (wl && /fiend/.test(sub("Warlock"))) cf.darkOne = Math.max(1, mods.cha + wl);
	const wiz = lvl("Wizard");
	if (wiz) R("arcaneRecovery", "Arcane Recovery", 1, "long");
	if (wiz) cf.arcaneRecovery = Math.ceil(wiz / 2);
	if (wiz >= 2 && /evocation/.test(sub("Wizard"))) cf.sculpt = true;
	return {cf, res};
}

/** beasts a druid can turn into (PHB Wild Shape: CR and movement limits) */
function beastForms (ws) {
	const crN = c => { const v = typeof c === "object" ? c.cr : c; return String(v).includes("/") ? Number(v.split("/")[0]) / Number(v.split("/")[1]) : Number(v); };
	const list = (require("./data").cachedMonsters("MM") || []).filter(m => !m._copy && !m.type?.swarmSize && (typeof m.type === "object" ? m.type.type : m.type) === "beast" && crN(m.cr) <= ws.maxCr
		&& (ws.fly || !m.speed?.fly) && (ws.swim || !m.speed?.swim || (m.speed?.walk || 0) >= 20) && (m.speed?.walk ? (typeof m.speed.walk === "number" ? m.speed.walk : m.speed.walk.number) >= 20 : false));
	const score = m => (m.hp?.average || 0) + 3 * ((m.action || []).length);
	const sz = m => SIZE[(m.size || ["M"])[0]] || 1;
	const best = list.sort((a, b) => crN(b.cr) - crN(a.cr) || score(b) - score(a));
	// the strongest big beasts, and some that fit in a corridor (Medium or smaller)
	return [...best.filter(m => sz(m) > 1).slice(0, 5), ...best.filter(m => sz(m) === 1).slice(0, 4)].map(m => ({name: m.name, source: m.source, size: SIZE[(m.size || ["M"])[0]] || 1, cr: typeof m.cr === "object" ? m.cr.cr : m.cr, hp: m.hp?.average || 0, ac: Array.isArray(m.ac) ? (m.ac[0]?.ac ?? m.ac[0]) : m.ac}));
}
function beastUnit (name) {
	const m = (require("./data").cachedMonsters("MM") || []).find(x => x.name === name);
	return m ? monsterUnit(m) : null;
}
function monsterByName (name) {
	const m = (require("./data").cachedMonsters("MM") || []).find(x => x.name.toLowerCase() === String(name).toLowerCase());
	return m ? monsterUnit(m) : null;
}

/* ====================== summons (TCE "Summon X" spells) ====================== */

/** the spirit summoned by a spell, scaled to the slot level and to the caster */
function summonUnit (sp, level, caster, variant) {
	const {cachedMonsters} = require("./data");
	const all = [...(cachedMonsters("TCE") || []), ...(cachedMonsters("XPHB") || [])];
	let m = all.find(x => String(x.summonedBySpell || "").toLowerCase() === `${sp.name}|${sp.source}`.toLowerCase());
	if (!m) return null;
	const versions = m._versions || [];
	const ver = versions.find(v => variant && v.name.toLowerCase().includes(String(variant).toLowerCase())) || versions[0];
	m = JSON.parse(JSON.stringify(m));
	if (ver) {
		for (const op of [].concat(ver._mod?.action || [])) {
			if (op.mode === "renameArr") for (const r of [].concat(op.renames)) { const a = m.action.find(x => x.name === r.rename); if (a) a.name = r.with; }
			if (op.mode === "removeArr") m.action = m.action.filter(x => ![].concat(op.names).includes(x.name));
		}
		for (const k of Object.keys(ver)) if (!["name", "source", "_mod"].includes(k)) m[k] = ver[k];
		m.name = ver.name;
	}
	const L = level;
	const sub = txt => String(txt).replace(/summonSpellLevel/g, String(L)).replace(/\{@hitYourSpellAttack\}/g, `{@hit ${caster.spellAtk ?? (caster.spells?.[0]?.atk || 5)}}`)
		.replace(/\{@damage ([^}]+)\}/g, (all0, e) => { const parts = e.split("+").map(x => x.trim()); const dice0 = parts.filter(x => /d/.test(x)); const n = parts.filter(x => /^\d+$/.test(x)).reduce((a, b) => a + Number(b), 0); return `{@damage ${dice0.join("+")}${n ? `+${n}` : ""}}`; });
	m.action = (m.action || []).map(a => ({...a, entries: JSON.parse(sub(JSON.stringify(a.entries)))}));
	const hpS = String(m.hp?.special || ""); const hm = hpS.match(/(\d+)\s*\+\s*(\d+) for each spell level above (\d+)/);
	const acS = String((m.ac || [])[0]?.special || ""); const am = acS.match(/(\d+) \+ the level of the spell/);
	const u = monsterUnit({...m, hp: {average: hm ? Number(hm[1]) + Number(hm[2]) * (L - Number(hm[3])) : 30}, ac: [am ? Number(am[1]) + L + (/\+ 2/.test(acS) && /defender/i.test(m.name) ? 2 : 0) : 13]});
	const mt = (m.action || []).find(a => /^multiattack/i.test(a.name));
	if (mt && /half this spell's level/.test(flat(mt.entries))) u.multi = {count: Math.floor(L / 2), seq: null};
	u.baseName = m.name.replace(/ \(.*\)$/, "");
	u.name = `${u.baseName} (${caster.name})`;
	u.kind = "summon";
	for (const a of m.action || []) if (/healing touch/i.test(a.name)) u.specials.push({id: "healing-touch", name: "Healing Touch", heal: `2d8+${L}`, perDay: 1, ready: true, damage: [], range: 5, conditions: []});
	return u;
}

module.exports = {monsterUnit, pcUnit, summonUnit, spellModel, strip, ABIL, mod, beastForms, beastUnit, monsterByName};
