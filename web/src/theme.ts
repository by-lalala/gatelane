import { useEffect, useState } from 'react';

export type ThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'gatelane.theme';
const THEME_EVENT = 'gatelane:theme-change';

function normalize(value: string | null | undefined): ThemeMode {
  return value === 'light' ? 'light' : 'dark';
}

export function readStoredTheme(): ThemeMode {
  try {
    return normalize(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

export function currentTheme(): ThemeMode {
  const attr = typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
  return normalize(attr ?? readStoredTheme());
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
}

export function setTheme(mode: ThemeMode): void {
  applyTheme(mode);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore storage failures (private mode etc.)
  }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: mode }));
}

export function initTheme(): ThemeMode {
  const mode = readStoredTheme();
  applyTheme(mode);
  return mode;
}

export function useTheme(): [ThemeMode, () => void] {
  const [mode, setMode] = useState<ThemeMode>(() => currentTheme());
  useEffect(() => {
    const onCustom = (e: Event) => setMode(normalize((e as CustomEvent).detail));
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const next = normalize(e.newValue);
      applyTheme(next);
      setMode(next);
    };
    window.addEventListener(THEME_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const toggle = () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  return [mode, toggle];
}
