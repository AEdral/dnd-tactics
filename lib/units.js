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
		policy: {opportunity: true, shield: true, counterspell: 1, favored: true},
		resist: (k.resist || []).map(x => String(x).toLowerCase()), immune: [], vuln: [], condImmune: [], portrait: char.portrait || null,
		darkvision: Number(k.darkvision || 0), race: char.race?.name || "", mainClass: k.classes[0]?.cls.name || "",
		armored: (char.inventory || []).some(i => i.equipped && ["LA", "MA", "HA"].includes(String(i.snap?.type || "").split("|")[0])),
		everLiving: (k.optfeatures || []).some(o => /ever-living/i.test(o.of?.name || "")),
		classes: k.classes.map(c => `${c.cls.name} ${c.level}`).join(" / "),
		hitDice: k.classes.map(c => ({faces: Number(c.cls.hd?.faces || 8), max: c.level, used: 0})),
	};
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

module.exports = {monsterUnit, pcUnit, summonUnit, spellModel, strip, ABIL, mod};
