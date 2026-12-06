import { formatDate, formatDateTime } from '@hwdojo/shared/format';
import { fill } from './session.ts';

/**
 * The admin Overview dashboard (#282), for Admins: the range's totals against the period before,
 * views and sign-ups per day, a world map of page views by country, and the top pages, referrers
 * and devices. Every number on the map and charts is also in a list or a table, so nothing is
 * read from colour or hover alone.
 */
interface Totals {
  views: number;
  signUps: number;
  sales: number;
  benchOpens: number;
}
interface Ranked {
  key: string;
  views: number;
}
interface Dashboard {
  days: number;
  from: string;
  to: string;
  generatedAt: string;
  current: Totals;
  previous: Totals;
  revenue: { currency: string; amountMinor: number; formatted: string }[];
  activePasses: number;
  daily: { day: string; views: number; signUps: number }[];
  countries: Ranked[];
  pages: Ranked[];
  referrers: Ranked[];
  devices: Ranked[];
}
interface WorldMap {
  width: number;
  height: number;
  countries: { id: string; d: string }[];
}

const SVG = 'http://www.w3.org/2000/svg';
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const nf = new Intl.NumberFormat('en');
const pf = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 });
const regions = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();

export async function startDashboard(strings: Record<string, string>): Promise<void> {
  const root = document.querySelector<HTMLElement>('[data-dashboard]');
  if (!root) return;
  root.hidden = false;
  const t = (k: string, v: Record<string, string> = {}) => fill(strings[k] ?? k, v);
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };
  const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const day = (iso: string) => formatDate(new Date(`${iso}T12:00:00Z`), 'UTC').replace(/ \d{4}$/, '');
  const country = (code: string) => (!code || code === 'XX' || code === 'T1' ? t('admin.dash.unknownCountry') : (regions?.of(code) ?? code));

  // One tooltip for the whole dashboard, placed next to the pointer.
  const tip = $<HTMLElement>('[data-tip]')!;
  const showTip = (text: string, x: number, y: number) => {
    tip.textContent = text;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, x - w / 2))}px`;
    tip.style.top = `${Math.max(8, y - tip.offsetHeight - 12)}px`;
  };
  const hideTip = () => {
    tip.hidden = true;
  };

  let world: WorldMap | null = null;
  let data: Dashboard | null = null;

  const delta = (cur: number, prev: number, days: number) => {
    const n = String(days);
    if (prev === 0) return cur === 0 ? t('admin.dash.same', { n }) : t('admin.dash.fromNone', { n });
    const change = (cur - prev) / prev;
    if (Math.abs(change) < 0.005) return t('admin.dash.same', { n });
    return t(change > 0 ? 'admin.dash.up' : 'admin.dash.down', { pct: pf.format(Math.abs(change)), n });
  };

  const renderKpis = (d: Dashboard) => {
    const tile = (label: string, value: number, note: string) =>
      el('div', { className: 'kpi' }, el('dt', {}, label), el('dd', { className: 'value' }, nf.format(value)), el('dd', { className: 'delta' }, note));
    const paid = d.revenue.length ? t('admin.dash.revenue', { amounts: d.revenue.map((r) => r.formatted).join(', ') }) : t('admin.dash.noRevenue');
    const sales = tile(t('admin.dash.kpi.sales'), d.current.sales, delta(d.current.sales, d.previous.sales, d.days));
    sales.append(el('dd', { className: 'delta' }, paid));
    const kpis = $('[data-kpis]')!;
    kpis.replaceChildren(
      tile(t('admin.dash.kpi.views'), d.current.views, delta(d.current.views, d.previous.views, d.days)),
      tile(t('admin.dash.kpi.signUps'), d.current.signUps, delta(d.current.signUps, d.previous.signUps, d.days)),
      sales,
      tile(t('admin.dash.kpi.benchOpens'), d.current.benchOpens, delta(d.current.benchOpens, d.previous.benchOpens, d.days)),
      tile(t('admin.dash.kpi.activePasses'), d.activePasses, t('admin.dash.kpi.now')),
    );
    kpis.setAttribute('aria-busy', 'false');
  };

  /** A "nice" axis top: 1, 2 or 5 times a power of ten, at least the largest value. */
  const niceMax = (v: number) => {
    if (v <= 4) return 4;
    const p = 10 ** Math.floor(Math.log10(v));
    return ([1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v) ?? 10 * p);
  };

  /** Views as a line with a light area under it; sign-ups (small whole numbers) as bars. One axis each. */
  const renderChart = (host: HTMLElement, key: 'views' | 'signUps', d: Dashboard) => {
    const points = d.daily.map((p) => ({ day: p.day, v: p[key] }));
    const W = Math.max(280, host.clientWidth);
    const H = host.clientHeight || 176;
    const pad = { l: 36, r: 8, t: 8, b: 22 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const top = niceMax(Math.max(0, ...points.map((p) => p.v)));
    const n = points.length;
    const step = iw / n;
    const x = (i: number) => pad.l + step * i + step / 2;
    const y = (v: number) => pad.t + ih - (v / top) * ih;
    const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
    for (const g of [0, top / 2, top]) {
      chart.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(g), y2: y(g), stroke: 'var(--viz-grid)', 'stroke-width': 1 }));
      const label = svg('text', { x: pad.l - 6, y: y(g) + 4, 'text-anchor': 'end' });
      label.textContent = nf.format(g);
      chart.append(label);
    }
    const ticks = [0, Math.floor((n - 1) / 2), n - 1];
    for (const [j, i] of ticks.entries()) {
      const label = svg('text', { x: x(i), y: H - 6, 'text-anchor': j === 0 ? 'start' : j === 2 ? 'end' : 'middle' });
      if (j === 0) label.setAttribute('x', String(pad.l));
      if (j === 2) label.setAttribute('x', String(W - pad.r));
      label.textContent = day(points[i]?.day ?? '');
      chart.append(label);
    }
    if (key === 'views') {
      const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
      chart.append(svg('path', { d: `${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`, fill: 'var(--viz-fill)' }));
      chart.append(svg('path', { d: line, fill: 'none', stroke: 'var(--viz-line)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    } else {
      const bw = Math.max(2, Math.min(18, step - 2));
      for (const [i, p] of points.entries()) {
        if (!p.v) continue;
        const h = Math.max(1, y(0) - y(p.v));
        const r = Math.min(4, bw / 2, h);
        const x0 = x(i) - bw / 2;
        const y0 = y(0) - h;
        // Rounded at the data end only, square on the baseline.
        chart.append(
          svg('path', {
            d: `M${x0},${y(0)}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${y(0)}Z`,
            fill: 'var(--viz-line)',
          }),
        );
      }
    }
    // The hover layer: a crosshair and a dot on the nearest day.
    const cross = svg('line', { y1: pad.t, y2: pad.t + ih, stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '3 3', visibility: 'hidden' });
    const dot = svg('circle', { r: 4.5, fill: 'var(--viz-line)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' });
    chart.append(cross, dot);
    const hit = svg('rect', { x: pad.l, y: 0, width: iw, height: H, fill: 'transparent' });
    chart.append(hit);
    hit.addEventListener('pointermove', (e) => {
      const box = chart.getBoundingClientRect();
      const px = ((e.clientX - box.left) / box.width) * W;
      const i = Math.max(0, Math.min(n - 1, Math.floor((px - pad.l) / step)));
      const p = points[i];
      if (!p) return;
      for (const node of [cross, dot]) node.setAttribute('visibility', 'visible');
      cross.setAttribute('x1', String(x(i)));
      cross.setAttribute('x2', String(x(i)));
      dot.setAttribute('cx', String(x(i)));
      dot.setAttribute('cy', String(y(p.v)));
      const at = box.left + (x(i) / W) * box.width;
      showTip(t(`admin.dash.tip.${key}`, { day: day(p.day), n: nf.format(p.v) }), at, box.top + (y(p.v) / H) * box.height);
    });
    hit.addEventListener('pointerleave', () => {
      for (const node of [cross, dot]) node.setAttribute('visibility', 'hidden');
      hideTip();
    });
    host.replaceChildren(chart);
  };

  const renderTable = (d: Dashboard) => {
    $('[data-daily-table]')?.replaceChildren(
      ...[...d.daily].reverse().map((p) => el('tr', {}, el('td', {}, formatDate(new Date(`${p.day}T12:00:00Z`), 'UTC')), el('td', {}, nf.format(p.views)), el('td', {}, nf.format(p.signUps)))),
    );
  };

  /** A ranked list with a bar per row: the numbers in text, the bar for a glance. */
  const renderRanked = (list: HTMLElement, rows: Ranked[], name: (key: string) => string, limit: number) => {
    const total = rows.reduce((a, r) => a + r.views, 0);
    const max = Math.max(1, ...rows.map((r) => r.views));
    if (!rows.length || total === 0) {
      list.replaceChildren(el('li', { className: 'empty' }, t('admin.dash.none')));
      return;
    }
    const shown = rows.slice(0, limit);
    list.replaceChildren(
      ...shown.map((r) => {
        const bar = el('span', { className: 'bar' }, el('span'));
        (bar.firstElementChild as HTMLElement).style.inlineSize = `${(r.views / max) * 100}%`;
        bar.setAttribute('aria-hidden', 'true');
        return el('li', {}, el('span', { className: 'name', title: name(r.key) }, name(r.key)), el('span', { className: 'n' }, `${nf.format(r.views)} · ${pf.format(r.views / total)}`), bar);
      }),
      ...(rows.length > limit ? [el('li', { className: 'empty' }, t('admin.dash.countriesMore', { n: String(rows.length - limit) }))] : []),
    );
  };

  /** Five steps of one hue on a log scale (a few countries dwarf the rest), plus "no views". */
  const renderMap = (d: Dashboard) => {
    const host = $<HTMLElement>('[data-map]');
    if (!host || !world) return;
    const views = new Map(d.countries.map((c) => [c.key, c.views]));
    const total = d.countries.reduce((a, c) => a + c.views, 0);
    const max = Math.max(1, ...d.countries.map((c) => c.views));
    const edges = [1, 2, 3, 4, 5].map((i) => Math.max(1, Math.round(max ** (i / 5))));
    const bin = (v: number) => (v <= 0 ? 0 : 1 + edges.findIndex((e) => v <= e));
    const map = svg('svg', { viewBox: `0 0 ${world.width} ${world.height}`, 'aria-hidden': 'true' });
    for (const c of world.countries) {
      const v = views.get(c.id) ?? 0;
      const b = bin(v);
      const path = svg('path', { d: c.d, fill: b ? `var(--viz-${b})` : 'var(--viz-empty)' });
      path.addEventListener('pointermove', (e) => {
        path.classList.add('hot');
        path.parentNode?.append(path); // on top, so its outline shows whole
        showTip(t('admin.dash.tip.country', { country: country(c.id), n: nf.format(v), pct: pf.format(total ? v / total : 0) }), e.clientX, e.clientY);
      });
      path.addEventListener('pointerleave', () => {
        path.classList.remove('hot');
        hideTip();
      });
      map.append(path);
    }
    host.replaceChildren(map);
    const steps = edges
      .map((hi, i) => ({ lo: i === 0 ? 1 : (edges[i - 1] ?? 0) + 1, hi, color: `var(--viz-${i + 1})` }))
      .filter((s) => s.lo <= s.hi)
      .map((s) => ({ color: s.color, label: s.lo === s.hi ? nf.format(s.hi) : `${nf.format(s.lo)}–${nf.format(s.hi)}` }));
    $('[data-map-legend]')?.replaceChildren(
      el('li', {}, Object.assign(el('i'), { style: 'background: var(--viz-empty)' }), t('admin.dash.noViews')),
      ...steps.map((s) => el('li', {}, Object.assign(el('i'), { style: `background: ${s.color}` }), s.label)),
    );
  };

  const render = () => {
    if (!data) return;
    const d = data;
    $('[data-dash-status]')!.textContent = t('admin.dash.updated', {
      from: formatDate(new Date(`${d.from}T12:00:00Z`), 'UTC'),
      to: formatDate(new Date(`${d.to}T12:00:00Z`), 'UTC'),
      at: formatDateTime(new Date(d.generatedAt), tz),
    });
    renderKpis(d);
    for (const host of root.querySelectorAll<HTMLElement>('[data-chart]')) renderChart(host, host.dataset.chart as 'views' | 'signUps', d);
    renderTable(d);
    renderMap(d);
    renderRanked($<HTMLElement>('[data-ranked="countries"]')!, d.countries, country, 10);
    renderRanked($<HTMLElement>('[data-ranked="pages"]')!, d.pages, (k) => k, 8);
    renderRanked($<HTMLElement>('[data-ranked="referrers"]')!, d.referrers, (k) => k || t('admin.dash.direct'), 8);
    renderRanked($<HTMLElement>('[data-ranked="devices"]')!, d.devices, (k) => t(`admin.dash.device.${k}`), 3);
  };

  const load = async (days: number) => {
    $('[data-kpis]')?.setAttribute('aria-busy', 'true');
    const [res] = await Promise.all([
      fetch(`/api/admin/dashboard?days=${days}`, { credentials: 'same-origin' }).catch(() => null),
      world
        ? null
        : import('../data/world-map.json').then(
            (m) => {
              world = m.default as WorldMap;
            },
            () => null,
          ),
    ]);
    if (!res?.ok) {
      $('[data-dash-status]')!.textContent = t('admin.dash.error');
      return;
    }
    data = (await res.json()) as Dashboard;
    render();
  };

  $('[data-dash-range]')?.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.name === 'dash-days') void load(Number(input.value));
  });
  // Charts are drawn to their width: redraw when it changes.
  let width = 0;
  new ResizeObserver(() => {
    const w = root.clientWidth;
    if (Math.abs(w - width) < 8) return;
    width = w;
    if (data) for (const host of root.querySelectorAll<HTMLElement>('[data-chart]')) renderChart(host, host.dataset.chart as 'views' | 'signUps', data);
  }).observe(root);
  await load(30);
}
