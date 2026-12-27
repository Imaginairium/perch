/* The few things only Windows itself can do: remember the window you were typing in, go back to it, and press Ctrl+V. */
import koffi from 'koffi';

const CTRL = [0x11, 0x1d], V = [0x56, 0x2f]; // key, and its place on the keyboard
const HELD = [0x10, 0x11, 0x12, 0x5b, 0x5c]; // Shift, Ctrl, Alt, both Windows keys
const UP = 2;
let api;
if (process.platform === 'win32') {
  const user32 = koffi.load('user32.dll');
  api = {
    foreground: user32.func('intptr_t __stdcall GetForegroundWindow()'),
    bringBack: user32.func('bool __stdcall SetForegroundWindow(intptr_t window)'),
    rect: user32.func('bool __stdcall GetWindowRect(intptr_t window, _Out_ int32_t *rect)'),
    held: user32.func('int16_t __stdcall GetAsyncKeyState(int key)'),
    send: user32.func('uint32_t __stdcall SendInput(uint32_t count, void *inputs, int size)'),
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ready, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (ready()) return true;
  return ready();
}

/* INPUT, as Windows lays it out on 64-bit: 40 bytes, with the key at 8. */
const INPUT = 40;
export function keys(list) {
  const b = Buffer.alloc(INPUT * list.length);
  list.forEach(([key, place, flags], i) => {
    b.writeUInt32LE(1, i * INPUT);
    b.writeUInt16LE(key, i * INPUT + 8);
    b.writeUInt16LE(place, i * INPUT + 10);
    b.writeUInt32LE(flags, i * INPUT + 12);
  });
  return b;
}

export const activeWindow = () => (api ? api.foreground() || null : null);
export function boundsOf(window) {
  const r = new Int32Array(4);
  return api && window && api.rect(window, r) ? { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] } : null;
}
/* Pastes into the window you came from. Answers false if that window can't be typed into, such as one run as administrator. */
export async function pasteInto(window) {
  if (!api || !window) return false;
  api.bringBack(window);
  if (!(await until(() => api.foreground() === window, 600))) return false;
  await until(() => HELD.every((k) => !(api.held(k) & 0x8000)), 1500); // Alt still down would make it Alt+Ctrl+V
  await sleep(60); // lets the app put its cursor back in the text box
  const list = [[...CTRL, 0], [...V, 0], [...V, UP], [...CTRL, UP]];
  return api.send(list.length, keys(list), INPUT) === list.length;
}
