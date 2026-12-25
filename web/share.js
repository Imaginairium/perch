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
  button.classList.add('done');
  setTimeout(() => { button.textContent = 'Copy link'; button.classList.remove('done'); }, 1600);
});
/* Switch between full quality and the quicker version, and carry on from the same moment. */
const quality = document.getElementById('quality');
quality?.addEventListener('click', () => {
  const video = document.querySelector('video');
  const toQuick = !quality.textContent.endsWith('quick');
  const { currentTime, paused } = video;
  video.src = toQuick ? quality.dataset.quick : quality.dataset.full;
  video.addEventListener('loadedmetadata', () => { video.currentTime = currentTime; if (!paused) video.play().catch(() => {}); }, { once: true });
  quality.textContent = `Quality: ${toQuick ? 'quick' : 'full'}`;
});
const menu = document.querySelector('.get');
addEventListener('click', (e) => { if (menu?.open && !e.target.closest('summary')) menu.open = false; });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu?.open) { menu.open = false; menu.firstElementChild.focus(); } });
