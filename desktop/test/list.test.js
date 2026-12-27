import assert from 'node:assert/strict';
import test from 'node:test';
import { arrange, choose, shortcutFrom, step } from '../ui/list.js';
import { addresses } from '../main/perch.js';
import { keys } from '../main/windows.js';

const items = [
  { id: 'a', name: 'Cat jump', kind: 'gif', created: 1, fav: true },
  { id: 'b', name: 'Dog', kind: 'gif', created: 2, fav: false },
  { id: 'c', name: 'Cat photo', kind: 'image', created: 3, fav: true },
];
const ids = (options, used = {}) => choose(items, used, { tab: 'all', search: '', ...options }).map((m) => m.id).join('');

test('shows the right files, with what you just made or used first', () => {
  assert.equal(ids({}), 'cba');
  assert.equal(ids({ tab: 'gif' }), 'ba');
  assert.equal(ids({ tab: 'fav' }, { a: 9 }), 'ac');
  assert.equal(ids({ search: ' CAT  j' }), 'a');
});

test('arrow keys move to the neighbor you see', () => {
  const { places, height } = arrange([1, 1, 0.5, 1].map((r) => ({ w: 100, h: 100 * r })), 208, 8);
  assert.deepEqual(places.map((p) => [p.column, p.y]), [[0, 0], [1, 0], [0, 108], [1, 108]]);
  assert.equal(height, 208);
  assert.equal(step(places, 0, 'ArrowRight'), 1);
  assert.equal(step(places, 0, 'ArrowDown'), 2);
  assert.equal(step(places, 0, 'ArrowUp'), 0);
  assert.equal(step(places, 3, 'ArrowLeft'), 2);
  assert.equal(step([], 0, 'ArrowDown'), -1);
});

test('shortcuts need a held key, so they never swallow typing', () => {
  assert.equal(shortcutFrom({ code: 'KeyG', altKey: true }), 'Alt+G');
  assert.equal(shortcutFrom({ code: 'Digit1', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+1');
  assert.equal(shortcutFrom({ code: 'F8' }), 'F8');
  assert.equal(shortcutFrom({ code: 'KeyG', shiftKey: true }), null);
  assert.equal(shortcutFrom({ code: 'AltLeft', altKey: true }), null);
});

test('the password only goes over plain http at home', () => {
  assert.deepEqual(addresses('i.example.com'), ['https://i.example.com']);
  assert.deepEqual(addresses(' https://i.example.com/abc '), ['https://i.example.com']);
  assert.deepEqual(addresses('http://i.example.com'), []);
  assert.deepEqual(addresses('192.168.1.5:3400'), ['https://192.168.1.5:3400', 'http://192.168.1.5:3400']);
  assert.deepEqual(addresses('10.example.com'), ['https://10.example.com']);
  assert.deepEqual(addresses('not an address'), []);
});

test('key presses have the layout Windows expects', () => {
  const b = keys([[0x11, 0x1d, 0], [0x56, 0x2f, 2]]);
  assert.equal(b.length, 80);
  assert.deepEqual([b.readUInt32LE(40), b.readUInt16LE(48), b.readUInt16LE(50), b.readUInt32LE(52)], [1, 0x56, 0x2f, 2]);
});
