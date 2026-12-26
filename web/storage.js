/* The Storage page in Settings: space, work going on behind the scenes, trash and backups. */
import * as api from './api.js';
import { $, ask, esc, icon, size, toast } from './ui.js';

const many = (n, one, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
const left = (deleted, days) => {
  const hours = Math.max(0, (deleted + days * 864e5 - Date.now()) / 36e5);
  return hours < 1 ? 'erased within the hour' : hours < 48 ? `erased in ${many(Math.round(hours), 'hour')}` : `erased in ${Math.round(hours / 24)} days`;
};

export const storageBody = `<div id="disk"></div><h2>Behind the scenes</h2><div id="work"></div>
  <h2>Speed to Discord</h2><div id="speed"></div>
  <div class="head"><h2>Trash</h2><button class="text" data-store="empty">Empty trash</button></div><ul id="trash" class="files"></ul>`;

export function createStorage(root, { onRestore }) {
  let timer = null;
  let latest = null;
  const visible = () => root.offsetParent !== null;

  function paint(s) {
    latest = s;
    const other = Math.max(0, s.total - s.free - s.originals - s.photoBytes - s.copies);
    const parts = [['originals', 'Your files', s.originals], ['photos', 'Photos from your phone', s.photoBytes], ['copies', 'Copies for Discord and browsers', s.copies], ['other', 'Everything else', other], ['free', 'Free', s.free]];
    $('#disk', root).innerHTML = `<div class="meter" aria-hidden="true">${parts.map(([k, , n]) => `<i class="${k}" style="flex-grow:${s.total ? n / s.total : 0}"></i>`).join('')}</div>
      <ul class="key">${parts.map(([k, t, n]) => `<li><i class="${k}"></i>${t} <b>${size(n)}</b></li>`).join('')}</ul>
      ${s.low ? '<p class="alert">The disk is almost full. New uploads are refused until there is more room.</p>' : ''}`;

    const rows = [
      ...s.running.map((r) => `<li><span class="grow"><b>${esc(r.name)}</b><small>Making a copy that plays well</small></span><progress max="100" value="${r.percent}">${r.percent}%</progress><span class="num">${r.percent}%</span></li>`),
      ...s.failed.map((r) => `<li><span class="grow"><b>${esc(r.name)}</b><small>Couldn't make a copy, so Discord gets the original. ${esc(r.why)}</small></span></li>`),
    ];
    $('#work', root).innerHTML = `${rows.length ? `<ul class="files">${rows.join('')}</ul>` : '<p>Nothing is running. Every file is ready to share.</p>'}
      ${s.failed.length ? '<button class="btn quiet" data-store="retry">Try again</button>' : ''}
      <p>${s.backup ? `Your list of files, links and settings was last copied on ${new Date(s.backup).toLocaleDateString(undefined, { dateStyle: 'medium' })}. The files themselves are not in that copy.` : 'No backup yet.'}
      <button class="text" data-store="backup">Download a copy now</button></p>`;

    $('#speed', root).innerHTML = `<p>${s.speed ? `Discord has been downloading from you at about <b>${s.speed} megabits per second</b>. At that speed, ten megabytes take ${Math.max(0.1, 80 / s.speed).toFixed(1)} seconds.` : 'After you send a video in Discord, this shows how quickly Discord could download it from you.'}</p>
      ${s.visits.length ? `<ul class="files">${s.visits.map((v) => `<li><span class="grow"><b>${esc(v.name)}</b><small>${[v.page !== undefined && `Link answered in ${v.page < 1000 ? `${v.page} ms` : `${(v.page / 1000).toFixed(1)} s`}`, v.bytes && `${size(v.bytes)} sent in ${(v.ms / 1000).toFixed(1)} s`].filter(Boolean).join(', ')}</small></span></li>`).join('')}</ul>` : ''}`;

    $('[data-store=empty]', root).hidden = !s.trash.length;
    $('#trash', root).innerHTML = s.trash.length ? s.trash.map((m) => `<li data-id="${esc(m.id)}"><img src="${esc(api.thumb(m))}" alt="" loading="lazy"><span class="grow"><b>${esc(m.name)}</b><small>${size(m.size)}, ${left(m.deleted, s.trashDays)}</small></span>
      <button class="btn quiet" data-store="restore">Restore</button><button class="icon" data-store="erase" aria-label="Erase ${esc(m.name)} for good">${icon('trash')}</button></li>`).join('')
      : '<li class="none">Empty. Files you delete wait here in case you change your mind.</li>';
  }
  async function refresh() {
    clearTimeout(timer);
    if (!visible()) return;
    try { paint(await api.status()); } catch (err) { if (!latest) $('#disk', root).textContent = err.message; }
    timer = setTimeout(refresh, latest?.running.length ? 1500 : 15000);
  }
  const acts = {
    restore: async (id) => { await api.restore([id]); onRestore([id]); toast('Restored'); },
    erase: async (id) => {
      const m = latest.trash.find((x) => x.id === id);
      if (await ask({ title: `Erase “${m.name}”?`, text: "This can't be undone.", ok: 'Erase', bad: true })) await api.erase([id]);
    },
    empty: async () => {
      const ids = latest.trash.map((m) => m.id); // exactly the files on screen, not ones deleted meanwhile
      if (await ask({ title: `Erase ${many(ids.length, 'file')}?`, text: `This frees ${size(latest.trash.reduce((n, m) => n + m.size, 0))} and can't be undone.`, ok: 'Erase', bad: true })) await api.erase(ids);
    },
    retry: () => api.retry(),
    backup: () => api.downloadBackup(),
  };
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-store]');
    if (!b) return;
    b.disabled = true;
    try { await acts[b.dataset.store](b.closest('li')?.dataset.id); } catch (err) { toast(err.message, { bad: true }); }
    b.disabled = false;
    refresh();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  return { refresh };
}
