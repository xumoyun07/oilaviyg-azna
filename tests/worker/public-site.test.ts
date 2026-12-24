import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/worker/index';
import type { WorkerEnv } from '../../src/worker/env';

const env = {
  ASSETS: { fetch: async (request: Request) => new Response(new URL(request.url).pathname) },
} as unknown as WorkerEnv;

describe('the main address', () => {
  const open = (path: string, cookie?: string) =>
    createApp().request(`https://gazna.test${path}`, { headers: cookie ? { cookie } : {} }, env);

  it('shows the public site to a guest and the app to a signed-in person', async () => {
    const guest = await open('/');
    expect(await guest.text()).toBe('/sayt/');
    // One address, two pages: no cache may mix them up
    expect(guest.headers.get('Vary')).toContain('Cookie');
    expect(guest.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(await (await open('/', 'oilaviy_session=abc')).text()).toBe('/');
  });

  it('answers in the language the guest chose on the site', async () => {
    expect(await (await open('/', 'gazna_lang=ru')).text()).toBe('/sayt/ru/');
    expect(await (await open('/', 'gazna_lang=uz-cyrl')).text()).toBe('/sayt/uz-cyrl/');
    expect(await (await open('/', 'gazna_lang=uz')).text()).toBe('/sayt/');
    // A cookie can hold anything
    expect(await (await open('/', 'gazna_lang=..%2F..%2Fapi')).text()).toBe('/sayt/');
    expect(await (await open('/', 'gazna_lang=ru; oilaviy_session=abc')).text()).toBe('/');
  });

  it('gives the page of the app at /index.html to everybody: the service worker stores it', async () => {
    const response = await open('/index.html');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('/');
  });

  it('keeps the sign-in page and the invites in the app', async () => {
    expect(await (await open('/kirish')).text()).toBe('/kirish');
    expect(await (await open('/join/abc')).text()).toBe('/join/abc');
  });
});
