/**
 * The scroll bar of the site: a carved groove at the edge of the page and the brass star of the lock that runs along it.
 * The page itself scrolls the way the browser does it, this only shows the place and can be dragged. Keys and wheel work as before.
 */
const STAR = 'M9.3 -0.0L11.0 -4.5L6.4 -5.9L4.6 -9.7L0.0 -8.0L-4.6 -9.7L-6.4 -5.9L-11.0 -4.5L-9.3 -0.0L-11.0 4.5L-6.4 5.9L-4.6 9.7L0.0 8.0L4.6 9.7L6.4 5.9L11.0 4.5Z';

export function createBar(): void {
  const root = document.documentElement;
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('aria-hidden', 'true');
  bar.innerHTML = `<i class="bar__trail"></i><svg class="bar__star" viewBox="-15 -15 30 30"><circle r="14"/><path d="${STAR}"/></svg>`;
  document.body.append(bar);
  // Without this script the bar of the browser stays.
  root.classList.add('own-bar');
  const star = bar.querySelector<SVGElement>('.bar__star')!;

  let asked = 0;
  let rest = 0;
  const track = () => bar.clientHeight - star.clientHeight;
  const length = () => root.scrollHeight - innerHeight;
  const show = () => {
    asked = 0;
    const k = length() > 0 ? Math.min(1, Math.max(0, scrollY / length())) : 0;
    bar.hidden = length() < 2;
    bar.style.setProperty('--y', `${k * track()}px`);
    // Three quarters of a turn over the page, like a key.
    bar.style.setProperty('--turn', `${k * 270}deg`);
  };
  const ask = () => { asked ||= requestAnimationFrame(show); };
  addEventListener('scroll', () => {
    ask();
    bar.classList.add('bar--moving');
    clearTimeout(rest);
    rest = window.setTimeout(() => bar.classList.remove('bar--moving'), 900);
  }, { passive: true });
  addEventListener('resize', ask);
  new ResizeObserver(ask).observe(document.body);

  // Grab the star, or press the groove and the star comes to the hand.
  let grip = 0;
  const go = (e: PointerEvent) => scrollTo({ top: ((e.clientY - bar.getBoundingClientRect().top - grip) / track()) * length(), behavior: 'instant' });
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const at = star.getBoundingClientRect();
    const onStar = e.clientY >= at.top && e.clientY <= at.bottom;
    grip = onStar ? e.clientY - at.top : at.height / 2;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('bar--held');
    if (!onStar) go(e);
  });
  bar.addEventListener('pointermove', (e) => { if (bar.hasPointerCapture(e.pointerId)) go(e); });
  bar.addEventListener('lostpointercapture', () => bar.classList.remove('bar--held'));
  show();
}
