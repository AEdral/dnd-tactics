/* Touch for the map canvases (game and map editor): two fingers pan and pinch-zoom; one finger either pans
 * (game: a tap is a click, and the DM drags tokens during setup) or draws (map editor: it acts as the left mouse button).
 * The page keeps working with mouse events only: touches are turned into the same mouse events it already handles. */
(function () {
	function attach (cv, {view, redraw, oneFinger = "pan", minS = 8, maxS = 120, isDragging = () => false}) {
		cv.style.touchAction = "none";
		let t1 = null;          // one finger: {x, y, moved, down, timer}
		let pinch = null;       // two fingers: {d, mx, my, s, ox, oy}
		let pinched = false;    // until every finger is lifted, after a pinch nothing is a tap or a stroke
		const mouse = (type, x, y) => cv.dispatchEvent(new MouseEvent(type, {clientX: x, clientY: y, button: 0, buttons: type === "mouseup" ? 0 : 1, bubbles: true, cancelable: true}));
		const two = ts => { const [a, b] = [ts[0], ts[1]]; return {d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), mx: (a.clientX + b.clientX) / 2, my: (a.clientY + b.clientY) / 2}; };

		cv.addEventListener("touchstart", e => {
			e.preventDefault();
			if (e.touches.length >= 2) {
				// a second finger: whatever the first one started is cancelled (a stroke not yet begun is dropped)
				if (t1) { clearTimeout(t1.timer); if (t1.down) mouse("mouseup", t1.x, t1.y); t1 = null; }
				const v = view(); const g = two(e.touches);
				pinch = {...g, s: v.s, ox: v.ox, oy: v.oy}; pinched = true;
				return;
			}
			if (pinched) return;
			const t = e.touches[0];
			t1 = {x: t.clientX, y: t.clientY, sx: t.clientX, sy: t.clientY, moved: false, down: false, timer: null, v: {...view()}};
			if (oneFinger === "mouse") {
				// the editor's tools start a moment later, so that a pinch does not paint a square first
				t1.timer = setTimeout(() => { if (t1 && !t1.down) { t1.down = true; mouse("mousedown", t1.sx, t1.sy); if (t1.moved) mouse("mousemove", t1.x, t1.y); } }, 90);
			} else {
				mouse("mousemove", t.clientX, t.clientY);      // the square under the finger is the one shown
				mouse("mousedown", t.clientX, t.clientY);              // the DM may pick up a token (setup)
				t1.down = true;
			}
		}, {passive: false});

		cv.addEventListener("touchmove", e => {
			e.preventDefault();
			if (pinch && e.touches.length >= 2) {
				const g = two(e.touches); const r = cv.getBoundingClientRect(); const v = view();
				const ns = Math.max(minS, Math.min(maxS, pinch.s * g.d / pinch.d));
				const px = pinch.mx - r.left; const py = pinch.my - r.top;
				v.s = ns;
				v.ox = (g.mx - r.left) - (px - pinch.ox) * ns / pinch.s;
				v.oy = (g.my - r.top) - (py - pinch.oy) * ns / pinch.s;
				redraw(); return;
			}
			if (!t1) return;
			const t = e.touches[0];
			t1.x = t.clientX; t1.y = t.clientY;
			if (Math.hypot(t1.x - t1.sx, t1.y - t1.sy) > 8) t1.moved = true;
			if (oneFinger === "mouse") { if (t1.down) mouse("mousemove", t1.x, t1.y); return; }
			if (isDragging()) { mouse("mousemove", t1.x, t1.y); return; }
			if (t1.moved) { const v = view(); v.ox = t1.v.ox + t1.x - t1.sx; v.oy = t1.v.oy + t1.y - t1.sy; redraw(); }
		}, {passive: false});

		const end = e => {
			e.preventDefault();
			if (e.touches.length === 0) { pinch = null; }
			else if (e.touches.length === 1 && pinch) { pinch = null; return; }
			if (!t1) { if (!e.touches.length) pinched = false; return; }
			const t = t1; t1 = null; clearTimeout(t.timer);
			if (oneFinger === "mouse") {
				if (!t.down) mouse("mousedown", t.sx, t.sy);          // a quick tap: one square
				mouse("mouseup", t.x, t.y);
			} else {
				const dragged = isDragging() && t.moved;
				mouse("mouseup", t.x, t.y);
				if (!t.moved && !dragged) mouse("click", t.sx, t.sy);   // a tap
			}
			if (!e.touches.length) pinched = false;
		};
		cv.addEventListener("touchend", end, {passive: false});
		cv.addEventListener("touchcancel", end, {passive: false});
	}
	const isTouch = () => matchMedia("(pointer: coarse)").matches;
	window.DTTouch = {attach, isTouch};
})();
