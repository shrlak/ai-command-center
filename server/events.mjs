// One live stream to every open page.
const clients = new Map();
/** kind: 'main' for the app's window, 'widget' for the floating widget. A page that nobody can see closes its stream. */
export function subscribe(res, kind = 'main') {
  clients.set(res, kind);
  for (const fn of arrivals) fn(kind);
  res.on('close', () => clients.delete(res));
}
const listeners = new Set(), arrivals = new Set();
/** For the parts of the app that aren't a page, such as the menu bar. */
export const listen = (fn) => listeners.add(fn);
export const onArrival = (fn) => arrivals.add(fn);
/** Who is looking right now: 'main', 'widget' or null. */
export const watching = () => { const kinds = [...clients.values()]; return kinds.includes('main') ? 'main' : kinds[0] || null; };
export function emit(type, data = {}) {
  for (const fn of listeners) fn(type, data);
  if (!clients.size) return;
  const line = `data: ${JSON.stringify({ type, ...data })}\n\n`;
  for (const c of clients.keys()) c.write(line);
}
setInterval(() => { for (const c of clients.keys()) c.write(': keep-alive\n\n'); }, 25_000).unref();
