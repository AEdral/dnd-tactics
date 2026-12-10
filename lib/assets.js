/* Local art packs (e.g. Forgotten Adventures tokens and mapmaking assets, downloaded by the user for personal use):
 * images found in ./assets (or ASSETS_DIR) are indexed by the words of their path and matched to creatures by name
 * and to map tiles by keywords. Nothing is bundled with the game. */
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = path.resolve(process.env.ASSETS_DIR || path.join(__dirname, "..", "assets"));
const EXT = new Set([".png", ".webp", ".jpg", ".jpeg"]);
let index = [];
let overrides = {};

const words = s => String(s).toLowerCase().replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^a-z0-9]+/).filter(Boolean).map(w => w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

function scan () {
	index = []; creatureNames = null;
	const walk = (dir, depth) => {
		if (depth > 8) return;
		let list = [];
		try { list = fs.readdirSync(dir, {withFileTypes: true}); } catch (e) { return; }
		for (const d of list) {
			const p = path.join(dir, d.name);
			if (d.isDirectory()) walk(p, depth + 1);
			else if (EXT.has(path.extname(d.name).toLowerCase())) {
				const rel = path.relative(DIR, p).split(path.sep).join("/");
				const file = path.basename(d.name, path.extname(d.name));
				index.push({rel, file: new Set(words(file)), all: new Set(words(rel)), len: words(file).length, folder: rel.toLowerCase()});
			}
		}
	};
	walk(DIR, 0);
	try { overrides = JSON.parse(fs.readFileSync(path.join(DIR, "overrides.json"), "utf8")); } catch (e) { overrides = {}; }
	return index.length;
}

const url = rel => `/assets/${rel.split("/").map(encodeURIComponent).join("/")}`;

/* Forgotten Adventures token names: Name_Words_<Variant A1|B2|001A>_<Weapon...>_<Size>_<ScaleNNN>_<Type>_01.png */
const SIZE_WORDS = {tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4};
const WEAPON = {scimitar: "sword", longsword: "sword", shortsword: "sword", greatsword: "greatsword", rapier: "rapier", shortbow: "bow", longbow: "bow", crossbow: "crossbow", "light crossbow": "crossbow", "heavy crossbow": "crossbow",
	dagger: "dagger", mace: "mace", spear: "spear", javelin: "spear", handaxe: "axe", battleaxe: "axe", greataxe: "greataxe", club: "club", greatclub: "club", quarterstaff: "staff", staff: "staff", whip: "whip", flail: "flail", maul: "maul", warhammer: "warhammer", glaive: "glaive", halberd: "glaive", trident: "trident", sling: "sling", morningstar: "mace"};
function parseToken (it) {
	const file = it.rel.split("/").pop().replace(/\.[^.]+$/, "").replace(/^!Core_/, "");
	const parts = file.split("_");
	const vi = parts.findIndex((p, i) => i > 0 && /^([A-Z]\d{1,2}|[A-Z]|\d{3}[A-Z]?)$/.test(p));
	const base = (vi > 0 ? parts.slice(0, vi) : parts.slice(0, -1)).join(" ");
	const rest = vi > 0 ? parts.slice(vi + 1).map(x => x.toLowerCase()) : [];
	const scaleTag = rest.find(x => /^scale\d+$/.test(x));
	const sizeTag = rest.find(x => SIZE_WORDS[x] != null);
	return {base, baseWords: words(base), variant: vi > 0 ? parts[vi] : "", tags: new Set(rest), scale: scaleTag ? Number(scaleTag.slice(5)) / 100 : null, sizeCells: sizeTag ? SIZE_WORDS[sizeTag] : null};
}
// same word, allowing only plural / hyphen spelling differences ("wolves" vs "wolf" is handled by words())
const sameWord = (w, f) => f != null && w != null && (f === w || f === `${w}e` || w === `${f}e` || f.replace(/-/g, "") === w.replace(/-/g, ""));
const CTYPES = new Set(["aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend", "giant", "humanoid", "monstrosity", "ooze", "plant", "undead"]);

/**
 * best token for a creature: {url, scale} (scale = how many squares wide the art is drawn).
 * names: candidate names, most specific first ("Goblin Archer", "Goblin"); hints: words from its attacks ("bow", "sword")
 * pick: variant index, so creatures of the same kind get different variants
 */
function tokenFor (names, {hints = [], pick = 0, creatureSize = 1, type = null, fallback = true} = {}) {
	if (!index.length) return null;
	const list = (Array.isArray(names) ? names : [names]).filter(Boolean);
	for (const n of list) { const o = overrides[String(n).replace(/^=/, "").toLowerCase()]; if (o) return {url: url(o), scale: creatureSize}; }
	const toks = index.filter(it => !/(texture|terrain|mapmaking|props?\/)/i.test(it.folder));
	const hintW = hints.map(h => WEAPON[String(h).toLowerCase()] || String(h).toLowerCase()).flatMap(words);
	const RACES = ["kobold", "dwarf", "elf", "halfling", "gnome", "orc", "goblin", "drow", "duergar", "dragonborn", "tiefling", "lizardfolk", "smallfolk", "catfolk", "astralfolk", "ceremorph", "feyfolk"];
	for (const raw of list) {
		const exact = String(raw).startsWith("=="); const strict = String(raw).startsWith("="); const head = String(raw).startsWith("=~");
		const n = String(raw).replace(/^=+~?/, "");
		const want = words(n).filter(w => !["the", "of", "a", "an"].includes(w));
		if (!want.length) continue;
		const cands = [];
		for (const it of toks) {
			const t = it.tok || (it.tok = parseToken(it));
			// a fallback ("=Goblin" from "Goblin Boss") must be the start of the token's name: Goblin Fighter yes, Steel Bird for "Bird" no
			if (strict) {
				if (t.baseWords.length > want.length + (exact ? 0 : 1) || !want.every((w, i) => sameWord(w, t.baseWords[i]))) continue;
				// "=~Dragon" (from "Crystal Greatwyrm"…) may take "Dragon" or a plain variant like "Zombie Shambler", not another creature like "Dragon Devil"
				if (head && t.baseWords.length > want.length && !QUAL.has(t.baseWords[t.baseWords.length - 1])) continue;
			}
			else if (!want.every(w => t.baseWords.some(f => sameWord(w, f)))) continue;
			// the creature type in the file name (…_Undead_01) must agree with the monster's
			const ttype = [...t.tags].find(x => CTYPES.has(x));
			const extra = t.baseWords.length - want.length;
			let score = 100 - extra * 12;
			if (type && ttype && ttype !== type) score -= 30;
			if (extra === 0) score += 30;
			hintW.forEach((h, i) => { if (t.tags.has(h)) score += Math.max(2, 8 - i * 2); });
			for (const f of t.baseWords) if (RACES.includes(f) && !want.some(w => sameWord(w, f))) score -= 10;
			if (/^a1$/i.test(t.variant)) score += 1;
			if (t.baseWords.includes("human") && !want.includes("human")) score += 3; // a generic NPC is drawn as a human
			if (t.sizeCells && Math.abs(t.sizeCells - creatureSize) >= 1) score -= 15;
			if (t.scale && t.scale >= 2 && creatureSize <= 1) score -= 8;
			if (/underwater|dormant|dead|corpse|swarm/.test([...t.tags, ...t.baseWords].join(" "))) score -= 25;
			cands.push({it, t, score});
		}
		if (!cands.length) continue;
		cands.sort((a, b) => b.score - a.score || a.it.rel.localeCompare(b.it.rel));
		// same best base name: rotate through its variants
		const top = cands.filter(c => c.t.base === cands[0].t.base && c.score >= cands[0].score - 6);
		const c = top[pick % top.length];
		return result(c, creatureSize);
	}
	return fallback !== false ? fallbackToken(list, {hints: hintW, pick, creatureSize, type}) : null;
}
// FA "ScaleNNN": the art canvas is NNN% of the creature's space (weapons, wings…), so the body stays on its squares
const result = (c, creatureSize, extra = {}) => ({url: url(c.it.rel), scale: c.t.scale ? (c.t.sizeCells || 1) * c.t.scale : (c.t.sizeCells || creatureSize), name: c.t.base, ...extra});

/* nobody without a token: when no token has the creature's name, a creature of the same type and size stands in for it
 * (a priest for a named NPC priest, an archer for one with a bow, a fiend for a fiend…), always the same one for the same name */
const HUMANOID_FOLDERS = /^(adventurers|npcs|adversaries\/(bandits|guards|cultists|pirates|raiders))\b/i;
function typeOfToken (it) {
	const t = it.tok || (it.tok = parseToken(it));
	const tag = [...t.tags].find(x => CTYPES.has(x)); if (tag) return tag;
	const m = it.rel.match(/^creatures\/([a-z]+)/i); if (m && CTYPES.has(m[1].toLowerCase())) return m[1].toLowerCase();
	if (HUMANOID_FOLDERS.test(it.rel)) return "humanoid";
	return null;
}
const hash = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const CASTER = ["mage", "wizard", "sorcerer", "warlock", "spellcaster", "witch", "priest", "cleric", "druid", "shaman", "necromancer", "acolyte", "cultist", "seer", "oracle", "hag"];
function fallbackToken (names, {hints = [], pick = 0, creatureSize = 1, type = null}) {
	const toks = index.filter(it => !/(texture|terrain|mapmaking|props?\/)/i.test(it.folder));
	if (!toks.length) return null;
	const nameW = names.flatMap(n => words(String(n).replace(/^=+~?/, "")));
	const ty = type ? String(type).toLowerCase() : null;
	const usable = it => { const t = it.tok || (it.tok = parseToken(it)); return !/underwater|dormant|dead|corpse|swarm|mount|rider/.test([...t.tags, ...t.baseWords].join(" ")); };
	const sizeOk = t => Math.abs((t.sizeCells || 1) - creatureSize) < 1;
	let pool = toks.filter(it => usable(it) && (!ty || typeOfToken(it) === ty));
	if (!pool.some(it => sizeOk(it.tok))) pool = pool.length ? pool : toks.filter(usable);
	const sized = pool.filter(it => sizeOk(it.tok)); if (sized.length) pool = sized;
	if (!pool.length) return null;
	const caster = nameW.some(w => CASTER.includes(w));
	const scored = pool.map(it => {
		const t = it.tok; let score = 0;
		for (const w of nameW) if (t.baseWords.includes(w)) score += 6;          // "Priest" in the name, a priest token
		hints.forEach(h => { if (t.tags.has(h)) score += 3; });                  // its weapons
		if (caster && t.baseWords.some(w => CASTER.includes(w))) score += 5;
		if (ty === "humanoid" && (t.baseWords.includes("human") || t.baseWords.includes("humanoid"))) score += 2;
		if (/^a1$/i.test(t.variant)) score += 1;
		return {it, t, score};
	});
	const best = Math.max(...scored.map(x => x.score));
	const top = scored.filter(x => x.score >= best - 1).sort((a, b) => a.it.rel.localeCompare(b.it.rel));
	const c = top[(hash(nameW.join(" ")) + pick) % top.length];
	return result(c, creatureSize, {fallback: true});
}

/* map tiles: keywords per kind of square */
const KINDS = {
	grass: [["grass"], ["meadow"]],
	dirt: [["dirt"], ["road"], ["path"], ["mud"]],
	stone: [["stone", "floor"], ["flagstone"], ["dungeon", "floor"], ["cobble"], ["tile", "stone"]],
	water: [["water"], ["pond"], ["river"]],
	wood: [["wood", "floor"], ["plank"], ["bridge"]],
	tree: [["tree"]],
	rock: [["rock"], ["boulder"]],
	pillar: [["pillar"], ["column"]],
	coffin: [["sarcophagus"], ["coffin"], ["tomb"]],
	crate: [["crate"], ["barrel"]],
	rubble: [["rubble"], ["debris"]],
	bush: [["bush"], ["shrub"], ["fern"]],
	wall: [["wall", "stone"], ["brick"], ["wall"]],
	door: [["door"]],
	stairs: [["stair"]],
};
function mapSet () {
	const out = {};
	if (!index.length) return out;
	for (const [kind, alts] of Object.entries(KINDS)) {
		const list = [];
		for (const it of index) {
			// creature tokens are never map art (a Water Elemental is not a water texture, a Tomb Tapper is not a coffin)
			if (/token/.test(it.folder) || /^(adventurers|adversaries|creatures|npcs|heroes|monsters)\b/i.test(it.rel)) continue;
			if (alts.some(ws => ws.every(w => it.all.has(words(w)[0])))) list.push(it);
		}
		// textures for floors, single props for objects; keep a varied handful
		const isFloor = ["grass", "dirt", "stone", "water", "wood", "wall"].includes(kind);
		const pref = list.filter(it => (isFloor ? /textur|terrain|tile|floor/ : /prop|object|tree|rock|furniture|structure|.*/).test(it.folder));
		const pick = (pref.length ? pref : list).sort((a, b) => a.rel.localeCompare(b.rel));
		const step = Math.max(1, Math.floor(pick.length / 6));
		out[kind] = pick.filter((_, i) => i % step === 0).slice(0, 6).map(it => url(it.rel));
	}
	return out;
}

function search (q, limit = 40) {
	const want = words(q);
	return index.filter(it => want.every(w => it.all.has(w))).slice(0, limit).map(it => ({url: url(it.rel), name: it.rel}));
}

/** the map art (not the creature tokens) one folder at a time, for the editor's asset brush:
 *  {dir, folders: [{name, path, count}], files: [{url, name}], total} — files only of that folder, at most `limit` */
const isMapArt = it => !(/token/.test(it.folder) || /^(adventurers|adversaries|creatures|npcs|heroes|monsters)\b/i.test(it.rel));
function tree (dir = "", limit = 240, collapse = true) {
	dir = String(dir || "").replace(/^\/+|\/+$/g, "");
	const pre = dir ? `${dir}/` : "";
	const folders = new Map(); const files = [];
	for (const it of index) {
		if (!it.rel.startsWith(pre) || !isMapArt(it)) continue;
		const rest = it.rel.slice(pre.length); const i = rest.indexOf("/");
		if (i < 0) files.push(it.rel);
		else { const name = rest.slice(0, i); folders.set(name, (folders.get(name) || 0) + 1); }
	}
	// a folder with a single subfolder and no pictures of its own is skipped (packs often nest "Pack/Pack/…")
	if (collapse && !files.length && folders.size === 1 && dir.split("/").length < 12) {
		const [only] = folders.keys(); return tree(pre + only, limit);
	}
	files.sort((a, b) => a.localeCompare(b));
	return {
		dir,
		folders: [...folders].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({name, path: pre + name, count})),
		files: files.slice(0, limit).map(rel => ({url: url(rel), name: rel.split("/").pop().replace(/\.[^.]+$/, "")})),
		total: files.length,
	};
}

/** resolve /assets/... to a file inside the assets folder */
function file (rel) {
	const p = path.normalize(path.join(DIR, decodeURIComponent(rel)));
	return p.startsWith(DIR) && fs.existsSync(p) ? p : null;
}

const RACE_ALIAS = {halfling: "Smallfolk", gnome: "Smallfolk", tabaxi: "Catfolk", "half-orc": "HalfOrc", "half-elf": "Elf", aasimar: "Planetouched", genasi: "Planetouched", tiefling: "Tiefling", firbolg: "Firbolg", goliath: "Goliath", kobold: "Kobold", dragonborn: "Dragonborn", harengon: "Beastfolk", leonin: "Catfolk", lizardfolk: "Lizardfolk"};
/** names to try for a hero: race + class ("Smallfolk Rogue"), then the core class token */
function heroNames (race, cls) {
	const r = String(race || "").split(/[ (]/)[0];
	const alias = RACE_ALIAS[r.toLowerCase()] || r;
	return [`${alias} ${cls}`, `Core ${alias} ${cls}`, `${alias} ${cls === "Sorcerer" || cls === "Warlock" ? "Spellcaster" : cls}`, cls].filter(x => x.trim());
}
/** names to try for a monster: its name in the scenario, its statblock name, then shorter forms ("Goblin Boss" → "Goblin") */
/* Forgotten Adventures renames the monsters that are Wizards of the Coast product identity, and names some creatures its own way:
 * 5e name (regex) → FA token name. Whole-name rules (^…$) first, then word rules that keep the rest of the name
 * ("Mind Flayer Clairvoyant" → "Ceremorph Clairvoyant"). Checked against the token art. */
const FA_ALIAS = [
	// illithids, beholders and other aberrations
	[/^mind flayer arcanist$/i, "Ceremorph Warlock"], [/^mind flayer (psion|nothic)$/i, "Ceremorph Psychic"], [/^ulitharid$/i, "Ceremorph Sovereign"],
	[/^alhoon$/i, "Ceremorph Lich"], [/^elder brain$/i, "Ceremorph Elder Brain"], [/\b(mind flayer|illithid)\b/i, "Ceremorph"],
	[/\bintellect devourer\b/i, "Brain Devourer"], [/^beholder zombie$/i, "Eye Monster"], [/^spectator$/i, "Lesser Eye Monster"],
	[/\bbeholder\b/i, "Eye Monster"], [/^gauth$/i, "Eye Freak"], [/^(crystal helm )?nothic$/i, "Evil Eye"], [/^grell( psychic)?$/i, "Tentacle Brain"],
	[/^neogi hatchling$/i, "Neonid Hatchling"], [/^neogi( master| void hunter)?$/i, "Neonid"],
	[/^kuo-toa$/i, "Fishfolk"], [/\bkuo-toa\b/i, "Fishfolk"],
	[/^slaad tadpole$/i, "Limbo Frog Tadpole"], [/\b(red|blue|green|gray|death) slaad\b/i, "Limbo Frog $1"],
	// gith, yuan-ti, other folk
	[/^githzerai\b.*$/i, "Astralfolk Monk"], [/^githyanki kith'rak$/i, "Astralfolk Captain"], [/^githyanki gish$/i, "Astralfolk Xenomancer"], [/\bgithyanki\b/i, "Astralfolk"],
	[/^yuan-ti (priest|mind whisperer|nightmare speaker|pit master)$/i, "Serpentfolk Warlock"], [/^yuan-ti (abomination|anathema)$/i, "Serpentfolk Malison"],
	[/\byuan-ti\b/i, "Serpentfolk"], [/^aarakocra\b.*$/i, "Birdfolk Fighter"], [/^kenku\b.*$/i, "Birdfolk Rogue"], [/^owlin\b.*$/i, "Birdfolk Archer"],
	[/^bullywug\b.*$/i, "Froglin Warrior"], [/^grung\b.*$/i, "Froglin Fighter"], [/^thri-kreen\b.*$/i, "Bugfolk Fighter"], [/^tabaxi\b.*$/i, "Catfolk Rogue"],
	[/^tortle\b.*$/i, "Turtlefolk Monk"], [/^harengon\b.*$/i, "Rabbitfolk Rogue"], [/^loxodon\b.*$/i, "Elephantfolk Druid"],
	[/^(deep gnome|svirfneblin)\b.*$/i, "Miner Deep Gnome"], [/^(halfling|gnome)\b/i, "Smallfolk"], [/^half-orc\b/i, "HalfOrc"],
	// humanoid NPCs
	[/^cult fanatic$/i, "Cultist Fanatic"], [/^cult\b/i, "Cultist"], [/^gnoll$/i, "Gnoll Warrior"], [/^gnoll pack lord$/i, "Gnoll Pack Leader"],
	[/^kobold$/i, "Kobold Warrior"], [/^guard$/i, "Guard Spearman"], [/^orog$/i, "Orc Elite Warrior"], [/^orc eye of gruumsh$/i, "Orc Druid"],
	[/^orc claw of luthic$/i, "Orc Cavemother"], [/^orc red fang of shargaas$/i, "Orc Assassin"], [/^orc blade of ilneval$/i, "Orc Elite Warrior"], [/^orc hand of yurtrus$/i, "Orc Mage"],
	[/^lizardfolk shaman$/i, "Lizardfolk Sorcerer"], [/^lizard (king|queen)$/i, "Lizardfolk Fighter"], [/^sahuagin priestess$/i, "Sahuagin Priest"],
	[/^drow priestess of lolth$/i, "Drow Priestess Scourge"], [/^drow house captain$/i, "Drow Guard Captain"], [/^drow arachnomancer$/i, "Drow Mage"],
	[/^half-ogre\b.*$/i, "Ogre"], [/^jackalwere$/i, "Werejackal"],
	[/^(necromancer)( wizard)?$/i, "Elf Necromancer"], [/^(diviner)( wizard)?$/i, "Smallfolk Divination Wizard"],
	[/^(abjurer|conjurer|enchanter|evoker|illusionist|transmuter)( wizard)?$/i, "Humanoid Mage"], [/^archdruid$/i, "Druid"],
	[/^champion$/i, "Human Fighter"], [/^blackguard$/i, "Humanoid Knight"], [/^swashbuckler$/i, "Pirate Duelist"], [/^master thief$/i, "Human Rogue"],
	[/^martial arts adept$/i, "Monk"], [/^(shadar-kai\b.*|gloom weaver|soul monger)$/i, "Elf Warlock"], [/^(dragonborn of \w+|dragon (chosen|blessed|speaker))$/i, "Dragonborn Paladin"],
	[/^booyahg (whip|wielder)$/i, "Goblin Fighter"], [/^booyahg\b.*$/i, "Goblin Spellcaster"], [/^nilbog$/i, "Goblin Impersonator"], [/^hobgoblin (devastator|iron shadow)$/i, "Hobgoblin Captain"],
	// constructs, elementals, fey, fiends
	[/^monodrone$/i, "Unidron"], [/^duodrone$/i, "Bidron"], [/^tridrone$/i, "Tridron"], [/^quadrone$/i, "Tetradron"], [/^pentadrone$/i, "Quintadron"],
	[/^helmed horror$/i, "Animated Armor Headless"], [/^galeb duhr$/i, "Boul-Duhr"], [/^gem stalker\b.*$/i, "Gemheart"],
	[/^pixie$/i, "Sprite"], [/^yeth hound$/i, "Night Hound"], [/^tressym$/i, "Winged Cat"],
	[/^nycaloth$/i, "Hulking Fiend"], [/^(red|black|blue|green|white) abishai$/i, "Dragon Devil"], [/^graz'zt$/i, "Dark Prince Demon"], [/^zariel$/i, "Fallen Archangel"], [/^juiblex$/i, "Slime Demon"],
	[/^canoloth$/i, "Licker Hound"], [/^shoosuva$/i, "Stinger Jackal"], [/^nabassu$/i, "Angel of Decay"], [/^tanarukk$/i, "Orc Brute"],
	[/^retriever$/i, "Steel Spider"], [/^dragonbone golem$/i, "Dragon Skeleton"], [/^fire snake$/i, "Salamander"], [/^bone naga\b.*$/i, "Spirit Naga"],
	[/^(spring|summer|autumn|winter) eladrin$/i, "Feyfolk Noble"], [/^bheur hag$/i, "Winter Hag"], [/^ki-rin$/i, "Kirin"], [/^girallon$/i, "Giant Ape"],
	[/^star spawn larva mage$/i, "Larva Mage"], [/^star spawn hulk$/i, "Alien Brute"], [/^illithilich$/i, "Ceremorph Lich"],
	// beasts, monstrosities, plants, undead, dragons
	[/^(pteranodon|quetzalcoatlus|aerosaur)$/i, "Pterosaur"], [/^velociraptor$/i, "Deinonychus"], [/^(aurochs|(deep )?rothé|stench kow)$/i, "Ox"],
	[/^giant ram$/i, "Giant Goat"], [/^swarm of rot grubs$/i, "Insect Swarm Maggots"], [/\bkruthik\b.*$/i, "Young Kruthik"], [/^hoard mimic$/i, "Gift Mimic"],
	[/^(adult |elder )?oblex( spawn)?$/i, "Oblexlord"], [/^(\w+) greatwyrm$/i, "Ancient $1 Dragon"],
	[/^scion of surtur$/i, "Fire Giant"], [/^scion of thrym$/i, "Frost Giant"], [/^(scion|mouth) of grolantor$/i, "Hill Giant"], [/^scion of skoraeus$/i, "Stone Giant"],
	[/^scion of memnor$/i, "Cloud Giant"], [/^(scion of stronmaus|storm herald)$/i, "Storm Giant"],
	[/^deathlock mastermind$/i, "Skeleton Caster Robed Hooded"], [/^deathlock\b.*$/i, "Skeleton Caster Robed"], [/^spawn of kyuss$/i, "Zombie Plague Spreader"],
	[/^sword wraith\b.*$/i, "Wraith"], [/^(barrowghast|cairnwight)$/i, "Wight"], [/^(allip|eidolon)$/i, "Ghost"], [/^quaggoth\b.*$/i, "Deep Bear"], [/^awakened tree$/i, "Treant"], [/^vine blight$/i, "Needle Blight"],
	[/^myconid adult$/i, "Myconid Funguy"], [/^myconid sovereign$/i, "Myconid Fungal"], [/^poltergeist$/i, "Ghost"],
	[/^.*\bdracolich$/i, "Dragon Skeleton Spirit"], [/^(young|adult|ancient) red shadow dragon$/i, "$1 Red Dragon"],
	[/\bdisplacer beast\b/i, "Phase Panther"], [/\bhook horror\b/i, "Hook Monster"],
];
const faAlias = n => { for (const [re, to] of FA_ALIAS) if (re.test(n)) return n.replace(re, to); return null; };

/** token names to try for a monster, best first. "=" marks a fallback that must match whole words exactly
 *  (so "Mind" from "Mind Flayer" can't pick "Mindwitness"); no fallback on the creature type: no token beats a wrong one */
/** a name the pack has as a creature of its own ("Goblin": Goblin_Fighter, Goblin_Archer…; "Ogre": Ogre) */
let creatureNames = null;
function isCreatureName (p) {
	if (!creatureNames) {
		creatureNames = new Set();
		for (const it of index) {
			const t = it.tok || (it.tok = parseToken(it)); const b = t.baseWords;
			creatureNames.add(b.join(" "));
			if (b.length > 1 && ROLES.has(b[b.length - 1])) creatureNames.add(b.slice(0, -1).join(" "));
		}
	}
	return creatureNames.has(words(p).join(" "));
}
// last words that name a job, not the creature ("Goblin Boss" is a goblin, "Vine Blight" is a blight)
const ROLES = new Set(("boss captain chief chieftain shaman priest priestess warrior guard scout archer assassin mage cleric champion warlord lord lady king queen " +
	"leader elite fanatic berserker hunter brute soldier sergeant lieutenant commander knight sorcerer warlock wizard druid monk rogue fighter ranger paladin bard " +
	"barbarian spellcaster thug veteran spy acolyte cultist matriarch patriarch elder initiate adept skirmisher sharpshooter raider marauder bandit noble commoner " +
	"servant slave thrall hatchling whelp tyrant overlord master mistress keeper tender herald envoy emissary disciple zealot inquisitor necromancer illusionist " +
	"evoker abjurer conjurer diviner enchanter transmuter apprentice adult young ancient spore").split(" "));
const QUAL = new Set([...ROLES, "shambler", "brute", "crawler", "bloater", "heavy", "armored", "robed", "medium", "large"]);
const AGES = new Set(["young", "adult", "ancient", "elder", "greater", "lesser", "reduced-threat", "reduced", "threat", "infant", "juvenile", "mature", "old", "wyrmling"]);
const clean = n => String(n || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/\b\d+\b/g, " ").replace(/\s+/g, " ").trim();

/** token names to try for a monster, best first. "=" marks a fallback that must be the start of a token's name;
 *  no fallback on the creature type alone: no token beats a wrong one */
function monsterNames (display, name, type) {
	const out = []; const fall = [];
	for (const n0 of [display, name]) {
		const n = clean(n0); if (!n) continue;
		const a = faAlias(n); if (a) out.push(a); out.push(n);
	}
	for (const n0 of [...out]) {
		const n = n0.replace(/ of .*$/i, ""); // Stalker of Baphomet is a stalker
		const w = n.split(/\s+/).filter(x => !AGES.has(x.toLowerCase()));
		if (!w.length) continue;
		if (w.join(" ") !== n0) fall.unshift((w.join(" ") === n ? "=~" : "") + w.join(" "));
		const last = w[w.length - 1]; const lastIsRole = ROLES.has(last.toLowerCase());
		if (w.length > 1 && !lastIsRole) fall.push("=~" + last);                      // Ogre Skeleton → Skeleton, Rot Troll → Troll, Strahd Zombie → Zombie Shambler
		// Goblin Boss → Goblin, Drow Assassin → Drow; but not Giant Canary → Giant…, Iron Cobra → Iron…: the shorter name must be a creature of the pack
		for (let i = w.length - 1; i >= 1; i--) { const p = w.slice(0, i).join(" "); if (isCreatureName(p)) fall.push("=" + p); }
		if (lastIsRole && String(type).toLowerCase() === "humanoid") fall.push(`==Humanoid ${last}`, `==Human ${last}`); // Vistana Assassin, Mage, Knight → Humanoid …
	}
	return [...new Set([...out, ...fall].filter(Boolean))];
}

module.exports = {heroNames, monsterNames, scan, tokenFor, mapSet, search, tree, file, DIR, count: () => index.length, WEAPON};
