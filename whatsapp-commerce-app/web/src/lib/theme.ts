export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'theme';
const dark = matchMedia('(prefers-color-scheme: dark)');

const saved = (): Theme => {
  try {
    return (localStorage.getItem(KEY) as Theme) ?? 'auto';
  } catch {
    return 'auto';
  }
};
const apply = () => {
  const theme = saved();
  document.documentElement.dataset.theme = theme === 'auto' ? (dark.matches ? 'dark' : 'light') : theme;
};

export function startTheme() {
  apply();
  dark.addEventListener('change', apply);
}
export const getTheme = saved;
export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Not remembered in a private window.
  }
  apply();
}
