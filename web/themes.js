/* Built-in themes: name, light or dark, background, panels, text, accent.
   To add one, copy a line and change the colors. Both the site and the share pages use this list. */
export const THEMES = {
  black: ['Black', 'dark', '#000000', '#111113', '#f2f2f2', '#ff5c6c'],
  slate: ['Slate', 'dark', '#1b1c20', '#26282e', '#ececf0', '#8ab4f8'],
  midnight: ['Midnight', 'dark', '#0c1322', '#16203a', '#e6ecfa', '#4b8bff'],
  ember: ['Ember', 'dark', '#171210', '#251c18', '#f6ece6', '#ff8a3d'],
  grape: ['Grape', 'dark', '#17111f', '#241b31', '#f0e9f8', '#c084fc'],
  forest: ['Forest', 'dark', '#0f1713', '#1a2620', '#e7f1ea', '#4ccb8b'],
  mocha: ['Catppuccin Mocha', 'dark', '#1e1e2e', '#313244', '#cdd6f4', '#cba6f7'],
  macchiato: ['Catppuccin Macchiato', 'dark', '#24273a', '#363a4f', '#cad3f5', '#8aadf4'],
  latte: ['Catppuccin Latte', 'light', '#eff1f5', '#ffffff', '#4c4f69', '#8839ef'],
  nord: ['Nord', 'dark', '#2e3440', '#3b4252', '#eceff4', '#88c0d0'],
  dracula: ['Dracula', 'dark', '#282a36', '#373a4b', '#f8f8f2', '#ff79c6'],
  gruvbox: ['Gruvbox', 'dark', '#282828', '#3c3836', '#ebdbb2', '#fabd2f'],
  rose: ['Rose', 'light', '#fbeff1', '#ffffff', '#3b1f29', '#d6336c'],
  mint: ['Mint', 'light', '#ebf6f1', '#ffffff', '#17332a', '#12805c'],
};

export const FONTS = {
  onest: ['Onest', 'Onest,system-ui,sans-serif'],
  system: ['System', 'system-ui,sans-serif'],
  rounded: ['Rounded', 'ui-rounded,"Arial Rounded MT Bold",Nunito,Quicksand,system-ui,sans-serif'],
  serif: ['Serif', 'ui-serif,Georgia,Cambria,serif'],
  mono: ['Mono', 'ui-monospace,"Cascadia Code",Consolas,Menlo,monospace'],
};

const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/* Dark or light text, whichever reads better on this color. */
export const onColor = (hex) => (light(hex) > 0.3 ? '#141414' : '#ffffff');

/* The settings as { mode, vars }: mode is auto, light or dark, vars are CSS variables. */
export function look(s) {
  const vars = { '--accent': s.accent, '--on-accent': onColor(s.accent), '--font': (FONTS[s.font] || FONTS.onest)[1] };
  const t = s.theme === 'custom' ? ['', light(s.bgColor) > 0.3 ? 'light' : 'dark', s.bgColor, s.panelColor, s.textColor] : THEMES[s.theme];
  if (!t) return { mode: s.theme, vars };
  const [, mode, bg, panel, ink] = t;
  return { mode, vars: { ...vars, '--bg': bg, '--panel': panel, '--ink': ink,
    '--fill': `color-mix(in srgb,${ink} 11%,${panel})`, '--soft': `color-mix(in srgb,${ink} 68%,${bg})` } };
}
