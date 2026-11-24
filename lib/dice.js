/* Dice: "2d6+3", "1d20", "4d6kh3"... */
"use strict";
const rnd = n => 1 + Math.floor(Math.random() * n);

function parse (expr) {
	const s = String(expr).replace(/\s+/g, "").replace(/−/g, "-");
	const terms = [];
	const re = /([+-]?)(\d*)d(\d+)(k[hl]\d+)?|([+-]?)(\d+)/gy;
	let m;
	re.lastIndex = 0;
	while (re.lastIndex < s.length && (m = re.exec(s))) {
		if (m[3]) terms.push({sign: m[1] === "-" ? -1 : 1, n: Number(m[2] || 1), d: Number(m[3]), keep: m[4] || null});
		else terms.push({sign: m[5] === "-" ? -1 : 1, k: Number(m[6])});
	}
	return terms;
}

/** roll an expression; crit doubles the dice. Returns {total, text, dice:[...]} */
function roll (expr, {crit = false, min = null, empower = 0, max = false} = {}) {
	const terms = parse(expr);
	let total = 0; const parts = [];
	let left = empower;
	for (const t of terms) {
		if (t.k != null) { total += t.sign * t.k; parts.push(`${t.sign < 0 ? "-" : "+"}${t.k}`); continue; }
		const n = crit ? t.n * 2 : t.n;
		let rolls = Array.from({length: n}, () => (max ? t.d : rnd(t.d)));
		// Empowered Spell: reroll the lowest dice (below average)
		if (left > 0) {
			const idx = rolls.map((v, i) => [v, i]).filter(([v]) => v < (t.d + 1) / 2).sort((a, b) => a[0] - b[0]).slice(0, left).map(([, i]) => i);
			for (const i of idx) rolls[i] = rnd(t.d);
			left -= idx.length;
		}
		let kept = rolls;
		if (t.keep) { const k = Number(t.keep.slice(2)); kept = [...rolls].sort((a, b) => t.keep[1] === "h" ? b - a : a - b).slice(0, k); }
		const sum = kept.reduce((a, b) => a + b, 0);
		total += t.sign * sum;
		parts.push(`${t.sign < 0 ? "-" : "+"}${n}d${t.d}${t.keep || ""}[${rolls.join(",")}]`);
	}
	if (min != null) total = Math.max(min, total);
	return {total, text: parts.join(" ").replace(/^\+/, "")};
}

/** d20 with advantage (1) / disadvantage (-1) */
function d20 (adv = 0) {
	const a = rnd(20); const b = rnd(20);
	const natural = adv > 0 ? Math.max(a, b) : adv < 0 ? Math.min(a, b) : a;
	return {natural, text: adv ? `[${a},${b}]${adv > 0 ? "adv" : "dis"}` : `[${a}]`};
}

const avg = expr => parse(expr).reduce((s, t) => s + (t.k != null ? t.sign * t.k : t.sign * t.n * (t.d + 1) / 2), 0);

module.exports = {roll, d20, avg, parse, rnd};
