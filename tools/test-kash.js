"use strict";
const fs = require("fs");
const {build, addPc} = require("../lib/scenario");
const E = require("../lib/engine");
(async () => {
	const st = await build("crypt", {pregens: false});
	const char = JSON.parse(fs.readFileSync(process.argv[2] || "/mnt/user-data/uploads/0e8149c1-Kashmirus.json"));
	const k = addPc(st, char, {owner: "p1"}); k.x = 13; k.y = 11;
	const dm = {role: "dm"}; const me = {id: "p1", role: "player"};
	k.policy.counterspell = 3;
	E.command(st, {t: "dm", op: "start"}, dm);
	// force Kashmirus first
	st.order = [k.id, ...st.order.filter(i => i !== k.id)]; st.turn = 0; st.budget.uid = k.id; st.budget.move = k.speed; st.budget.action = 1; st.budget.bonus = 1;
	const K = () => st.units.find(u => u.id === kid); const kid = k.id;
	const run = (c, label) => { try { E.command(st, {uid: k.id, ...c}, me); console.log("OK", label || c.t); } catch (e) { console.log("ERR", label || c.t, e.message); } };
	const en = n => st.units.find(u => u.name.startsWith(n));
	const o = E.options(st);
	console.log("spells:", o.spells.map(s => `${s.name}${s.enabled ? "" : "(x)"}${s.free != null ? ` free${s.free}` : ""} T${s.maxTargets}`).join(", "));
	console.log("meta", JSON.stringify(o.metamagic), o.sorcery);
	run({t: "cast", key: "Haste|PHB", targets: [k.id], meta: ["quickened"], slot: "3"}, "quickened haste");
	console.log("budget", JSON.stringify(st.budget), "AC", E.acOf(k));
	const vis = E.options(st).spells.find(s => s.name === "Eldritch Blast").targets; console.log("EB targets", vis.map(id => st.units.find(u => u.id === id).name));
	run({t: "cast", key: "Eldritch Blast|PHB", targets: [vis[0], vis[1] || vis[0], vis[0]]}, "EB 3 beams");
	run({t: "dash", haste: true}, "haste dash");
	run({t: "end"});
	// next round: Kashmirus again
	while (E.current(st).id !== kid && st.phase === "combat") { const c = require("../lib/ai").step(st); try { E.command(st, c, dm); } catch (e) { E.command(st, {t: "end", uid: E.current(st).id}, dm); } }
	run({t: "cast", key: "Fireball|PHB", point: {x: 19, y: 11}, meta: ["careful"]}, "careful fireball");
	run({t: "cast", key: "Hex|PHB", targets: [E.options(st).spells.find(s => s.name === "Hex").targets[0]], slot: "free"}, "free hex bonus");
	run({t: "end"});
	while (E.current(st).id !== kid && st.phase === "combat") { const c = require("../lib/ai").step(st); try { E.command(st, c, dm); } catch (e) { E.command(st, {t: "end", uid: E.current(st).id}, dm); } }
	run({t: "cast", key: "Greater Invisibility|PHB", targets: [k.id]}, "greater invis (drops haste)");
	run({t: "font", mode: "toSlot", level: 2}, "font");
	run({t: "end"});
	while (E.current(st).id !== kid && st.phase === "combat") { const c = require("../lib/ai").step(st); try { E.command(st, c, dm); } catch (e) { E.command(st, {t: "end", uid: E.current(st).id}, dm); } }
	run({t: "cast", key: "Summon Celestial|TCE", point: {x: 14, y: 9}, variant: "Defender"}, "summon");
	run({t: "cast", key: "Hold Person|PHB", targets: [], slot: "pact"}, "hold person no target");
	console.log(st.log.map(l => l.text).join("\n"));
	console.log("units:", st.units.filter(u => u.kind !== "monster" || u.side === "party").map(u => `${u.name} ${u.hp}/${u.maxHp} AC${E.acOf(u)} [${u.conditions.map(c => c.name)}]`).join("; "));
	console.log("sorcery", JSON.stringify(K().sorcery), "slots", JSON.stringify(K().slots));
})().catch(e => console.error(e));
