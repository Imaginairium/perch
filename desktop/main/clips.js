/* Uploads new videos and GIFs from a folder, such as the one Medal saves clips in. The files themselves stay where they are. */
import { randomUUID } from 'node:crypto';
import { openAsBlob, watch } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const KINDS = /\.(mp4|webm|mov|mkv|gif)$/i;

export class Clips {
  /* options() gives { on, folder, since }. done() and setDone() remember which files went up. */
  constructor({ options, done, setDone, upload, changed, sent, failed, calm = 5000, every = 6e4 }) {
    Object.assign(this, { options, done, setDone, upload, changed, sent, failed, calm, every });
    this.sizes = new Map(); // path -> what it looked like last time, and since when
    this.tries = new Map();
    this.status = '';
  }
  say(text) { this.status = text; this.changed(); }
  restart() {
    this.stop();
    const { on, folder } = this.options();
    if (!on || !folder) return;
    this.running = true;
    try {
      this.watcher = watch(folder, { recursive: true }, () => this.soon(500));
      this.watcher.on('error', () => this.watcher?.close());
    } catch { /* the regular look below finds new files, too */ }
    this.soon(0);
  }
  stop() { this.running = false; this.watcher?.close(); this.watcher = null; clearTimeout(this.timer); this.due = 0; this.say(''); }
  soon(ms) {
    if (!this.running || (this.due && this.due <= Date.now() + ms)) return;
    clearTimeout(this.timer);
    this.due = Date.now() + ms;
    this.timer = setTimeout(() => { this.due = 0; this.look(); }, ms);
  }

  async fresh() {
    const { folder, since } = this.options();
    const done = new Set(this.done());
    const names = (await readdir(folder, { recursive: true })).filter((n) => KINDS.test(n) && !n.split(path.sep).some((part) => /^[.~]/.test(part)));
    const found = [];
    for (const n of names) {
      const file = path.join(folder, n);
      if (done.has(file)) continue;
      const s = await stat(file).catch(() => null);
      if (s?.isFile() && s.size && Math.max(s.birthtimeMs, s.mtimeMs) > since) found.push({ file, mark: `${s.size} ${s.mtimeMs}`, at: s.mtimeMs });
    }
    return found.sort((a, b) => a.at - b.at);
  }
  /* A clip that is still being written keeps growing, so it only goes up once it has been the same for a while. */
  async look() {
    if (this.busy) { this.more = true; return; }
    this.busy = true;
    this.more = false;
    let wait = this.every;
    try {
      const found = await this.fresh();
      if (/folder/.test(this.status)) this.say('');
      for (const { file, mark } of found) {
        const before = this.sizes.get(file);
        if (before?.mark !== mark) this.sizes.set(file, { mark, at: Date.now() });
        const left = this.sizes.get(file).at + this.calm - Date.now();
        if (left > 0) { wait = Math.min(wait, left + 50); continue; }
        if (!this.running) return;
        await this.send(file);
      }
    } catch (err) {
      if (err.code === 'ENOENT') this.say('Can’t find that folder right now.');
      else this.say(`${err.message} Trying again soon.`);
    } finally {
      this.busy = false;
      this.soon(this.more ? Math.min(wait, 500) : wait);
    }
  }
  async send(file) {
    const name = path.basename(file);
    const id = this.tries.get(file)?.id || randomUUID(); // the same for every try, so a lost answer never means two copies
    this.say(`Uploading ${name}…`);
    try {
      const answer = await this.upload(await openAsBlob(file), name, id);
      this.finish(file);
      this.say(`Last uploaded: ${name}`);
      this.sent(answer);
    } catch (err) {
      const count = (this.tries.get(file)?.count || 0) + 1;
      this.tries.set(file, { id, count });
      if (err.status === 413 || (err.status === 415 && count >= 3)) { // it won't get better by itself
        this.finish(file);
        this.say(`${name} wasn’t uploaded. ${err.message}.`);
        this.failed(name, err.message);
      } else throw err;
    }
  }
  finish(file) {
    this.sizes.delete(file);
    this.tries.delete(file);
    this.setDone([...this.done(), file].slice(-3000));
  }
}
