/* D&D Tactics: start the character builder of the 5etools Characters extension on the "Characters" page */
(async function () {
	const CS = globalThis.CS5E;
	try {
		const s = await CS.store.getSettings();
		CS.data.settings = {edition: s.edition || "classic", hoverDelay: s.hoverDelay !== false, roll20: false, adBlock: false, cloud: "server"};
		CS.render.hoverDelay = CS.data.settings.hoverDelay;
	} catch (e) { /* defaults */ }
	await CS.app.mount();
	CS.app.toggleDrawer(true);
	// links from the dungeon board: ?edit=<id> opens the builder, ?view=<id> the sheet, ?new=1 a new character
	const q = new URLSearchParams(location.search);
	if (q.get("new")) CS.app.newCharacter();
	const id = q.get("edit") || q.get("view");
	if (id) { const c = await CS.store.getLocal(id); if (c) CS.app.openChar(c, q.get("edit") ? "builder" : "sheet"); }
})();
