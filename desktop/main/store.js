/* Settings and the sign-in, kept in one small file. The key to your Perch is encrypted by Windows. */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const DEFAULTS = {
  shortcut: 'Alt+G',
  autoFav: true,          // new GIFs become favorites
  paste: 'file',          // 'file': just the GIF, 'page': the link with your Discord embed
  play: 'auto',           // which GIFs move: 'auto' (small ones), 'hover', 'all'
  startup: true,          // start with Windows
  account: null,          // { base, key }
  since: null,            // GIFs uploaded after this moment are new
  used: {},               // id -> when you last picked it
  size: [480, 600],
  quiet: false,           // the next start follows an update, so stay out of the way
};

export class Store {
  constructor(file, vault) {
    this.file = file;
    this.vault = vault;
    let saved = {};
    try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first start, or a damaged file: use the defaults */ }
    this.data = { ...DEFAULTS, ...saved };
  }
  get(key) { return this.data[key]; }
  set(values) {
    Object.assign(this.data, values);
    writeFileSync(`${this.file}.new`, JSON.stringify(this.data));
    renameSync(`${this.file}.new`, this.file); // never half a file, even if the PC loses power
  }
  /* The saved sign-in, or null. Fails when it can't be read here, such as after copying it from another PC. */
  async account() {
    const a = this.data.account;
    return a && { base: a.base, token: await this.vault.open(a.key) };
  }
  async signIn(base, token) { this.set({ account: { base, key: await this.vault.seal(token) }, since: null, used: {} }); }
  signOut() { this.set({ account: null, since: null, used: {} }); }
  use(id) {
    const recent = Object.entries({ ...this.data.used, [id]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, 500);
    this.set({ used: Object.fromEntries(recent) });
  }
}
