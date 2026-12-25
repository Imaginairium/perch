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
export const links = () => call('GET', '/api/links');
export const shorten = async (url, name) => { const made = await call('POST', '/api/shorten', { url, name }); return { ...made, url: made.to }; };
export const editLink = (id, url) => call('PATCH', `/api/links/${id}`, { url });
export const removeLink = (id) => call('DELETE', `/api/links/${id}`);
export const erase = (ids) => call('POST', '/api/erase', { ids });
export const status = () => call('GET', '/api/status');
export const retry = () => call('POST', '/api/retry', {});
export const downloadBackup = () => { location.href = '/api/backup'; };
export const saveSettings = (patch) => call('PATCH', '/api/settings', patch);
export const newKey = () => call('POST', '/api/new-key', {});
export const password = (current, next) => call('POST', '/api/password', { current, next });
export const downloadSharex = (links) => { location.href = `/api/sharex${links ? '?for=links' : ''}`; };

/* The phone's library */
export const photos = (since) => call('GET', `/api/photos?since=${since}`);
export const favPhoto = (id, fav) => call('PATCH', `/api/photos/${id}`, { fav });
export const removePhotos = (ids) => call('POST', '/api/photos/delete', { ids });
export const restorePhotos = (ids) => call('POST', '/api/photos/restore', { ids });
export const erasePhotos = (ids) => call('POST', '/api/photos/erase', { ids });
export const sharePhoto = (id) => call('POST', `/api/photos/${id}/share`, {});
export const devices = () => call('GET', '/api/devices');
export const removeDevice = (id) => call('DELETE', `/api/devices/${id}`);

export const thumb = (m) => (m.photo ? `/api/photos/${m.id}/thumb` : `/-/thumb/${m.id}.webp`);
export const watch = (m) => (m.photo ? `/api/photos/${m.id}/view` : m.kind === 'video' ? `/-/watch/${m.id}` : file(m)); // full quality, in a form browsers can play
export const file = (m) => (m.photo ? `/api/photos/${m.id}/file?download` : `/${m.id}.${m.ext}`);

/* fetch() can't report upload progress, so this one uses XMLHttpRequest. */
export function upload(blob, name, onProgress, uploadId) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('file', blob, name);
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('x-perch', '1');
    xhr.setRequestHeader('x-upload-id', uploadId);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status === 200 ? resolve(xhr.response.item) : reject(new Error(xhr.response?.error || 'Upload failed')));
    xhr.onerror = () => reject(Object.assign(new Error('Upload was interrupted'), { dropped: true }));
    xhr.send(form);
  });
}

export function listen(on) {
  const es = new EventSource('/api/events');
  let dropped = false;
  es.onerror = () => { dropped = true; };
  es.onopen = () => { if (dropped) on.resync(); dropped = false; };
  for (const type of ['add', 'update', 'remove', 'progress', 'photos']) es.addEventListener(type, (e) => on[type](JSON.parse(e.data)));
}
