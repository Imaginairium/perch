/* Short links: /name sends people to another address. They share one set of names with uploads. */
import { db, settings } from './db.js';
import { newId, nameTaken } from './media.js';

const RESERVED = new Set(['api', 'health', 'delete', 'robots', 'favicon']);
const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

function address(input) {
  let text = String(input || '').trim();
  if (text && !/^[a-z][a-z\d+.-]*:/i.test(text.replace(/^[^/:]+:\d+/, ''))) text = `https://${text}`; // "example.com/page" is fine too
  let url;
  try { url = new URL(text); } catch { throw bad("That address doesn't look right"); }
  if (!/^https?:$/.test(url.protocol) || (!url.hostname.includes('.') && url.hostname !== 'localhost' && !url.hostname.startsWith('['))) throw bad('Use a web address, such as https://example.com');
  if (url.href.length > 4000) throw bad('That address is too long');
  return url.href;
}
function ending(name) {
  const id = String(name).trim();
  if (!/^[\w-]{1,60}$/.test(id)) throw bad('Use only letters, numbers, - and _ in the ending');
  if (RESERVED.has(id.toLowerCase())) throw bad('The site itself uses that ending, so pick another');
  if (nameTaken(id)) throw bad('That ending is already in use', 409);
  return id;
}

const byId = db.prepare('SELECT * FROM links WHERE id = ?');
export const getLink = (id) => byId.get(id);
export const listLinks = () => db.prepare('SELECT * FROM links ORDER BY created DESC').all();
export function addLink({ url, name }) {
  const to = address(url);
  const style = settings().linkStyle;
  const id = name && String(name).trim() ? ending(name) : newId(style === 'name' || style === 'date' ? 'short' : style);
  db.prepare('INSERT INTO links (id, url, created) VALUES (?, ?, ?)').run(id, to, Date.now());
  return getLink(id);
}
export function editLink(id, url) {
  db.prepare('UPDATE links SET url = ? WHERE id = ?').run(address(url), id);
  return getLink(id);
}
export const removeLink = (id) => db.prepare('DELETE FROM links WHERE id = ?').run(id);
export const countLink = (id) => db.prepare('UPDATE links SET opens = opens + 1 WHERE id = ?').run(id);
