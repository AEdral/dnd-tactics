/* Small helpers shared by the DM's tool pages (maps, dungeons, characters) */
(function () {
	const h = (tag, attrs, ...kids) => {
		const el = document.createElement(tag);
		for (const [k, v] of Object.entries(attrs || {})) {
			if (v == null || v === false) continue;
			if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
			else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
			else if (k in el && !["list", "form", "type"].includes(k) && typeof v !== "string") el[k] = v;
			else el.setAttribute(k, v === true ? "" : v);
		}
		const add = c => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
		kids.forEach(add);
		return el;
	};
	const $ = s => document.querySelector(s);
	/** replaceChildren that accepts nested arrays and skips null / false */
	const fill = (el, ...kids) => { el.replaceChildren(); const add = c => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); }; kids.forEach(add); return el; };
	const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
	const api = {
		list: kind => fetch(`/api/lib/${kind}`).then(r => r.json()),
		get: (kind, id) => fetch(`/api/lib/${kind}/${id}`).then(r => r.ok ? r.json() : null),
		put: (kind, obj) => fetch(`/api/lib/${kind}/${obj.id}`, {method: "PUT", body: JSON.stringify({...obj, updatedAt: Date.now()})}).then(async r => { if (!r.ok) throw new Error((await r.json()).error || r.status); return r.json(); }),
		del: (kind, id) => fetch(`/api/lib/${kind}/${id}`, {method: "DELETE"}).then(r => r.json()),
		/** uploads a picture, shrunk in the browser to `max` px; returns its URL */
		async image (file, name, max = 512) {
			const im = await createImageBitmap(file);
			const k = Math.min(1, max / Math.max(im.width, im.height));
			const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
			c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
			const blob = await new Promise(r => c.toBlob(r, "image/png"));
			const r = await fetch(`/api/libimage?name=${encodeURIComponent(name || "img")}`, {method: "POST", body: blob});
			if (!r.ok) throw new Error(await r.text());
			return (await r.json()).url;
		},
	};
	const pickFile = accept => new Promise(res => {
		const inp = h("input", {type: "file", accept, style: "display:none"});
		document.body.append(inp);
		inp.onchange = () => { res(inp.files[0] || null); inp.remove(); };
		inp.click();
	});
	let toastT = null;
	const toast = msg => {
		let t = $("#toast");
		if (!t) { t = h("div", {id: "toast", class: "toast"}); document.body.append(t); }
		t.textContent = msg; t.classList.remove("hidden");
		clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 2600);
	};
	/** the navigation bar of the DM's tools (players, who reach the Characters page from a campaign, see only the way back) */
	const nav = current => {
<<<<<<< HEAD
		const el = h("nav", {class: "nav"}, h("a", {class: "nav__brand", href: "/"}, "D&D Tactics"));
=======
		const el = h("nav", {class: "nav"}, h("a", {class: "nav__brand", href: "/"}, "⚔ D&D Tactics"));
>>>>>>> fb9087245e69bcee9e7812e59d4172e079a84e9c
		fetch("/api/me").then(r => r.json()).then(me => {
			if (!me.dm) return;
			el.append(...[["/dm.html", "Home"], ["/dungeons.html", "Campaigns"], ["/maps.html", "Maps"], ["/characters.html", "Characters"]]
				.map(([href, l]) => h("a", {href, class: `nav__a ${current === l || (current === "Dungeons" && l === "Campaigns") ? "nav__a--on" : ""}`}, l)),
			h("button", {class: "nav__a nav__out", title: "Log out", on: {click: async () => { await fetch("/api/dm/logout", {method: "POST"}); location.href = "/"; }}}, "Log out"));
		}).catch(() => {});
		return el;
	};
	window.UI = {h, $, fill, uid, api, pickFile, toast, nav};
})();
