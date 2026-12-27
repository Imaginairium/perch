/* Which files to show, in what order, and where each one goes. No page needed, so it's easy to test. */
export function choose(items, used, { tab, search }) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const when = (m) => Math.max(used[m.id] || 0, m.created); // what you just made or just used comes first
  return items
    .filter((m) => (tab === 'all' || (tab === 'fav' ? m.fav : m.kind === 'gif')) && words.every((w) => m.name.toLowerCase().includes(w)))
    .sort((a, b) => when(b) - when(a));
}

/* Columns of equal width, each file going to the shortest one. */
export function arrange(list, width, gap = 8, ideal = 210) {
  const columns = Math.max(2, Math.round(width / ideal));
  const w = (width - gap * (columns - 1)) / columns;
  const ends = Array(columns).fill(0);
  const places = list.map((m) => {
    const column = ends.indexOf(Math.min(...ends));
    const h = Math.round(w * Math.min(1.7, Math.max(0.4, m.h / m.w || 1)));
    const place = { column, x: column * (w + gap), y: ends[column], w, h };
    ends[column] += h + gap;
    return place;
  });
  return { places, height: Math.max(0, ...ends) - (list.length ? gap : 0) };
}

/* The file an arrow key leads to. */
export function step(places, from, key) {
  const at = places[from];
  if (!at) return places.length ? 0 : -1;
  const middle = at.y + at.h / 2;
  let best = from, score = Infinity;
  places.forEach((p, i) => {
    const fits = { ArrowUp: p.column === at.column && p.y < at.y, ArrowDown: p.column === at.column && p.y > at.y, ArrowLeft: p.column === at.column - 1, ArrowRight: p.column === at.column + 1 }[key];
    const far = Math.abs(p.y + p.h / 2 - middle);
    if (fits && far < score) { best = i; score = far; }
  });
  return best;
}

/* The pressed keys as a shortcut's name, such as Ctrl+Shift+G. Null until it is complete. */
export function shortcutFrom(e) {
  const key = /^(Key|Digit)(.)$/.exec(e.code)?.[2] || (/^F\d+$/.test(e.code) && e.code)
    || { Space: 'Space', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\' }[e.code];
  const held = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  if (!key || (!/^F\d+$/.test(key) && !held.some((k) => k !== 'Shift'))) return null; // a plain letter would swallow your typing
  return [...held, key].join('+');
}
