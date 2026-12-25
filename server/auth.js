import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db, kv, newKey } from './db.js';

const derive = promisify(scrypt);
const sha = (v) => createHash('sha256').update(v).digest('hex');
export const same = (a, b) => timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));
const SESSION_MS = 90 * 864e5;

export const hasPassword = () => Boolean(kv.get('password'));

async function hashNew(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: (await derive(password, salt, 64)).toString('hex') };
}
const matches = async (password, saved) => typeof password === 'string' && password.length <= 200
  && same((await derive(password, saved.salt, 64)).toString('hex'), saved.hash);

export async function setPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    throw Object.assign(new Error('Use a password with at least 8 characters'), { statusCode: 400 });
  }
  kv.set('password', await hashNew(password));
  db.exec('DELETE FROM sessions'); // changing the password signs out every browser
}

export async function checkPassword(password) {
  const saved = kv.get('password');
  return Boolean(saved) && matches(password, saved);
}

/* Password locks on single files. A visitor who gets it right receives a cookie for that file;
   changing or removing the lock makes a new token, so old cookies stop working. */
export async function makeLock(password) {
  if (typeof password !== 'string' || !password || password.length > 200) {
    throw Object.assign(new Error('Type a password for this file'), { statusCode: 400 });
  }
  return JSON.stringify({ ...(await hashNew(password)), token: newKey() });
}
export function canSee(req, m) {
  if (!m.lock || isOwner(req)) return true;
  const sent = new RegExp(`(?:^|;\\s*)open-${m.id}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
  return Boolean(sent) && same(sent, JSON.parse(m.lock).token);
}
export async function unlock(req, reply, m, password) {
  const lock = JSON.parse(m.lock);
  if (!(await matches(password, lock))) return false;
  reply.header('set-cookie', `open-${m.id}=${lock.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${isHttps(req) ? '; Secure' : ''}`);
  return true;
}

/* Ten wrong passwords from one address locks it out for a few minutes. */
const fails = new Map();
const LOCK_MS = 5 * 6e4;
export function tooManyTries(ip) {
  const f = fails.get(ip);
  if (f && Date.now() - f.at > LOCK_MS) fails.delete(ip);
  return (fails.get(ip)?.count || 0) >= 10;
}
export function countFail(ip) {
  if (fails.size > 5000) fails.clear();
  fails.set(ip, { count: (fails.get(ip)?.count || 0) + 1, at: Date.now() });
}
export const clearFails = (ip) => fails.delete(ip);

const isHttps = (req) => (req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim() === 'https';
const cookie = (req, value, age) =>
  `perch=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${isHttps(req) ? '; Secure' : ''}`;

export function signIn(req, reply) {
  const token = newKey();
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?)').run(sha(token), Date.now() + SESSION_MS);
  reply.header('set-cookie', cookie(req, token, SESSION_MS / 1000));
}
const readCookie = (req) => /(?:^|;\s*)perch=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
export function signOut(req, reply) {
  const token = readCookie(req);
  if (token) db.prepare('DELETE FROM sessions WHERE hash = ?').run(sha(token));
  reply.header('set-cookie', cookie(req, '', 0));
}
const findSession = db.prepare('SELECT 1 FROM sessions WHERE hash = ? AND expires > ?');
export function isOwner(req) {
  const token = readCookie(req);
  return Boolean(token && findSession.get(sha(token), Date.now()));
}

const deny = (reply, code, error) => reply.code(code).send({ error });
/* Signed-in browser. Changes also need the X-Perch header, which other sites can't send. */
export async function ownerOnly(req, reply) {
  if (!isOwner(req)) return deny(reply, 401, 'Please sign in');
  if (req.method !== 'GET' && !req.headers['x-perch']) return deny(reply, 403, 'Missing X-Perch header');
}
/* ShareX sends the upload key; the website uses its sign-in. */
export async function uploader(req, reply) {
  const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (key) {
    if (!same(key, kv.get('uploadKey'))) return deny(reply, 401, 'Wrong upload key. Download a fresh ShareX file from Settings.');
    return;
  }
  return ownerOnly(req, reply);
}
