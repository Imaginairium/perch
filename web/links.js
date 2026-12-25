/* The Short links page: make, copy, change and delete links that lead to another address. */
import * as api from './api.js';
import { $, ask, copy, esc, icon, move, OUT, done, SPRING, toast } from './ui.js';

export function createLinks(root, { base }) {
  let list = [];
  const full = (l) => `${base()}/${l.id}`;
  root.innerHTML = `<h1>Short links</h1>
    <form id="shorten"><label class="field"><span>Send people to</span><input id="to" type="text" inputmode="url" placeholder="https://" autocomplete="off" spellcheck="false" maxlength="4000" required></label>
      <label class="field"><span>Ending, if you want to pick it</span><input id="ending" type="text" placeholder="my-link" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" pattern="[A-Za-z0-9_\\-]+" title="Letters, numbers, - and _"></label>
      <button class="btn">Make link</button></form>
    <ul id="short" class="files"></ul>`;
  const row = (l) => `<li data-id="${esc(l.id)}"><span class="grow"><b>${esc(full(l).replace(/^https?:\/\//, ''))}</b><small title="${esc(l.url)}">${esc(l.url)}</small></span>
    <span class="count">${l.opens === 1 ? '1 open' : `${l.opens.toLocaleString()} opens`}</span>
    <button class="btn quiet" data-link="copy">Copy</button>
    <button class="icon" data-link="edit" aria-label="Change where ${esc(l.id)} leads">${icon('pencil')}</button>
    <button class="icon" data-link="remove" aria-label="Delete ${esc(l.id)}">${icon('trash')}</button></li>`;
  function paint() {
    $('#short', root).innerHTML = list.map(row).join('') || '<li class="none">No short links yet. Make one above, or install the ShareX link file from Settings to shorten any address from your PC.</li>';
  }
  async function refresh() {
    try { list = await api.links(); paint(); } catch (err) { toast(err.message, { bad: true }); }
  }
  $('#shorten', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('button', e.target);
    b.disabled = true;
    try {
      const made = await api.shorten($('#to', root).value, $('#ending', root).value);
      list.unshift(made);
      paint();
      move($('#short li', root), [{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'none' }], 500, SPRING);
      e.target.reset();
      copy(full(made), 'Link made and copied');
    } catch (err) { toast(err.message, { bad: true }); }
    b.disabled = false;
  });
  const acts = {
    copy: (l) => copy(full(l)),
    edit: async (l) => {
      const to = await ask({ title: 'Send people to', label: 'Address', value: l.url, max: 4000 });
      if (!to || to === l.url) return;
      Object.assign(l, await api.editLink(l.id, to));
      paint();
      toast('Changed. The short link stays the same.');
    },
    remove: async (l, li) => {
      if (!(await ask({ title: `Delete ${l.id}?`, text: 'Anyone who opens this link will see that it leads nowhere.', ok: 'Delete', bad: true }))) return;
      await api.removeLink(l.id);
      list = list.filter((x) => x !== l);
      await done(move(li, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.97)' }], 180, OUT, { fill: 'forwards' }));
      paint();
    },
  };
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-link]');
    if (!b) return;
    const li = b.closest('li');
    try { await acts[b.dataset.link](list.find((l) => l.id === li.dataset.id), li); } catch (err) { toast(err.message, { bad: true }); }
  });
  return { refresh };
}
