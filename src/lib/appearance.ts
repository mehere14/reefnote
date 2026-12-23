import { writable, get } from 'svelte/store';

export const palettes = {
 light: ['Reef', 'Daybreak', 'Hibiscus', 'Linen', 'Bordeaux'],
 dark: ['Reef', 'Electric', 'Orchid', 'Graphite', 'Gilt']
};
type Mode = keyof typeof palettes;
type Preference = Mode | 'system';
export const preference = writable<Preference>('system');
export const mode = writable<Mode>('light');
export const palette = writable('Reef');

function read(key: string) {
 try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
 try { localStorage.setItem(key, value); } catch { /* Keep the live selection in memory. */ }
}

/** Turns off the desk's weather and motion. Devices that ask for less motion get this without the switch. */
export const quietDesk = writable(false);
export function setQuietDesk(on: boolean) {
 quietDesk.set(on);
 save('reef-quiet-desk', on ? '1' : '');
}

const choices = { light: 'Reef', dark: 'Reef' };
function apply() {
 const pref = get(preference);
 const active = pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref;
 const root = document.documentElement;
 root.dataset.theme = active;
 root.dataset.palette = choices[active];
 mode.set(active);
 palette.set(choices[active]);
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--page').trim());
}

export function setMode(value: Preference) {
 preference.set(value);
 save('novel-theme', value);
 apply();
}

export function choosePalette(name: string) {
 const active = get(mode);
 choices[active] = name;
 save('reef-palette-' + active, name);
 apply();
}

export function initAppearance() {
 const system = matchMedia('(prefers-color-scheme: dark)');
 function restore() {
  const saved = read('novel-theme');
  preference.set(saved === 'light' || saved === 'dark' ? saved : 'system');
  for (const key of ['light', 'dark'] as const) {
   const name = read('reef-palette-' + key);
   choices[key] = name && palettes[key].includes(name) ? name : 'Reef';
  }
  quietDesk.set(read('reef-quiet-desk') === '1');
  apply();
 }
 function sync(event: StorageEvent) {
  if (!event.key || event.key === 'novel-theme' || event.key.startsWith('reef-palette-') || event.key === 'reef-quiet-desk') restore();
 }
 restore();
 system.addEventListener('change', apply);
 window.addEventListener('storage', sync);
 return () => {
  system.removeEventListener('change', apply);
  window.removeEventListener('storage', sync);
 };
}
