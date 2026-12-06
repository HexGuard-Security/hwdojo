/**
 * "On this page" (the Lesson's rail): marks the section being read. The last heading that has
 * scrolled past the top bar is current; links work without this script.
 */
const nav = document.querySelector<HTMLElement>('[data-toc]');
if (nav) {
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const targets = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter((el): el is HTMLElement => el !== null);
  let frame = 0;
  const update = () => {
    frame = 0;
    const line = 120;
    let current = targets[0];
    for (const el of targets) if (el.getBoundingClientRect().top <= line) current = el;
    for (const a of links) a.setAttribute('aria-current', String(current !== undefined && a.hash.slice(1) === current.id));
  };
  addEventListener('scroll', () => (frame ||= requestAnimationFrame(update)), { passive: true });
  update();
}
