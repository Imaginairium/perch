import { kv } from './db.js';

/* What Discord fetched lately and how quickly, for the Storage page and for the "Automatic" quality.
   Kept in memory, apart from the last few speeds. */
const visits = new Map(); // file id -> { at, page, bytes, ms }
const isDiscord = (req) => /Discordbot/i.test(req.headers['user-agent'] || '');
export function watchDiscord(req, reply) {
  if (req.method !== 'GET' || !isDiscord(req)) return;
  const id = /^\/(?:-\/(?:discord|thumb)\/)?([\w-]+)/.exec(req.url)?.[1];
  const { socket } = req.raw;
  const start = performance.now();
  const before = socket.bytesWritten;
  reply.raw.once('close', () => {
    if (!id || reply.statusCode >= 400) return;
    const ms = Math.max(1, Math.round(performance.now() - start));
    const bytes = socket.bytesWritten - before;
    const seen = visits.get(id) || {};
    visits.delete(id); // moves it to the end
    const page = /^text\/html/.test(reply.getHeader('content-type') || '');
    visits.set(id, { ...seen, at: Date.now(), ...(page ? { page: ms } : bytes > (seen.bytes || 0) && { bytes, ms }) });
    if (visits.size > 30) visits.delete(visits.keys().next().value);
    if (bytes > 1.5e6) kv.set('discordSpeeds', [...(kv.get('discordSpeeds') || []), Math.round((bytes * 8) / ms / 100) / 10].slice(-9));
  });
}
/* The middle of the last few downloads, in megabits per second. */
export function discordSpeed() {
  const all = [...(kv.get('discordSpeeds') || [])].sort((a, b) => a - b);
  return all.length ? all[all.length >> 1] : null;
}
export const recentVisits = () => [...visits].map(([id, v]) => ({ id, ...v })).reverse().slice(0, 6);
