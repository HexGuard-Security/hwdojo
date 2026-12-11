/**
 * The landing carousel (HeroCarousel.astro). The slides are a scroll-snapping row that works
 * without this script; it adds the controls, keeps the dots in step with the scroll, and
 * advances on a timer. The timer never runs for reduced motion, waits while the pointer or
 * focus is on the carousel or the tab is hidden, and stops for good on Pause.
 */
const INTERVAL_MS = 6500;

for (const root of document.querySelectorAll<HTMLElement>('[data-carousel]')) setUp(root);

function setUp(root: HTMLElement): void {
  const track = root.querySelector<HTMLElement>('[data-track]');
  const slides = [...root.querySelectorAll<HTMLElement>('[data-slide]')];
  const controls = root.querySelector<HTMLElement>('[data-controls]');
  const dots = [...root.querySelectorAll<HTMLButtonElement>('[data-dot]')];
  const toggle = root.querySelector<HTMLButtonElement>('[data-toggle]');
  if (!track || !controls || !toggle || slides.length < 2) return;
  const strings = JSON.parse(root.dataset.strings ?? '{}') as { pause: string; play: string };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  let current = 0;
  let stopped = reduced.matches;
  let held = false;
  let timer: number | undefined;

  controls.hidden = false;
  showStopped();

  const go = (i: number) => {
    const n = (i + slides.length) % slides.length;
    track.scrollTo({ left: slides[n]!.offsetLeft - track.offsetLeft, behavior: reduced.matches ? 'auto' : 'smooth' });
  };
  const mark = (i: number) => {
    current = i;
    dots.forEach((d, j) => (j === i ? d.setAttribute('aria-current', 'true') : d.removeAttribute('aria-current')));
  };
  const schedule = () => {
    window.clearTimeout(timer);
    if (!stopped && !held && !document.hidden) timer = window.setTimeout(() => go(current + 1), INTERVAL_MS);
  };
  function showStopped() {
    root.toggleAttribute('data-paused', stopped);
    toggle!.setAttribute('aria-label', stopped ? strings.play : strings.pause);
  }

  // The dot follows whichever slide is mostly in view, however it got there (timer, swipe, keys).
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) mark(slides.indexOf(e.target as HTMLElement));
      schedule();
    },
    { root: track, threshold: 0.6 },
  );
  slides.forEach((s) => seen.observe(s));

  root.querySelector('[data-prev]')?.addEventListener('click', () => go(current - 1));
  root.querySelector('[data-next]')?.addEventListener('click', () => go(current + 1));
  dots.forEach((d, i) => d.addEventListener('click', () => go(i)));
  toggle.addEventListener('click', () => {
    stopped = !stopped;
    showStopped();
    if (!stopped) held = false;
    schedule();
  });

  const hold = (on: boolean) => () => {
    held = on || root.matches(':hover') || root.contains(document.activeElement);
    schedule();
  };
  root.addEventListener('pointerenter', hold(true));
  root.addEventListener('pointerleave', hold(false));
  root.addEventListener('focusin', hold(true));
  root.addEventListener('focusout', () => requestAnimationFrame(hold(false)));
  document.addEventListener('visibilitychange', schedule);
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      stopped = true;
      showStopped();
    }
    schedule();
  });

  schedule();
}
