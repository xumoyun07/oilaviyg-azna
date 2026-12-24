/** The public site is built into this folder of dist (site/vite.config.ts). */
export const PUBLIC_SITE_PATH = '/sayt/';

/** The public site keeps the chosen language here, so / opens in it next time (site/src/core/page.ts). */
export const SITE_LANGUAGE_COOKIE = 'gazna_lang';

/** Folders of the public site besides Uzbek, which is the site itself (site/src/words/index.ts). */
const SITE_LANGUAGES = ['uz-cyrl', 'ru', 'en'];

export function publicSitePath(language: string | undefined): string {
  return language && SITE_LANGUAGES.includes(language) ? `${PUBLIC_SITE_PATH}${language}/` : PUBLIC_SITE_PATH;
}

/** The app for people who have not signed in yet. The installed app starts here as well. */
export const SIGN_IN_PATH = '/kirish';
