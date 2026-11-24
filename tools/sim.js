"use strict";
const {build} = require("../lib/scenario");
const E = require("../lib/engine"); const AI = require("../lib/ai");
(async () => {
	const id = process.argv[2] || "ambush"; const N = Number(process.argv[3] || 1); const verbose = N === 1;
	const wins = {party: 0, enemy: 0, timeout: 0};
	for (let n = 0; n < N; n++) {
		const st = await build(id);
		E.command(st, {t: "dm", op: "start"}, {role: "dm"});
		let steps = 0; let errs = 0;
		while (st.phase === "combat" && steps++ < 3000 && st.round < 30) {
			const cmd = AI.step(st);
			try { E.command(st, cmd, {role: "dm"}); } catch (e) { errs++; if (verbose || errs < 3) console.log("ERR", E.current(st).name, JSON.stringify(cmd), e.message); E.command(st, {t: "end", uid: E.current(st).id}, {role: "dm"}); }
		}
		wins[st.winner || "timeout"]++;
		if (verbose) { console.log(st.log.map(l => l.text).join("\n")); console.log("rounds", st.round, "errors", errs); for (const u of st.units) console.log(u.name, u.hp + "/" + u.maxHp, u.dead ? "dead" : ""); }
	}
	console.log(id, wins);
})();
