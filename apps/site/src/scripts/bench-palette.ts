import type { setUpDesk } from './bench-desk.ts';

export type Placement = Pick<ReturnType<typeof setUpDesk>, 'place' | 'remove'>;

/** Each slot owns its own wiring, artwork and controls. Re-adding a tool
 * reuses that slot after disconnecting it, without reloading the lesson. */
export function setUpPalette(
  desk: Placement,
  names: Record<string, string>,
  disconnect: (id: string) => void,
  announce: (text: string) => void,
  t: (key: string, vars?: Record<string, string>) => string,
) {
  const area = document.querySelector<HTMLElement>('[data-board-area]')!;
  const ghost = document.querySelector<HTMLElement>('[data-place-preview]');
  if (!ghost) return;
  const instruments = [...area.querySelectorAll<HTMLElement>('[data-instrument]')];

  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-place-tool]')) {
    const kind = button.dataset.placeTool!;
    const pool = instruments.filter(({ dataset }) => dataset.instrument === kind || dataset.instrument?.startsWith(kind + '-'));
    const available = () => pool.find((el) => el.hidden);
    const update = () => {
      const count = pool.filter((el) => !el.hidden).length;
      const full = count === pool.length;
      const label = names[kind]!;
      button.toggleAttribute('data-full', full);
      button.setAttribute('aria-label', t(full ? 'tools.paletteOpen' : 'tools.paletteAdd', { name: label }));
      button.querySelector<HTMLElement>('[data-quantity]')!.dataset.quantity = full && count === 1 ? '✓' : count ? String(count) : '+';
      button.parentElement!.querySelector('[data-palette-name]')!.textContent = pool.length > 1 ? t('tools.paletteCount', { name: label, count: String(count), total: String(pool.length) }) : label;
      button.parentElement!.querySelector('[data-palette-help]')!.textContent = t(full ? 'tools.paletteReady' : 'tools.paletteHelp');
    };
    function add(el: HTMLElement, point?: { x: number; y: number }) {
      desk.place(el, point);
      update();
      announce(t('tools.palettePlaced', { name: names[el.dataset.instrument!]! }));
      el.querySelector<HTMLButtonElement>('[data-grip]')?.focus({ preventScroll: true });
    }
    for (const el of pool) {
      el.querySelector('[data-remove-tool]')?.addEventListener('click', () => {
        const id = el.dataset.instrument!;
        disconnect(id);
        desk.remove(el);
        update();
        announce(t('tools.paletteRemoved', { name: names[id]! }));
        button.focus({ preventScroll: true });
      });
    }
    let drag: { id: number; x: number; y: number } | undefined;
    let moved = false;
    const cancel = () => {
      drag = undefined;
      ghost.hidden = true;
      button.removeAttribute('data-placing');
    };
    button.addEventListener('pointerdown', (e) => {
      moved = false;
      if (e.button !== 0 || !e.isPrimary || !available()) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      button.setPointerCapture(e.pointerId);
    });
    button.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id || (!moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5)) return;
      moved = true;
      button.setAttribute('data-placing', '');
      const areaBox = area.getBoundingClientRect();
      ghost.textContent = names[available()!.dataset.instrument!]!;
      ghost.hidden = false;
      ghost.style.transform = `translate(${e.clientX - areaBox.left + 10}px,${e.clientY - areaBox.top + 10}px)`;
    });
    button.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      cancel();
      if (!moved || !area.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
      const box = area.getBoundingClientRect();
      const tool = available();
      if (tool) add(tool, { x: e.clientX - box.left, y: e.clientY - box.top });
    });
    button.addEventListener('lostpointercapture', cancel);
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && drag) {
        moved = true;
        cancel();
      }
    });
    button.addEventListener('click', (e) => {
      if (e.detail && moved) return;
      const el = available();
      if (el) add(el);
      else pool[0]?.querySelector<HTMLButtonElement>('[data-inspect-tool]')?.click();
    });
    update();
  }
}
