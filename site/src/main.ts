import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { createBar } from './core/bar';
import { plan } from './core/copy';
import { createScene } from './core/scene';
import { createState, type StoryState } from './core/state';
import * as wide from './desktop/story';
import * as phone from './mobile/story';

gsap.registerPlugin(ScrollTrigger);
// The address bar of a phone changes the height of the window while the page is scrolled. The story does not care.
ScrollTrigger.config({ ignoreMobileResize: true });

type Version = {
  name: 'desktop' | 'mobile';
  duration: number;
  stops: number[];
  state: () => StoryState;
  story: (s: StoryState) => gsap.core.Timeline;
  /** The chest answers the hand until this moment of the story. */
  turns: number;
};
const DESKTOP: Version = { name: 'desktop', duration: wide.DURATION, stops: [0, 3.1, 5.8, 8.9, 11.05, 13.8], state: createState, story: wide.buildStory, turns: 1 };
const MOBILE: Version = { name: 'mobile', duration: phone.DURATION, stops: phone.STOPS, state: phone.createPhoneState, story: phone.buildStory, turns: 0.7 };

const root = document.documentElement;
createBar();

/** Puts one version on the page. stop: ends when the window crosses 768 px and the other version takes over. */
async function mount(version: Version, stop: AbortSignal) {
  const on = { signal: stop };
  const stage = document.querySelector<HTMLElement>('.stage')!;
  const plaster = document.querySelector<HTMLElement>('.plaster')!;
  // Section 1 is split: the name goes under the canvas, so neither part may sit in a shared layer.
  const blocks = [...document.querySelectorAll<HTMLElement>('section')].map((el, i) => (i === 0 ? ([...el.children] as HTMLElement[]) : [el]));

  const state = version.state();
  const story = version.story(state);
  let dirty = true;
  let shown = '';

  function paintPage() {
    const page = JSON.stringify([state.bg, state.plaster, state.copy.map(({ x, y, o }) => [x, y, o])]);
    if (page === shown) return;
    shown = page;
    stage.style.setProperty('--bg', state.bg);
    plaster.style.opacity = String(state.plaster);
    state.copy.forEach(({ x, y, o }, i) => {
      for (const el of blocks[i]) {
        el.style.transform = `translate3d(${x}vw, ${y}vh, 0)`;
        el.style.opacity = String(o);
        el.style.pointerEvents = o > 0.6 ? '' : 'none';
      }
    });
  }

  const trigger = ScrollTrigger.create({
    animation: story,
    trigger: '#story',
    start: 'top top',
    end: 'bottom bottom',
    scrub: true,
    onUpdate: () => { dirty = true; },
    onRefresh: () => { dirty = true; },
  });
  story.progress(trigger.progress);
  paintPage();
  stop.addEventListener('abort', () => {
    trigger.kill();
    story.kill();
    clean();
  });

  // A link reached with Tab brings its section on the screen.
  document.querySelectorAll('section').forEach((el, i) => el.addEventListener('focusin', () => {
    if (state.copy[i].o < 0.6) window.scrollTo({ top: trigger.start + ((trigger.end - trigger.start) * version.stops[i]) / version.duration });
  }, on));

  // A canvas keeps the graphics context of the version before, so each one gets its own.
  const old = document.querySelector<HTMLCanvasElement>('#scene')!;
  const canvas = old.cloneNode() as HTMLCanvasElement;
  old.replaceWith(canvas);
  const scene = await createScene(canvas, version.name);
  if (stop.aborted) return scene.dispose();
  stop.addEventListener('abort', () => scene.dispose());

  // The chest follows the pointer, or a finger that moves sideways, up to 15 degrees while it stands still on the first screen.
  const turn = { to: 0, now: 0 };
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') turn.to = (e.clientX / innerWidth - 0.5) * 30;
    else if (down) turn.to = Math.max(-15, Math.min(15, ((e.clientX - down.x) / innerWidth) * 45));
  }, on);
  document.addEventListener('mouseleave', () => { turn.to = 0; }, on);
  // Up and down belongs to the page: the browser takes the finger over and tells it with pointercancel.
  let down: { x: number; y: number } | null = null;
  addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') down = { x: e.clientX, y: e.clientY }; }, on);
  addEventListener('pointercancel', () => { down = null; turn.to = 0; }, on);
  // A petal under the pointer or the finger tells its category; otherwise the one that is filling now does.
  const label = document.querySelector<HTMLElement>('.petal')!;
  const sum = new Intl.NumberFormat('ru-RU');
  let touched = -1;
  let named = -2;
  const pick = (e: PointerEvent) => {
    const p = state.girih.fill > 0.02 && state.girih.toPhone < 0.02 ? scene.petalAt(e.clientX, e.clientY) : -1;
    if (p !== touched) { touched = p; dirty = true; }
  };
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') pick(e); }, on);
  let tappedAt = 0;
  addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12) { pick(e); tappedAt = story.time(); }
    down = null;
    turn.to = 0;
  }, on);
  const petalNow = () => {
    const { fill, toPhone } = state.girih;
    if (fill < 0.01 || toPhone > 0.02) return (touched = -1);
    // A tapped petal keeps its name until the page has moved on.
    if (tappedAt && Math.abs(story.time() - tappedAt) > 0.25) { touched = -1; tappedAt = 0; }
    return touched >= 0 ? touched : Math.min(8, Math.floor(fill * 9));
  };
  const nameIt = (i: number) => {
    if (i === named) return;
    named = i;
    label.style.visibility = i < 0 ? 'hidden' : '';
    if (i < 0) return;
    const { name, spent, of } = plan[i];
    label.children[0].textContent = name;
    label.children[1].textContent = `${sum.format(of)} soʻmdan ${sum.format(spent)}`;
  };

  // Until there is anything to pay for, help means telling the relatives.
  const quiet = document.querySelector<HTMLButtonElement>('.quiet')!;
  quiet.addEventListener('click', async () => {
    const page = { title: document.title, url: location.origin + location.pathname };
    try {
      if (navigator.share) await navigator.share(page);
      else if (!navigator.clipboard) quiet.textContent = page.url; // Only a secure address may copy.
      else {
        await navigator.clipboard.writeText(page.url);
        quiet.textContent = 'Havola nusxalandi, yaqinlaringizga yuboring';
      }
    } catch { /* The visitor closed the share sheet. */ }
  }, on);

  addEventListener('resize', () => { scene.resize(); dirty = true; }, on);
  document.addEventListener('visibilitychange', () => { dirty = true; }, on);
  canvas.addEventListener('webglcontextrestored', () => { dirty = true; });

  let slow = 0;
  let inRow = 0;
  const tick = (_t: number, delta: number) => {
    const free = Math.max(0, 1 - Math.max(0, story.time() - version.turns) / 0.6);
    const goal = turn.to * free;
    if (Math.abs(goal - turn.now) > 0.01) {
      turn.now += (goal - turn.now) * (1 - Math.exp(-delta / 180));
      dirty = true;
    }
    if (!dirty) { inRow = 0; return; }
    dirty = false;
    // Forty slow frames in a row are the card, a single one is something else.
    if (++inRow > 1 && delta < 200) slow = delta > 21 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 40) { slow = 0; scene.coarser(); }
    paintPage();
    const petal = petalNow();
    nameIt(petal);
    scene.render(state, turn.now, petal);
  };
  gsap.ticker.add(tick);
  stop.addEventListener('abort', () => gsap.ticker.remove(tick));

  if (import.meta.env.DEV) Object.assign(window, { gazna: { state, story, scene, trigger } });
  scene.render(state);
  root.dataset.ready = 'true';
}

/** Nothing the story wrote may stay on the blocks. */
function clean() {
  delete root.dataset.ready;
  document.querySelectorAll<HTMLElement>('.stage, .plaster, section, section > *').forEach((el) => el.removeAttribute('style'));
}

if (root.classList.contains('live')) {
  const narrow = matchMedia('(max-width: 767.98px)');
  let running = new AbortController();
  const start = () => {
    running = new AbortController();
    const { signal } = running;
    mount(narrow.matches ? MOBILE : DESKTOP, signal).catch((error) => {
      if (signal.aborted) return;
      console.error('Gʻazna: 3D did not start', error);
      // Back to the page with pictures.
      running.abort();
      root.classList.remove('live');
    });
  };
  start();
  narrow.addEventListener('change', () => {
    if (!root.classList.contains('live')) return;
    // The same section stays on the screen.
    const place = scrollY / Math.max(1, root.scrollHeight - innerHeight);
    running.abort();
    start();
    scrollTo(0, place * (root.scrollHeight - innerHeight));
  });
}
