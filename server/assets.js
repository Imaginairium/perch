/* The page's own files. In the Docker image they are compressed once at start, kept in memory, and
   served from an address that changes with every update, so browsers keep them and never mix versions.
   While developing (NODE_ENV isn't "production") they come straight from the folder instead. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const root = path.join(import.meta.dirname, '..');
const web = path.join(root, 'web');
export const FONT_DIR = path.join(root, 'node_modules/@fontsource-variable/onest/files');
export const FONT = 'onest-latin-wght-normal.woff2';
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const live = process.env.NODE_ENV === 'production';
const files = new Map();
let base = '-/';
if (live) {
  const hash = createHash('sha256');
  const add = (name, raw) => {
    hash.update(name).update(raw);
    const small = name.endsWith('.woff2') ? {} : { br: zlib.brotliCompressSync(raw), gzip: zlib.gzipSync(raw, { level: 9 }) };
    files.set(name, { type: TYPES[path.extname(name)], raw, ...small });
  };
  for (const name of readdirSync(web).sort()) if (TYPES[path.extname(name)]) add(name, readFileSync(path.join(web, name)));
  add('font.woff2', readFileSync(path.join(FONT_DIR, FONT)));
  base = `-/v/${hash.digest('hex').slice(0, 12)}/`;
}

export const asset = (name) => `/${base}${name}`;
const readIndex = () => {
  const modules = readdirSync(web).filter((f) => f.endsWith('.js') && f !== 'share.js' && f !== 'app.js');
  return readFileSync(path.join(web, 'index.html'), 'utf8')
    .replace('</head>', `${modules.map((f) => `<link rel="modulepreload" href="-/${f}">`).join('\n')}\n</head>`)
    .replaceAll('"-/', `"${base}`);
};
const index = live && readIndex();
export const indexPage = () => index || readIndex();

const pick = (req, has) => {
  const ok = String(req.headers['accept-encoding'] || '');
  return ['br', 'gzip'].find((e) => has[e] && new RegExp(`\\b${e}\\b`).test(ok));
};
export function sendAsset(req, reply) {
  const file = files.get(req.params.file);
  if (!file) return reply.code(404).send({ error: 'Not found' });
  const fresh = req.url.startsWith(`/${base}`); // a page left open across an update still asks for the old address
  const how = pick(req, file);
  reply.type(file.type).header('vary', 'Accept-Encoding').header('cache-control', fresh ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (how) reply.header('content-encoding', how);
  return reply.send(file[how] || file.raw);
}

/* Pages and lists are compressed on the way out, off the main thread. */
const squeeze = { br: promisify(zlib.brotliCompress), gzip: promisify(zlib.gzip) };
const FAST = { br: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }, gzip: { level: 5 } };
export async function compress(req, reply, payload) {
  if (typeof payload !== 'string' || payload.length < 1500 || reply.hasHeader('content-encoding')) return payload;
  if (!/^(text\/html|application\/json)/.test(reply.getHeader('content-type') || '')) return payload;
  const how = pick(req, squeeze);
  if (!how) return payload;
  const out = await squeeze[how](payload, FAST[how]);
  const vary = reply.getHeader('vary');
  reply.header('vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding').header('content-encoding', how).header('content-length', out.length);
  return out;
}
