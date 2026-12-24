import type { BenchEvent } from '@hwdojo/bench';

type Capture = Extract<BenchEvent, { type: 'capture' }>;
type Channel = NonNullable<Capture['channels']>[number];
type Translate = (key: string, vars?: Record<string, string>) => string;

const colours = ['#7ce8c0', '#77c9ff', '#ffd681', '#ff9dbc'];
const left = 46;
const lane = 34;
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max));
const count = (n: number) => n.toLocaleString('en');
const time = (us: number) => `${Number(us.toFixed(2))} µs`;

/** Clip to the viewport, carrying in the actual level immediately before its left edge. */
function trace(channel: Channel, start: number, span: number, x: number, width: number, top: number, bottom: number) {
  let y = channel.idle ? top : bottom;
  const points: string[] = [];
  for (const edge of channel.edges) {
    if (edge.us > start + span) break;
    if (edge.us >= start) {
      if (!points.length) points.push(`${x},${y}`);
      const px = (x + ((edge.us - start) * width) / span).toFixed(2);
      points.push(`${px},${y}`, `${px},${edge.level ? top : bottom}`);
    }
    y = edge.level ? top : bottom;
  }
  if (!points.length) points.push(`${x},${y}`);
  return [...points, `${x + width},${y}`].join(' ');
}

/** The model's small display shows a detail of the burst so individual pulses are legible. */
function detail(channel: Channel, duration: number) {
  const a = channel.edges[0];
  const b = channel.edges[16];
  const margin = a && b ? (b.us - a.us) / 16 : 0;
  const start = a && margin ? Math.max(0, a.us - margin) : 0;
  const end = b && margin ? Math.min(duration, b.us + margin) : duration;
  return trace(channel, start, end - start, 0, 100, 2, 26);
}

/** Open dense captures on a few dozen edges. Keep power-of-two zoom so Fit and +/− agree. */
function initialSpan(channels: Channel[], duration: number, pixels: number) {
  const { edges } = channels.reduce((busy, ch) => ch.edges.length > busy.edges.length ? ch : busy);
  const first = edges[0];
  const last = edges[Math.max(12, Math.floor(pixels / 10))];
  if (!first || !last || last.us <= first.us) return duration;
  const zoom = clamp(Math.round(Math.log2(duration / ((last.us - first.us) * 1.25))), 10);
  return duration / (2 ** zoom);
}

/** One row per timestamp, with the level after every simultaneous transition. Loose leads stay blank. */
function download(channels: Channel[], duration: number) {
  const times = new Set([0, duration]);
  for (const { edges } of channels) for (const e of edges) times.add(e.us);
  const rows = [['time_us', ...channels.map(({ lead, pad }) => (pad ? `${lead} (${pad})` : lead))].join(',')];
  const indices = channels.map(() => 0);
  for (const us of [...times].sort((a, b) => a - b)) {
    const levels = channels.map(({ pad, edges, idle }, i) => {
      if (!pad) return '';
      let next = indices[i]!;
      while (next < edges.length && edges[next]!.us <= us) next++;
      indices[i] = next;
      return edges[next - 1]?.level ?? idle;
    });
    rows.push([us, ...levels].join(','));
  }
  const file = new Blob([rows.join('\r\n')], { type: 'text/csv' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'logic-analyzer.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function measurements(e: Capture, t: Translate): [string, string][] {
  if (!e.grounded) return [[t('tools.measurements'), t('tools.noGround')]];
  if (e.decoder && e.decoder !== 'uart') {
    return [
      [t('tools.decoderUsed'), t(`tools.decoder.${e.decoder}`)],
      [t('tools.decodedBus'), e.decoded || t('tools.nothingDecoded')],
      ...(e.shortened ?? []).map(({ transaction, shown, total }): [string, string] => [
        t('tools.shortened'),
        t('tools.shortenedBytes', { n: String(transaction), shown: count(shown), total: count(total) }),
      ]),
    ];
  }
  const m = e.measurements;
  if (!e.channel) return [['CH0', t('tools.notConnected')]];
  if (!e.edges.length) return [['CH0', t('tools.flat', { level: t(e.idle ? 'tools.high' : 'tools.low') })]];
  const rows: [string, string][] = [[`CH0 · ${t('tools.edges')}`, String(m?.edges ?? e.edges.length)]];
  if (m?.minPulseUs != null) rows.push([t('tools.minPulse'), time(m.minPulseUs)]);
  if (m?.dutyCycle != null) rows.push([t('tools.duty'), `${Math.round(m.dutyCycle * 100)}%`]);
  if (m?.inferredBaud) rows.push([t('tools.inferredBaud'), String(m.inferredBaud)], [t('tools.decoded'), m.decoded || '—']);
  return rows;
}

function element<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

/** A stopped capture. Moving the viewport or switching the edge cursor never asks the board to rerun. */
export function setUpAnalyzer(t: Translate) {
  const root = document.querySelector<HTMLElement>('[data-analyzer]');
  if (!root) return { showCapture() {}, reset() {} };
  const get = <T extends Element = HTMLElement>(key: string) => root.querySelector<T>(`[data-${key}]`)!;
  const screen = get('analyzer-result');
  const table = get<HTMLTableElement>('measurements');
  const model = document.querySelector<SVGPolylineElement>('[data-desk-wave]');
  const picker = get<HTMLSelectElement>('edge-channel');
  const pin = get<HTMLButtonElement>('edge-pin');
  const pan = get<HTMLInputElement>('trace-pan');
  const zoomIn = get<HTMLButtonElement>('trace-in');
  const zoomOut = get<HTMLButtonElement>('trace-out');
  const fit = get<HTMLButtonElement>('trace-fit');
  const save = get<HTMLButtonElement>('trace-export');
  const readout = get('edge-readout');
  const delta = get('edge-delta');

  let capture: Capture | undefined;
  let channels: Channel[] = [];
  let selected = 0;
  let cursor = -1;
  let anchor: number | undefined;
  let start = 0;
  let span = 1;
  const channel = () => channels[selected]!;
  const current = () => channel().edges[cursor];
  const top = () => (capture?.annotations?.length ? 42 : 22);

  function draw() {
    if (!capture) return;
    const svg = screen.querySelector<SVGSVGElement>('div:not([hidden]) > svg.plot')!;
    const width = svg.clientWidth - left - 10;
    if (width <= 0) return;
    const height = top() + lane * channels.length;
    const scale = (us: number) => left + ((us - start) * width) / span;
    const parts: SVGElement[] = [];
    const label = (text: string, x: number, y: number, fill: string, align = 'start') => {
      const value = element('text', { x, y, fill, 'text-anchor': align });
      value.textContent = text;
      parts.push(value);
    };
    const divisions = Math.max(1, Math.floor(width / 120));
    label('µs', 8, 14, '#adbfcc');
    for (let i = 0; i <= divisions; i++) {
      const x = left + (i * width) / divisions;
      const us = start + (span * i) / divisions;
      label(String(Number(us.toFixed(2))), x, 14, '#adbfcc', i === 0 ? 'start' : i === divisions ? 'end' : 'middle');
      parts.push(element('line', { x1: x, x2: x, y1: 19, y2: height, stroke: '#263740' }));
    }
    // At low magnification labels would overprint one another. The table always contains the full decode.
    let nextLabel = left;
    for (const mark of capture.annotations ?? []) {
      const x = scale(mark.us);
      const end = x + mark.label.length * 7;
      if (x < nextLabel || end > left + width) continue;
      label(mark.label, x, 34, '#ffd681');
      nextLabel = end + 8;
    }
    channels.forEach((ch, i) => {
      const y = top() + i * lane;
      const active = ch.pad && capture?.grounded;
      const colour = active ? colours[i]! : '#8ca1aa';
      if (selected === i && ch.edges.length) parts.push(element('rect', { x: 0, y, width: '100%', height: lane, fill: '#aecfff10' }));
      label(ch.lead, 8, y + 14, colour);
      label(ch.pad ?? '—', 8, y + 27, '#b2c1c9');
      if (active) {
        const points = trace(ch, start, span, left, width, y + 7, y + lane - 7);
        const wave = element('polyline', { points, fill: 'none', stroke: colour, 'stroke-width': 1.4 });
        if (i === 0) wave.setAttribute('data-wave', '');
        parts.push(wave);
      } else {
        parts.push(element('line', { x1: left, x2: left + width, y1: y + 17, y2: y + 17, stroke: '#40505b', 'stroke-dasharray': '4 6' }));
      }
    });
    const marker = (us: number | undefined, fixed: boolean) => {
      if (us === undefined || us < start || us > start + span) return;
      const x = scale(us);
      const line = element('line', { x1: x, x2: x, y1: top(), y2: height, stroke: fixed ? '#ffd681' : '#fff' });
      line.setAttribute(fixed ? 'data-reference' : 'data-cursor', '');
      parts.push(line);
    };
    marker(anchor, true);
    marker(current()?.us, false);
    svg.setAttribute('height', String(height));
    svg.replaceChildren(...parts);
  }

  function refresh() {
    if (!capture) return;
    const duration = capture.durationUs;
    const edge = current();
    const prev = channel().edges[cursor - 1];
    readout.textContent = edge
      ? t(prev ? 'tools.edgeReadout' : 'tools.traceFirst', {
          n: String(cursor + 1),
          total: String(channel().edges.length),
          direction: t(edge.level ? 'tools.rising' : 'tools.falling'),
          us: edge.us.toFixed(2),
          width: prev ? (edge.us - prev.us).toFixed(2) : '—',
        })
      : t('tools.traceHint');
    pin.disabled = !edge && anchor === undefined;
    pin.setAttribute('aria-pressed', String(anchor !== undefined));
    pin.textContent = t(anchor === undefined ? 'tools.tracePin' : 'tools.traceClear');
    delta.textContent = anchor === undefined ? '' : `A ${time(anchor)}${edge ? `   Δt ${time(Math.abs(edge.us - anchor))}` : ''}`;
    get('time-span').textContent = `${time(span)} · ${Math.round(duration / span)}×`;
    zoomIn.disabled = duration / span >= 1024;
    zoomOut.disabled = fit.disabled = pan.hidden = span >= duration;
    pan.max = String(duration - span);
    pan.value = String(start);
    pan.setAttribute('aria-valuetext', time(start));
    draw();
  }

  function seek(i: number) {
    cursor = clamp(i, channel().edges.length - 1);
    const edge = current();
    if (capture && edge && (edge.us < start || edge.us > start + span)) start = clamp(edge.us - span / 2, capture.durationUs - span);
    refresh();
  }
  get('edge-prev').addEventListener('click', () => seek(cursor - 1));
  get('edge-next').addEventListener('click', () => seek(cursor + 1));
  picker.addEventListener('change', () => {
    selected = Number(picker.value);
    cursor = -1;
    refresh();
  });
  pin.addEventListener('click', () => {
    anchor = anchor === undefined ? current()?.us : undefined;
    refresh();
  });
  for (const svg of screen.querySelectorAll('svg.plot')) {
    svg.addEventListener('click', (event) => {
      if (!capture || !(event instanceof MouseEvent)) return;
      const rect = svg.getBoundingClientRect();
      const i = Math.floor((event.clientY - rect.top - top()) / lane);
      const edges = channels[i]?.edges;
      if (!edges?.length) return;
      selected = i;
      picker.value = String(i);
      const us = start + ((event.clientX - rect.left - left) * span) / (rect.width - left - 10);
      seek(edges.reduce((best, edge, n) => Math.abs(edge.us - us) < Math.abs(edges[best]!.us - us) ? n : best, 0));
    });
  }

  function zoom(factor: number) {
    if (!capture) return;
    const focus = current()?.us ?? channel().edges[0]?.us;
    const centre = focus !== undefined && focus >= start && focus <= start + span ? focus : start + span / 2;
    span = Math.min(capture.durationUs, span * factor);
    start = clamp(centre - span / 2, capture.durationUs - span);
    refresh();
  }
  zoomIn.addEventListener('click', () => zoom(0.5));
  zoomOut.addEventListener('click', () => zoom(2));
  fit.addEventListener('click', () => zoom(Infinity));
  pan.addEventListener('input', () => {
    start = Number(pan.value);
    refresh();
  });
  save.addEventListener('click', () => {
    if (capture) download(channels, capture.durationUs);
  });
  new ResizeObserver(draw).observe(screen);

  return {
    showCapture(e: Capture) {
      const keepView = capture?.decoder === e.decoder && capture?.durationUs === e.durationUs && channels.some((ch) => ch.edges.length);
      capture = e;
      channels = e.channels ?? [{ lead: 'CH0', pad: e.channel, idle: e.idle, edges: e.edges }];
      table.hidden = screen.hidden = false;
      cursor = -1;
      anchor = undefined;
      const first = channels.findIndex((ch) => ch.edges.length > 0);
      if (!keepView || !channels[selected]?.edges.length) selected = Math.max(0, first);
      const display = first < 0 ? channels.find((ch) => ch.pad) : channels[selected];
      model?.setAttribute('points', e.grounded && display ? detail(display, e.durationUs) : '');

      if (!keepView) span = initialSpan(channels, e.durationUs, (screen.clientWidth || 410) - left - 10);
      // A shorter burst may move completely out of frame. Keep the magnification and follow it.
      if (!keepView || !channels.some((ch) => ch.edges.some(({ us }) => us >= start && us <= start + span))) {
        start = clamp((channel().edges[0]?.us ?? 0) - span / 10, e.durationUs - span);
      }
      const uart = !e.decoder || e.decoder === 'uart';
      get('waveform').hidden = !uart;
      get('channels').hidden = uart;
      get('edge-stepper').hidden = first < 0;
      save.disabled = !e.grounded || !display;
      picker.replaceChildren(...channels.map(({ lead, edges }, i) => {
        const item = new Option(t('tools.traceCount', { lead, count: String(edges.length) }), String(i));
        item.disabled = edges.length === 0;
        return item;
      }));
      picker.value = String(selected);
      table.querySelector('tbody')?.replaceChildren(...measurements(e, t).map(([key, value]) => {
        const row = document.createElement('tr');
        row.append(Object.assign(document.createElement('th'), { scope: 'row', textContent: key }), Object.assign(document.createElement('td'), { textContent: value }));
        return row;
      }));
      refresh();
    },
    reset() {
      capture = undefined;
      channels = [];
      table.hidden = screen.hidden = true;
      model?.setAttribute('points', '');
    },
  };
}
