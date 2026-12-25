const button = document.getElementById('copy');
button?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
  } catch { // plain http addresses only allow the older way
    const box = Object.assign(document.createElement('textarea'), { value: location.href });
    document.body.append(box);
    box.select();
    document.execCommand('copy');
    box.remove();
  }
  button.textContent = 'Copied';
  setTimeout(() => { button.textContent = 'Copy link'; }, 1600);
});
const menu = document.querySelector('.get');
addEventListener('click', (e) => { if (menu?.open && !e.target.closest('summary')) menu.open = false; });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu?.open) { menu.open = false; menu.firstElementChild.focus(); } });
