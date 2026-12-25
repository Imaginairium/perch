/* Small rules that the server and the page both follow, so they always agree. */

/* Does this file get the full Discord embed? A choice made for one file wins over Settings. */
export const embeds = (m, s) => (typeof m.embed === 'boolean' ? m.embed : s.embed && (s.embedFor === 'all' || m.kind === 'video'));

/* Discord hides the address above a lone picture by itself, but never above a video. Written as
   [text](address), it shows the text instead. A locked file's name stays private. */
export function forPasting(m, url, s) {
  if (m.kind !== 'video' || m.locked || s.videoLink === 'plain') return url;
  const name = m.name.replace(/[[\]\\`*_~|<>]/g, ' ').replace(/https?:\/\/\S*/gi, ' ').replace(/\s+/g, ' ').trim() || 'Video';
  return `[${s.videoLink === 'name' ? name : '\u2800'}](${url})`;
}
