/* Class playtest: every PHB class at levels 1, 3 and 5 fights (all automatic) next to a fighter of the same level.
 * It prints what the hero can do (features, spells and which are automated), counts the features the fights used
 * and reports every error. Run: DATA_DIR=... node tools/playtest.js [class] [fights per level] */
"use strict";
const {build} = require("../lib/scenario");
const {load} = require("../lib/data");
const E = require("../lib/engine"); const AI = require("../lib/ai");
const {pcUnit} = require("../lib/units");
const {CLASSES, makeHero} = require("../lib/heroes");

const only = process.argv[2] && process.argv[2] !== "all" ? process.argv[2] : null;
const N = Number(process.argv[3] || 6);
const MAP = [
	"##########################",
	"#........................#",
	"#....p...........p.......#",
	"#........................#",
	"#..........rr............#",
	"#........................#",
	"#.....p..........~~......#",
	"#................~~......#",
	"#........................#",
	"##########################",
];
const FOES = {
	1: [["Goblin", 15, 3], ["Goblin", 16, 5], ["Kobold", 17, 4], ["Skeleton", 18, 6]],
	3: [["Orc", 15, 3], ["Orc", 16, 6], ["Hobgoblin", 17, 4], ["Zombie", 18, 5], ["Skeleton", 19, 3]],
	5: [["Ogre", 16, 3], ["Orc", 15, 6], ["Hobgoblin", 17, 6], ["Ghoul", 18, 4], ["Skeleton", 19, 5], ["Shadow", 20, 3]],
};
const FEATURE_WORDS = ["flies into a rage", "attacks recklessly", "Frenzy", "Action Surge", "Second Wind", "Martial Arts", "Flurry of Blows", "Patient Defense", "Stunning Strike", "Open Hand Technique", "Deflect Missiles",
	"Lay on Hands", "Divine Smite", "Sacred Weapon", "Turn Undead", "Preserve Life", "Disciple of Life", "Bardic Inspiration", "Cutting Words", "Steady Aim", "Sneak Attack", "Uncanny Dodge", "Colossus Slayer",
	"Wild Shape", "returns to its normal form", "Dark One's Blessing", "Sculpt Spells", "Hellish Rebuke", "Armor of Agathys", "Hex", "Hunter's Mark", "Searing Smite", "Hail of Thorns", "Moonbeam", "Spiritual Weapon",
	"Shield as a reaction", "Quickened", "Twinned", "Mirror Image", "Flaming Sphere", "Call Lightning", "Shillelagh"];

(async () => {
	await load();
	const fighter = CLASSES.find(c => c.key === "fighter");
	let errors = 0;
	for (const h of CLASSES.filter(c => !only || c.key === only)) {
		for (const level of [1, 3, 5]) {
			const char = makeHero(h, level);
			const u0 = pcUnit(char);
			const used = {}; const errs = []; const wins = {party: 0, enemy: 0, timeout: 0};
			for (let n = 0; n < N; n++) {
				const sc = {id: "pt", name: "Playtest", map: {w: MAP[0].length, h: MAP.length, tiles: MAP}, partySpawns: [[3, 4], [3, 5], [4, 4], [4, 5]], light: "bright",
					enemies: FOES[level].map(([monster, x, y]) => ({monster, source: "MM", x, y}))};
				const st = await build(sc, {pregens: false});
				const {addPc} = require("../lib/scenario");
				addPc(st, char, {auto: true});
				if (h.key !== "fighter") addPc(st, makeHero(fighter, level, "ally"), {auto: true});
				E.command(st, {t: "dm", op: "start"}, {role: "dm"});
				let steps = 0;
				while (st.phase === "combat" && steps++ < 4000 && st.round < 25) {
					const cmd = AI.step(st);
					try { E.command(st, cmd, {role: "dm"}); } catch (e) {
						errs.push(`${E.current(st).name}: ${JSON.stringify(cmd)} → ${e.message}`);
						try { E.command(st, {t: "end", uid: E.current(st).id}, {role: "dm"}); } catch (e2) { errs.push("END " + e2.stack); break; }
					}
				}
				wins[st.winner || "timeout"]++;
				const text = st.log.map(l => l.text || "").join("\n");
				for (const w of FEATURE_WORDS) if (text.includes(w)) used[w] = (used[w] || 0) + 1;
				if (process.env.LOG && n === 0) console.log(text);
			}
			const sp = u0.spells.map(s => `${s.name}${s.supported ? "" : " (manual)"}`);
			const res = Object.values(u0.res || {}).map(r => `${r.name} ${r.max}`);
			console.log(`\n== ${h.cls.name} ${level} (${h.cls.subclass.shortName}) ${u0.name}: HP ${u0.maxHp} AC ${u0.ac} speed ${u0.speed}` +
				`\n   attacks: ${u0.attacks.map(a => `${a.name} ${a.toHit >= 0 ? "+" : ""}${a.toHit} ${a.damage.map(d => d.dice).join("+")}`).join("; ")}` +
				`\n   class: ${Object.keys(u0.cf || {}).join(", ") || "-"}${res.length ? ` · uses: ${res.join(", ")}` : ""}` +
				(sp.length ? `\n   spells: ${sp.join(", ")}` : "") +
				`\n   ${N} fights: ${JSON.stringify(wins)} · used: ${Object.entries(used).map(([k, v]) => `${k} ${v}`).join(", ") || "-"}`);
			if (errs.length) { errors += errs.length; console.log(`   ERRORS (${errs.length}):\n     ${[...new Set(errs)].slice(0, 6).join("\n     ")}`); }
		}
	}
	console.log(`\nTotal errors: ${errors}`);
})().catch(e => { console.error(e); process.exit(1); });
