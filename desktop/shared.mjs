/* The app borrows its themes, icons and animations from the site, so the two always match. */
import { cpSync, mkdirSync } from 'node:fs';

const here = (p) => new URL(p, import.meta.url);
mkdirSync(here('ui/shared/'), { recursive: true });
for (const f of ['themes.js', 'ui.js', 'credits.js', 'icon.svg']) cpSync(here(`../web/${f}`), here(`ui/shared/${f}`));
