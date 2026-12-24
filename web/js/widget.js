// The floating widget of the Mac app, in a window of its own above other apps.
import { render, useEffect, useRef, useState } from '/lib/preact.js';
import { connect, desktop } from './data.js';
import { useLive } from './island.js';
import { Strip } from './strip.js';
import { Safe, html } from './ui.js';

document.documentElement.dataset.look = 'dark';

/** Where the strip rests in this window, towards which side of the screen, and which part of the window is on the screen. */
const middle = () => ({ side: 'right', x: innerWidth / 2, y: innerHeight / 2, top: 0, bottom: innerHeight });
let heard = null, hear = null;
desktop?.onWidgetPlace((p) => { heard = p; hear?.(p); });
function usePlace() {
  const [place, setPlace] = useState(heard || middle());
  useEffect(() => { hear = setPlace; if (heard) setPlace(heard); return () => { hear = null; }; }, []);
  return place;
}

function Widget() {
  const live = useLive(), place = usePlace();
  const ref = useRef();
  useEffect(() => {
    // The window is larger than the strip, so clicks beside it have to reach the app underneath.
    let inside = null;
    const move = (e) => { const now = !!document.elementFromPoint(e.clientX, e.clientY)?.closest('.strip, .strip-near'); if (now !== inside) { inside = now; desktop?.widgetHit(now); } };
    const out = () => { if (inside !== false) { inside = false; desktop?.widgetHit(false); } };
    let start = null;
    const down = (e) => { if (e.button === 0 && e.target.closest('.strip-small, .strip-near')) start = { x: e.screenX, y: e.screenY, id: e.pointerId, on: false }; };
    const drag = (e) => { if (start && !start.on && Math.hypot(e.screenX - start.x, e.screenY - start.y) > 5) { start.on = true; ref.current.setPointerCapture(start.id); desktop?.widgetDrag(true); } };
    const up = () => { if (start?.on) { desktop?.widgetDrag(false); const eat = (c) => { c.stopPropagation(); c.preventDefault(); }; addEventListener('click', eat, { capture: true, once: true }); setTimeout(() => removeEventListener('click', eat, true), 80); } start = null; };
    addEventListener('pointermove', move); document.addEventListener('pointerleave', out);
    addEventListener('pointerdown', down); addEventListener('pointermove', drag); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }, []);
  return html`<div class="widget-stage" role="main" ref=${ref}>${live && html`<${Safe} quiet when=${[live]}><${Strip} live=${live} place=${place} onSize=${(s) => desktop?.widgetSize(s)} onOpen=${(to) => desktop?.openMain(to)} /><//>`}</div>`;
}
connect('widget');
render(html`<${Widget} />`, document.getElementById('app'));
