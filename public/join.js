/* Join a campaign: the player says who they are, picks a hero of the campaign (or brings one: a .json of the
 * 5etools Characters builder, or a new one made in the builder) and enters the fight the DM is running, or waits for it. */
(function () {
	const {h, $, fill, uid, api, toast, pickFile} = UI;
	const [, id0, key0] = location.pathname.split("/").filter(Boolean);
	const id = id0 || new URLSearchParams(location.search).get("c");
	// the invite key: the end of the link (a new link from the DM makes the old key useless)
	const key = key0 || new URLSearchParams(location.search).get("k") || "";
	const capi = (extra = "") => `/api/campaign/${encodeURIComponent(id)}${extra}?k=${encodeURIComponent(key)}`;
	const store = {
		get: k => { try { return JSON.parse(localStorage.getItem(`dndt:${k}`)); } catch (e) { return null; } },
		set: (k, v) => { try { localStorage.setItem(`dndt:${k}`, JSON.stringify(v)); } catch (e) { /* private mode */ } },
	};
	const saved = store.get(`campaign:${id}`) || {};
	let camp = null; let all = []; let pick = saved.charId || null; let showAll = false; let waitT = null;
	let name = saved.name || store.get("name") || "";

	const av = c => c?.token ? h("img", {src: c.token, alt: ""}) : h("div", {class: "ph"}, (c?.name || "?")[0]);

	async function load () {
		const r = await fetch(capi());
		if (!r.ok) {
			const j = await r.json().catch(() => ({}));
			fill($("#main"), h("div", {class: "camp"}, h("h1", null, j.expired ? "This link doesn't work any more" : "Campaign not found"),
				h("p", {class: "muted"}, j.error || "Check the link with your DM."), h("a", {class: "bigbtn", href: "/", style: {alignSelf: "flex-start"}}, "← Home")));
			return;
		}
		camp = await r.json();
		all = (await api.list("characters")).map(c => ({id: c.id, name: c.name, token: c.token || c.portrait || null, classes: (c.classes || []).map(x => `${x.name} ${x.level}`).join(" / ")}));
		render();
	}

	function render () {
		const inParty = new Set(camp.party.map(c => c.id));
		const others = all.filter(c => !inParty.has(c.id));
		const card = c => {
			const s = camp.party.find(p => p.id === c.id)?.status;
			return h("button", {class: `pickcard ${pick === c.id ? "pickcard--on" : ""}`, on: {click: () => { pick = c.id; render(); }}}, av(c),
				h("span", {class: "chartile__txt"}, h("b", null, c.name || "Unnamed"), h("span", {class: "tile__sub"}, c.classes || "no class yet"),
<<<<<<< HEAD
					s ? h("span", {class: "tile__sub"}, s.dead ? "fallen" : `${s.hp}/${s.maxHp} HP`) : null));
=======
					s ? h("span", {class: "tile__sub"}, s.dead ? "✝ fallen" : `${s.hp}/${s.maxHp} HP`) : null));
>>>>>>> fb9087245e69bcee9e7812e59d4172e079a84e9c
		};
		const chosen = all.find(c => c.id === pick);
		fill($("#main"),
			h("div", {class: "camp"},
				h("div", {class: "note"}, "CAMPAIGN"),
				h("h1", null, camp.name),
				camp.description ? h("p", {class: "muted", style: {margin: 0}}, camp.description) : null,
				h("div", {class: "party"},
					camp.room ? h("span", {class: "badge badge--live"}, `Fight in progress${camp.fight ? `: ${camp.fight}` : ""}`) : h("span", {class: "badge"}, "Waiting for the DM to start a fight"),
					h("span", {class: "badge"}, `${camp.fights} fights`), h("span", {class: "badge"}, `${camp.party.length} heroes`))),

			h("div", {class: "steps"},
				h("div", {class: `step ${name ? "step--done" : "step--on"}`}, h("b", null, "1"), "Your name"),
				h("div", {class: `step ${pick ? "step--done" : name ? "step--on" : ""}`}, h("b", null, "2"), "Your hero"),
				h("div", {class: `step ${name && pick ? "step--on" : ""}`}, h("b", null, "3"), "Play")),

			h("section", {class: "sect", style: {marginTop: "10px"}},
				h("label", {class: "field", style: {maxWidth: "380px"}}, "What should the table call you?",
					h("input", {value: name, maxlength: 30, placeholder: "Your name", on: {input: e => { name = e.target.value; }, change: () => render()}}))),

			h("section", {class: "sect"},
				h("div", {class: "sect__head"}, h("div", null, h("h2", null, "Choose your hero"), h("p", null, "A hero of this campaign, one you made before, or a new one.")))),
			h("div", {class: "pick"},
				camp.party.map(c => card(all.find(x => x.id === c.id) || c)),
				h("button", {class: "pickcard pickcard--action", on: {click: upload}}, h("div", {class: "ph"}, "⇪"), h("span", {class: "chartile__txt"}, h("b", null, "Upload a character"), h("span", {class: "tile__sub"}, ".json of the 5etools Characters builder"))),
				h("a", {class: "pickcard pickcard--action", style: {textDecoration: "none"}, href: `/characters.html?new=1&back=${encodeURIComponent(location.pathname)}`}, h("div", {class: "ph"}, "✚"), h("span", {class: "chartile__txt"}, h("b", null, "Create a new hero"), h("span", {class: "tile__sub"}, "in the 5etools builder, then come back")))),
			others.length ? h("div", {style: {marginTop: "12px"}},
				h("button", {class: "linkbtn", on: {click: () => { showAll = !showAll; render(); }}}, showAll ? "Hide the other characters" : `Use one of my other characters (${others.length})…`),
				showAll ? h("div", {class: "pick", style: {marginTop: "10px"}}, others.map(card)) : null) : null,

			chosen ? h("div", {class: "linkbox", style: {marginTop: "14px", padding: "6px 6px 6px 12px"}},
				h("span", {style: {flex: 1}}, "Playing ", h("b", null, chosen.name), chosen.token ? "" : h("span", {class: "note"}, " · no top-down token yet")),
				h("button", {class: "bigbtn bigbtn--ghost bigbtn--sm", on: {click: () => token(chosen)}}, chosen.token ? "Change token" : "Upload token"),
				h("a", {class: "bigbtn bigbtn--ghost bigbtn--sm", href: `/characters.html?view=${encodeURIComponent(chosen.id)}&back=${encodeURIComponent(location.pathname)}`}, "Sheet")) : null,

			h("div", {style: {marginTop: "22px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap"}},
				h("button", {class: "bigbtn bigbtn--blue", disabled: !name.trim() || !pick, on: {click: go}}, camp.room ? "Join the fight →" : "Join the campaign →"),
				!name.trim() ? h("span", {class: "note"}, "Write your name") : !pick ? h("span", {class: "note"}, "Pick a hero") : null),
			h("div", {id: "wait"}));
	}

	async function upload () {
		const f = await pickFile("application/json,.json"); if (!f) return;
		try {
			const c = JSON.parse(await f.text());
			if (!c || typeof c !== "object" || !Array.isArray(c.classes)) throw new Error("This is not a character of the 5etools Characters builder");
			c.id = c.id && /^[A-Za-z0-9_-]{1,64}$/.test(c.id) ? c.id : uid();
			await api.put("characters", c);
			toast(`${c.name} uploaded`); pick = c.id; await load();
		} catch (e) { toast(e.message); }
	}
	async function token (c) {
		const f = await pickFile("image/png,image/webp,image/jpeg"); if (!f) return;
		try {
			const full = await api.get("characters", c.id);
			full.token = await api.image(f, c.name || "pc", 512);
			await api.put("characters", full); toast("Token saved"); await load();
		} catch (e) { toast(e.message); }
	}
	async function go () {
		store.set("name", name.trim());
		store.set(`campaign:${id}`, {charId: pick, name: name.trim(), key});
		const r = await fetch(capi("/join"), {method: "POST", body: JSON.stringify({charId: pick})});
		if (!r.ok) { toast((await r.json().catch(() => ({}))).error || "Could not join"); return; }
		const j = await r.json();
		if (j.room) { location.href = `/?room=${j.room}&campaign=${encodeURIComponent(id)}`; return; }
		// no fight yet: wait for the DM, then go in by ourselves
		fill($("#wait"), h("div", {class: "waiting", style: {marginTop: "16px"}}, h("div", {class: "spinner"}),
			h("div", null, h("b", null, "You're in the party!"), h("div", {class: "note"}, "Waiting for the DM to start a fight: this page opens it as soon as it begins."))));
		clearInterval(waitT);
		waitT = setInterval(async () => {
			const x = await fetch(capi()).catch(() => null);
			if (x && x.status === 403) { clearInterval(waitT); load(); return; }
			const c = x && await x.json().catch(() => null);
			if (c?.room) { clearInterval(waitT); location.href = `/?room=${c.room}&campaign=${encodeURIComponent(id)}`; }
		}, 3000);
	}

	load();
})();
