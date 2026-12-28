/* Talks to your Perch: signs in, keeps the list of files up to date, and favorites new GIFs. */
import { EventEmitter } from 'node:events';

const QUIET = 7e4; // Perch says something every 25 seconds, so this long without a word means the line is dead
const isHome = (host) => !host.includes('.') || /\.(local|lan|home|internal)$/i.test(host)
  || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(\.\d+)+$/.test(host);
export const isPublic = (address) => { const u = new URL(address); return u.protocol === 'https:' && !isHome(u.hostname); };
const problem = (message, code) => Object.assign(new Error(message), { code });

/* What someone typed, as the addresses worth trying. */
export function addresses(typed) {
  const text = String(typed).trim().replace(/^(https?):\/*/i, '$1://');
  const full = /^https?:\/\//i.test(text) ? [text] : [`https://${text}`, `http://${text}`];
  try {
    return full.map((a) => new URL(a)).filter((u) => u.protocol === 'https:' || isHome(u.hostname)).map((u) => u.origin);
  } catch { return []; }
}

export async function signIn(fetch, typed, password, device) {
  const tries = addresses(typed);
  if (!tries.length) throw problem(/^http:/i.test(typed) ? 'Use the https:// address, so your password can’t be read on the way' : 'That doesn’t look like an address');
  let base, why;
  for (const address of tries) {
    try {
      const res = await fetch(`${address}/api/me`, { signal: AbortSignal.timeout(12000) });
      const me = await res.json().catch(() => null);
      if (!me?.state) { why = 'There is no Perch at that address'; continue; }
      if (me.state === 'setup') throw problem('Open your Perch in a browser first and choose a password', 'setup');
      base = new URL(res.url || address).origin; // where it led, if it sent us on
      if (!addresses(base).length) throw problem('Use the https:// address, so your password can’t be read on the way', 'plain');
      break;
    } catch (err) {
      if (err.code === 'setup' || err.code === 'plain') throw err;
      why ??= 'Can’t reach that address. Check it and your connection.';
    }
  }
  if (!base) throw problem(why);
  const res = await fetch(`${base}/api/devices`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password, name: device }), signal: AbortSignal.timeout(20000),
  }).catch(() => { throw problem('The connection dropped. Try again.'); });
  const body = await res.json().catch(() => ({}));
  if (res.status === 404) throw problem('Your Perch is too old for this app. Update it in Dockge first.');
  if (!res.ok || !body.token) throw problem(body.error || 'Perch didn’t answer as expected');
  return { base, token: body.token };
}

export class Perch extends EventEmitter {
  /* since() and setSince() remember which GIFs are new. autoFav() is the setting. */
  constructor({ fetch, base, token, autoFav, since, setSince }) {
    super();
    Object.assign(this, { fetch, base, token, autoFav, since, setSince });
    this.items = new Map();
    this.me = null;
    this.online = null; // not known yet
    this.wait = 1000;
    this.stopped = false;
  }

  async call(method, path, body, signal = AbortSignal.timeout(20000)) {
    const res = await this.fetch(this.base + path, {
      method, signal, redirect: 'error', // never carry the key to another address
      headers: { authorization: `Bearer ${this.token}`, 'x-perch': '1', ...(body && { 'content-type': 'application/json' }), ...(path === '/api/items' && this.tag && method === 'GET' && { 'if-none-match': this.tag }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (res.status === 401) { this.stop(); this.emit('out'); throw problem('Signed out', 'out'); }
    if (!res.ok && res.status !== 304) throw problem((await res.json().catch(() => ({}))).error || 'Something went wrong', res.status);
    return res;
  }
  async json(...args) { return (await this.call(...args)).json(); }

  start() { this.listen(); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.line?.abort(); }
  setOnline(on) { if (this.online !== on) { this.online = on; this.emit('change'); } }

  /* Everything at once. Costs next to nothing when nothing changed. */
  refresh() {
    this.refreshing ??= (async () => {
      const [me, res] = await Promise.all([this.json('GET', '/api/me'), this.call('GET', '/api/items')]);
      if (me.state !== 'in') { this.stop(); this.emit('out'); throw problem('Signed out', 'out'); } // this address answers everyone
      this.me = me;
      if (res.status !== 304) {
        this.items = new Map((await res.json()).map((m) => [m.id, m]));
        this.tag = res.headers.get('etag');
      }
      this.online = true;
      this.emit('change');
      this.favorite();
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /* One long-lived answer that tells us about changes. When it ends, start over, waiting longer each time. */
  async listen() {
    while (!this.stopped) {
      this.line = new AbortController();
      let alive;
      const listening = () => { clearTimeout(alive); alive = setTimeout(() => this.line.abort(), QUIET); };
      try {
        listening();
        const res = await this.call('GET', '/api/events', null, this.line.signal);
        await this.refresh(); // after the line is open, so nothing falls in between
        this.wait = 1000;
        const words = new TextDecoder();
        let text = '';
        for await (const chunk of res.body) {
          listening();
          text += words.decode(chunk, { stream: true });
          const parts = text.split('\n\n');
          text = parts.pop();
          parts.forEach((p) => this.hear(p));
        }
      } catch { /* the wait below covers every reason */ }
      clearTimeout(alive);
      this.line.abort();
      if (this.stopped) return;
      this.setOnline(false);
      await new Promise((go) => { this.go = go; this.timer = setTimeout(go, this.wait); });
      this.wait = Math.min(this.wait * 2, 6e4);
    }
  }
  /* After sleep, or when you open the picker: don't sit out the wait. */
  hurry() {
    if (this.online) return this.refresh().catch(() => this.line?.abort());
    this.wait = 1000;
    clearTimeout(this.timer);
    this.go?.();
  }

  hear(message) {
    const type = /^event: (.+)$/m.exec(message)?.[1];
    if (!['add', 'update', 'remove'].includes(type)) return;
    const data = JSON.parse(/^data: (.*)$/m.exec(message)[1]);
    this.tag = null; // the list changed, so ask for all of it next time
    if (type === 'remove') data.ids.forEach((id) => this.items.delete(id));
    else this.items.set(data.id, data);
    this.emit('change');
    if (type === 'add') this.favorite();
  }

  /* New GIFs become favorites, once each: one you take out of your favorites stays out.
     GIFs that arrived while this PC was off are caught up on in the same way. */
  async favorite() {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do {
        this.again = false;
        const all = [...this.items.values()];
        if (this.since() === null) { this.setSince(Math.max(0, ...all.map((m) => m.created))); continue; }
        for (const m of all.filter((x) => x.created > this.since()).sort((a, b) => a.created - b.created)) {
          if (this.autoFav() && m.kind === 'gif' && m.source !== 'phone' && !m.fav) {
            await this.edit(m.id, { fav: true }).catch((err) => { if (err.code !== 404) throw err; });
          }
          this.setSince(m.created);
        }
      } while (this.again);
    } catch { /* offline: the next refresh tries again */ } finally { this.busy = false; }
  }

  async edit(id, change) {
    const item = await this.json('PATCH', `/api/items/${encodeURIComponent(id)}`, change);
    this.items.set(id, item);
    this.tag = null;
    this.emit('change');
    return item;
  }

  /* Sends a file. Node's own fetch reads it from the disk bit by bit, so a long clip doesn't fill the memory. */
  async upload(blob, name, id) {
    const form = new FormData();
    form.append('file', blob, name);
    const res = await fetch(`${this.base}/api/upload`, { method: 'POST', redirect: 'error', body: form, headers: { authorization: `Bearer ${this.token}`, 'x-upload-id': id, 'user-agent': 'Perch (Windows)' } })
      .catch(() => { throw problem('Can’t reach your Perch.'); });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok || !answer.item) throw Object.assign(new Error(answer.error || 'Perch didn’t answer as expected.'), { status: res.status });
    if (answer.item.source === 'phone') await this.edit(answer.item.id, { source: 'pc' }).catch(() => {}); // servers before 0.10.1 take every app for a phone
    return answer;
  }

  /* The link to paste. Videos always use their page, which is what Discord can play. */
  link(id, how) {
    const m = this.items.get(id);
    return m && `${this.me.base}/${m.id}${how === 'file' && m.kind !== 'video' && !m.locked ? `.${m.ext}` : ''}`;
  }
}
