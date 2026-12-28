/* Sends GIFs to a Discord channel of yours, through a webhook you made there. That is Discord's own way for
   programs to post, so your account stays out of it. In the channel, the star on a GIF is one click away. */
const LINK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const SETTLE = 3000; // a new GIF gets a moment, in case Perch is about to make a lighter copy for Discord
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const clean = (typed) => { const link = String(typed).trim().replace(/[?#].*$/, '').replace(/\/$/, ''); return LINK.test(link) ? link : null; };

export async function checkWebhook(fetch, typed) {
  const link = clean(typed);
  if (!link) throw new Error('That isn’t a Discord webhook link. It starts with https://discord.com/api/webhooks/');
  const res = await fetch(link, { signal: AbortSignal.timeout(12000) }).catch(() => { throw new Error('Can’t reach Discord right now. Try again.'); });
  if (!res.ok) throw new Error('Discord doesn’t know that webhook. Copy its link again.');
  return { link, name: String((await res.json()).name || 'Webhook') };
}

export class Channel {
  /* options() gives { on, send, webhook }. posted() and setPosted() remember what the channel had already. */
  constructor({ fetch, options, posted, setPosted, link, changed, gone, settle = SETTLE, again = 6e4 }) {
    Object.assign(this, { fetch, options, posted, setPosted, link, changed, gone, settle, again });
    this.seen = new Map();
    this.status = '';
  }
  say(text) { this.status = text; this.changed(); }

  wanted(items) {
    const { send } = this.options();
    return items.filter((m) => m.kind === 'gif' && !m.locked && (send === 'fav' ? m.fav : m.source !== 'phone'));
  }
  /* Call whenever the list of files changes. Sends what's new, once each, oldest first. */
  async sync(items) {
    this.items = items;
    const { on, send, webhook } = this.options();
    if (!on || !webhook || send === 'ask' || this.busy) return;
    this.busy = true;
    clearTimeout(this.timer);
    let wait = 0;
    try {
      if (this.posted() === null) return this.setPosted(this.wanted(items).map((m) => m.id)); // what's there already stays home
      const had = new Set(this.posted());
      for (const m of this.wanted(items).filter((x) => !had.has(x.id)).sort((a, b) => a.created - b.created)) {
        if (!this.seen.has(m.id)) this.seen.set(m.id, Date.now());
        const left = this.seen.get(m.id) + this.settle - Date.now();
        if (left > 0 || m.preparing != null) { wait = Math.max(wait, left, 500); continue; }
        await this.send(m);
        this.seen.delete(m.id);
      }
    } catch (err) {
      if (!err.gone) { wait = this.again; this.say('Discord didn’t answer. Trying again soon.'); }
    } finally {
      this.busy = false;
      if (wait) this.timer = setTimeout(() => this.sync(this.items), wait);
      else if (this.items !== items) this.sync(this.items); // it changed while we were sending
    }
  }
  async send(m) {
    const { webhook } = this.options();
    for (let tries = 0; ; tries++) {
      const res = await this.fetch(webhook, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ content: this.link(m.id), username: 'Perch' }),
      });
      if (res.ok) break;
      if (res.status === 429 && tries < 5) { await sleep(Math.min(30, Number((await res.json().catch(() => ({}))).retry_after) || 2) * 1000); continue; }
      if (res.status === 401 || res.status === 404) { this.gone(); throw Object.assign(new Error('That webhook was deleted in Discord'), { gone: true }); }
      throw new Error('Discord didn’t take it. Try again in a bit.');
    }
    if (this.posted() && !this.posted().includes(m.id)) this.setPosted([...this.posted(), m.id]);
    this.say(`Last sent: ${m.name}`);
  }
}
