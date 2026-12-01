// Level filter for /paths?level=<level>. Without JavaScript every Level is shown.
(() => {
  const level = new URLSearchParams(location.search).get('level') ?? '';
  const sections = document.querySelectorAll('[data-level-section]');
  const known = [...sections].some((s) => s.dataset.levelSection === level);
  const active = known ? level : '';
  for (const s of sections) s.hidden = active !== '' && s.dataset.levelSection !== active;
  for (const a of document.querySelectorAll('[data-level-filter] a')) {
    if (a.dataset.level === active) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
})();
