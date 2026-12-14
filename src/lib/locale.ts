export type SiteLanguage = 'sw' | 'en';

export const HOME_LANG_STORAGE_KEY = 'jamukaya_home_lang_v1';
const EAST_AFRICA_COUNTRIES = new Set(['TZ', 'KE', 'UG']);
const EAST_AFRICA_TIMEZONES = new Set([
  'Africa/Dar_es_Salaam',
  'Africa/Nairobi',
  'Africa/Kampala',
]);

export function readSavedLanguage(): SiteLanguage | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(HOME_LANG_STORAGE_KEY);
    if (saved === 'sw' || saved === 'en') return saved;
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function saveLanguagePreference(lang: SiteLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HOME_LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota errors
  }
}

export function detectClientEastAfricaLanguage(): SiteLanguage {
  const saved = readSavedLanguage();
  if (saved) return saved;

  if (typeof window === 'undefined') return 'en';

  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && EAST_AFRICA_TIMEZONES.has(tz)) {
      return 'sw';
    }
  } catch {
    // Ignore timezone resolution errors
  }

  const langs = [
    ...(typeof navigator !== 'undefined' && Array.isArray(navigator.languages)
      ? navigator.languages
      : []),
    typeof navigator !== 'undefined' ? navigator.language : '',
  ].filter(Boolean);

  for (const tag of langs) {
    const lower = tag.toLowerCase();
    if (
      lower.startsWith('sw') ||
      lower.endsWith('-tz') ||
      lower.endsWith('-ke') ||
      lower.endsWith('-ug')
    ) {
      return 'sw';
    }
  }

  return 'en';
}

export async function fetchServerLocaleLanguage(): Promise<SiteLanguage | null> {
  if (typeof window === 'undefined' || !window.navigator.onLine) return null;
  // Static production builds do not host Express API routes; use local TZ/navigator detection directly.
  if (!import.meta.env.DEV) {
    return detectClientEastAfricaLanguage();
  }
  try {
    const res = await fetch('/api/locale', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      countryCode?: string | null;
      defaultLang?: SiteLanguage;
    };
    if (data.countryCode && EAST_AFRICA_COUNTRIES.has(data.countryCode.toUpperCase())) {
      return 'sw';
    }
    if (data.countryCode) {
      return 'en';
    }
    if (data.defaultLang === 'sw' || data.defaultLang === 'en') {
      return data.defaultLang;
    }
    return null;
  } catch {
    return null;
  }
}
