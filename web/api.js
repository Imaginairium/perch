/* Everything that talks to the server. The demo swaps this file for a pretend one. */
async function call(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'x-perch': '1', ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the server");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong'), { status: res.status });
  return data;
}

export const demo = false;
export const me = () => call('GET', '/api/me');
export const setup = (password) => call('POST', '/api/setup', { password });
export const login = (password) => call('POST', '/api/login', { password });
export const logout = () => call('POST', '/api/logout', {});
export const items = () => call('GET', '/api/items');
export const edit = (id, patch) => call('PATCH', `/api/items/${id}`, patch);
export const lock = (id, password) => call('POST', `/api/items/${id}/lock`, { password });
export const remove = (ids) => call('POST', '/api/delete', { ids });
export const restore = (ids) => call('POST', '/api/restore', { ids });
export const saveSettings = (patch) => call('PATCH', '/api/settings', patch);
export const newKey = () => call('POST', '/api/new-key', {});
export const password = (current, next) => call('POST', '/api/password', { current, next });
export const downloadSharex = () => { location.href = '/api/sharex'; };

export const thumb = (m) => `/-/thumb/${m.id}.webp`;
export const watch = (m) => (m.kind === 'video' ? `/-/watch/${m.id}` : file(m)); // full quality, in a form browsers can play
export const file = (m) => `/${m.id}.${m.ext}`;

/* fetch() can't report upload progress, so this one uses XMLHttpRequest. */
export function upload(blob, name, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('file', blob, name);
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('x-perch', '1');
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status === 200 ? resolve(xhr.response.item) : reject(new Error(xhr.response?.error || 'Upload failed')));
    xhr.onerror = () => reject(new Error('Upload was interrupted'));
    xhr.send(form);
  });
}

export function listen(on) {
  const es = new EventSource('/api/events');
  let dropped = false;
  es.onerror = () => { dropped = true; };
  es.onopen = () => { if (dropped) on.resync(); dropped = false; };
  for (const type of ['add', 'update', 'remove']) es.addEventListener(type, (e) => on[type](JSON.parse(e.data)));
}
