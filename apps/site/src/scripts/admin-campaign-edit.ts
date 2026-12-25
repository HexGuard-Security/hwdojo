import { type HwdojoEditor, mountEditor } from '@hwdojo/editor';
import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/campaigns/edit?id=… (spec #139, ticket #171). */
type Audience = { kind: 'everyone' | 'pass' | 'no-pass' } | { kind: 'path'; path: string } | { kind: 'joined'; days: number };
interface Campaign {
  id: number;
  subject: string;
  preview: string;
  body: string;
  audience: Audience;
  state: 'draft' | 'scheduled' | 'waiting' | 'sending' | 'sent' | 'stopped';
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  count: number;
  results: { queued: number; sent: number; skipped: number; failed: number; visits: number };
  tag: string;
  sendAllowed: boolean;
  privacyVersion: string | null;
  configured: boolean;
  cap: { daily: number; sentToday: number; over: boolean } | null;
}
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const id = Number(new URLSearchParams(location.search).get('id'));
const api = (path: string, init: RequestInit & { json?: unknown } = {}) =>
  fetch(`/api/admin/campaigns/${id}${path}`, {
    credentials: 'same-origin',
    ...init,
    ...(init.json !== undefined ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.json) } : {}),
  }).catch(() => null);
const codeOf = async (r: Response | null) => (r ? ((await r.json().catch(() => ({}))) as { code?: string }).code : 'OFFLINE');

const viewer = await adminGate(s, `/admin/campaigns/edit?id=${id}`, 'campaigns');
if (viewer) {
  const status = $<HTMLElement>('[data-status]');
  const say = (text: string) => (status.textContent = text);
  const load = async (): Promise<Campaign | null> => {
    const r = await api('');
    return r?.ok ? ((await r.json()) as Campaign) : null;
  };
  let c = await load();
  if (!c) {
    const gate = $<HTMLElement>('[data-gate]');
    gate.hidden = false;
    gate.textContent = t('admin.camp.notFound');
  } else {
    for (const section of document.querySelectorAll<HTMLElement>('[data-admin]')) section.hidden = false;
    const field = (k: 'subject' | 'preview') => $<HTMLInputElement>(`[data-field="${k}"]`);
    const audience = $<HTMLSelectElement>('[data-audience]');
    const pathSel = $<HTMLSelectElement>('[data-path]');
    const days = $<HTMLInputElement>('[data-days]');
    const editable = () => c!.state === 'draft';

    // ---- saving: every change, a moment after typing stops ----
    let editor: HwdojoEditor | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const currentAudience = (): Audience => {
      const kind = audience.value as Audience['kind'];
      if (kind === 'path') return { kind, path: pathSel.value };
      if (kind === 'joined') return { kind, days: Math.max(1, Math.min(3650, Number(days.value) || 30)) };
      return { kind } as Audience;
    };
    const save = async () => {
      if (!editable()) return;
      const r = await api('', { json: { subject: field('subject').value.trim() || c!.subject, preview: field('preview').value, body: editor?.markdown() ?? c!.body, audience: currentAudience() } });
      say(r?.ok ? t('admin.camp.saved') : t('admin.camp.notSaved'));
      if (r?.ok) await refresh(false);
    };
    const later = () => {
      say(t('admin.camp.saving'));
      clearTimeout(timer);
      timer = setTimeout(() => void save(), 600);
    };
    const flush = async () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
        await save();
      }
    };

    // ---- who gets it: a live count of exactly who would get it now ----
    const rows = () => {
      for (const n of document.querySelectorAll<HTMLElement>('[data-path-row]')) n.hidden = audience.value !== 'path';
      for (const n of document.querySelectorAll<HTMLElement>('[data-days-row]')) n.hidden = audience.value !== 'joined';
    };
    const count = async () => {
      const r = await fetch('/api/admin/campaigns/count', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(currentAudience()) }).catch(() => null);
      if (r?.ok) $<HTMLElement>('[data-count]').textContent = t('admin.camp.count', { n: String(((await r.json()) as { count: number }).count) });
    };
    for (const n of [audience, pathSel, days])
      n.addEventListener('change', () => {
        rows();
        void count();
        later();
      });

    // ---- previews: desktop, phone, dark and the plain text, of the email as sent ----
    const frame = $<HTMLIFrameElement>('[data-frame]');
    const plain = $<HTMLPreElement>('[data-plain]');
    let view = 'desktop';
    const preview = async () => {
      const r = await api('/render');
      if (!r?.ok) return;
      const mail = (await r.json()) as { html: string; text: string };
      frame.hidden = view === 'text';
      plain.hidden = view !== 'text';
      frame.classList.toggle('phone', view === 'phone');
      // Dark: the email's own dark-mode rules, applied as a dark-mode mail client would.
      frame.srcdoc = view === 'dark' ? mail.html.replace('@media (prefers-color-scheme: dark){', '@media all{') : mail.html;
      plain.textContent = mail.text;
    };
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]'))
      b.addEventListener('click', async () => {
        for (const o of document.querySelectorAll<HTMLButtonElement>('[data-view]')) o.setAttribute('aria-pressed', String(o === b));
        view = b.dataset.view!;
        await flush();
        await preview();
      });

    // ---- confirming the actions that send ----
    const dialog = $<HTMLDialogElement>('[data-confirm]');
    const confirmed = (title: string, lede: string, go: string) =>
      new Promise<boolean>((resolve) => {
        $<HTMLElement>('[data-confirm-title]').textContent = title;
        $<HTMLElement>('[data-confirm-lede]').textContent = lede;
        $<HTMLElement>('[data-confirm-go]').textContent = go;
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
        dialog.returnValue = '';
        dialog.showModal();
      });
    const failed = (code: string | undefined) => say(t(`admin.camp.error.${code ?? 'OFFLINE'}`) === `admin.camp.error.${code}` ? t('admin.camp.failed') : t(`admin.camp.error.${code ?? 'OFFLINE'}`));

    $<HTMLButtonElement>('[data-test]').addEventListener('click', async (e) => {
      const b = e.currentTarget as HTMLButtonElement;
      b.disabled = true;
      await flush();
      const r = await api('/test', { json: {} });
      b.disabled = false;
      if (r?.ok) say(t('admin.camp.testSent'));
      else failed(await codeOf(r));
    });
    $<HTMLButtonElement>('[data-send]').addEventListener('click', async () => {
      await flush();
      if (!(await confirmed(t('admin.camp.sendTitle'), t('admin.camp.sendLede', { n: String(c!.count) }), t('admin.camp.sendGo')))) return;
      const r = await api('/send', { json: {} });
      if (r?.ok) say(t('admin.camp.sendStarted', { n: String(((await r.json()) as { queued: number }).queued) }));
      else failed(await codeOf(r));
      await refresh(true);
    });
    $<HTMLButtonElement>('[data-schedule]').addEventListener('click', async () => {
      const at = $<HTMLInputElement>('[data-at]').value;
      if (!at) return void say(t('admin.camp.atNeeded'));
      await flush();
      const r = await api('/schedule', { json: { at: new Date(at).toISOString() } });
      if (r?.ok) say(t('admin.camp.scheduled'));
      else failed(await codeOf(r));
      await refresh(true);
    });
    $<HTMLButtonElement>('[data-cancel]').addEventListener('click', async () => {
      const r = await api('/cancel', { json: {} });
      if (r?.ok) say(t('admin.camp.cancelled'));
      else failed(await codeOf(r));
      await refresh(true);
    });
    $<HTMLButtonElement>('[data-stop]').addEventListener('click', async () => {
      if (!(await confirmed(t('admin.camp.stopTitle'), t('admin.camp.stopLede'), t('admin.camp.stop')))) return;
      const r = await api('/stop', { json: {} });
      if (r?.ok) say(t('admin.camp.stopped', { n: String(((await r.json()) as { skipped: number }).skipped) }));
      else failed(await codeOf(r));
      await refresh(true);
    });
    $<HTMLButtonElement>('[data-delete]').addEventListener('click', async () => {
      if (!(await confirmed(t('admin.camp.deleteTitle'), t('admin.camp.deleteLede'), t('admin.camp.delete')))) return;
      const r = await api('/delete', { json: {} });
      if (r?.ok) location.href = '/admin/campaigns';
      else failed(await codeOf(r));
    });

    // ---- drawing the state ----
    const draw = () => {
      const x = c!;
      $<HTMLElement>('[data-title]').textContent = x.subject;
      document.title = `${x.subject} · ${t('admin.section.campaigns')} · hwdojo`;
      const notice = $<HTMLElement>('[data-notice]');
      notice.hidden = x.sendAllowed && x.configured;
      notice.textContent = !x.configured ? t('admin.camp.notConfigured') : t('admin.camp.privacyOff');
      for (const n of [field('subject'), field('preview'), audience, pathSel, days]) n.disabled = !editable();
      const capLine = $<HTMLElement>('[data-cap]');
      capLine.hidden = !x.cap?.over;
      if (x.cap?.over) capLine.textContent = t('admin.camp.capOver', { cap: String(x.cap.daily), today: String(x.cap.sentToday), n: String(x.count) });
      $<HTMLElement>('[data-count]').textContent = t('admin.camp.count', { n: String(x.count) });
      const when = (iso: string | null) => (iso ? formatDateTime(new Date(iso), tz) : '');
      $<HTMLElement>('[data-state-line]').textContent =
        x.state === 'scheduled' ? t('admin.camp.line.scheduled', { when: when(x.scheduledAt) }) : x.state === 'waiting' ? t('admin.camp.line.waiting', { when: when(x.scheduledAt) }) : x.state === 'sending' ? t('admin.camp.line.sending', { when: when(x.startedAt) }) : x.state === 'sent' ? t('admin.camp.line.sent', { when: when(x.finishedAt) }) : x.state === 'stopped' ? t('admin.camp.line.stopped', { when: when(x.finishedAt) }) : t('admin.camp.line.draft');
      const canSend = x.sendAllowed && x.configured;
      $<HTMLElement>('[data-draft-actions]').hidden = !(x.state === 'draft' || x.state === 'waiting');
      $<HTMLButtonElement>('[data-send]').disabled = !canSend;
      $<HTMLButtonElement>('[data-send]').textContent = x.state === 'waiting' ? t('admin.camp.sendLate') : t('admin.camp.sendNow');
      $<HTMLButtonElement>('[data-schedule]').disabled = !canSend || x.state !== 'draft';
      $<HTMLInputElement>('[data-at]').disabled = !canSend || x.state !== 'draft';
      $<HTMLButtonElement>('[data-delete]').hidden = x.state !== 'draft';
      $<HTMLButtonElement>('[data-cancel]').hidden = !(x.state === 'scheduled' || x.state === 'waiting');
      $<HTMLButtonElement>('[data-stop]').hidden = x.state !== 'sending';
      $<HTMLButtonElement>('[data-test]').disabled = !x.configured;
      const results = $<HTMLElement>('[data-results]');
      results.replaceChildren(
        ...(['sent', 'queued', 'skipped', 'failed', 'visits'] as const).map((k) => {
          const d = document.createElement('div');
          d.append(Object.assign(document.createElement('dt'), { textContent: t(`admin.camp.res.${k}`) }), Object.assign(document.createElement('dd'), { textContent: String(x.results[k]) }));
          return d;
        }),
      );
      $<HTMLElement>('[data-tag]').textContent = t('admin.camp.tag', { tag: x.tag });
    };
    const refresh = async (andPreview: boolean) => {
      const next = await load();
      if (next) c = next;
      draw();
      if (andPreview) await preview();
    };

    field('subject').value = c.subject;
    field('preview').value = c.preview;
    audience.value = c.audience.kind;
    if (c.audience.kind === 'path') pathSel.value = c.audience.path;
    if (c.audience.kind === 'joined') days.value = String(c.audience.days);
    rows();
    for (const k of ['subject', 'preview'] as const) field(k).addEventListener('input', later);
    draw();
    editor = await mountEditor({
      root: $<HTMLElement>('[data-editor]'),
      markdown: c.body,
      readOnly: !editable(),
      blocks: ['paragraph', 'heading', 'bullet_list', 'ordered_list', 'button'],
      t: (k, v) => t(`admin.${k}`, v),
      imageUrl: () => null,
      images: () => [],
      upload: async () => null,
      searchLinks: async () => [],
      onChange: later,
      announce: say,
      toast: say,
    });
    await preview();
    addEventListener('beforeunload', () => void flush());
  }
}
