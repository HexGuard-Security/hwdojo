import { fill } from './session.ts';

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** This Monday-based calendar week and the previous eleven, ending today in the learner's timezone. */
export function activityDays(events: string[], now = new Date()) {
  const counts = new Map<number, number>();
  // An opening and a completion can have the same timestamp. Count each instant once.
  for (const instant of new Set(events.map(Date.parse))) {
    if (!Number.isFinite(instant) || instant > now.getTime()) continue;
    const date = midnight(new Date(instant));
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }

  const offset = 11 * 7 + (now.getDay() + 6) % 7;
  return Array.from({ length: offset + 1 }, (_, index) => {
    // Move by calendar dates, since a local day may have 23 or 25 hours.
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset + index);
    return { date, count: counts.get(date.getTime()) ?? 0 };
  });
}

export function renderActivity(root: HTMLElement, events: string[]) {
  const days = activityDays(events);
  const labels = root.dataset;
  const weeks = root.querySelector<HTMLElement>('[data-activity-weeks]')!;
  const dateText = root.querySelector<HTMLElement>('[data-activity-date]')!;
  const countText = root.querySelector<HTMLElement>('[data-activity-count]')!;
  const active = days.filter((day) => day.count > 0).length;
  root.querySelector<HTMLElement>('[data-active-days]')!.textContent =
    active === 1 ? labels.oneDay! : fill(labels.days!, { n: String(active) });

  const locale = document.documentElement.lang || 'en';
  const longDate = new Intl.DateTimeFormat(locale, { dateStyle: 'full' });
  const shortDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
  const month = new Intl.DateTimeFormat(locale, { month: 'short' });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const initial = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  weeks.querySelectorAll<HTMLElement>('[data-weekday]').forEach((label, index) => {
    label.dataset.long = weekday.format(days[index]!.date);
    label.dataset.short = initial.format(days[index]!.date);
  });

  const buttons: HTMLButtonElement[] = [];
  const today = days.length - 1;
  let selected = today;
  function select(index: number) {
    const button = buttons[index]!;
    buttons[selected]!.tabIndex = -1;
    buttons[selected]!.setAttribute('aria-pressed', 'false');
    selected = index;
    button.tabIndex = 0;
    button.setAttribute('aria-pressed', 'true');
    dateText.textContent = index === today ? labels.today! : shortDate.format(days[index]!.date);
    countText.textContent = button.dataset.caption!;
  }

  weeks.querySelectorAll<HTMLElement>('[data-week]').forEach((week, col) => {
    const start = col * 7;
    const monday = days[start]!.date;
    const label = week.querySelector<HTMLElement>('.month')!;
    label.dataset.start = shortDate.format(monday);
    label.dataset.month = col === 0 || monday.getDate() <= 7 ? month.format(monday) : '';
    week.replaceChildren(label);
    for (let index = start; index < start + 7 && index <= today; index++) {
      const { date, count } = days[index]!;
      const button = document.createElement('button');
      const text = count === 0 ? labels.none! : count === 1 ? labels.oneUpdate! : fill(labels.updates!, { n: String(count) });
      button.type = 'button';
      button.dataset.count = String(count);
      button.dataset.level = String(Math.min(count, 4));
      button.dataset.caption = text;
      button.title = longDate.format(date) + ' · ' + text;
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', 'false');
      if (index === today) button.setAttribute('aria-current', 'date');
      button.tabIndex = -1;
      button.onclick = () => select(index);
      week.append(button);
      buttons.push(button);
    }
  });
  select(today);

  // One tab stop. In a narrow card weeks run across the screen instead of down it.
  weeks.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const stacked = getComputedStyle(weeks).getPropertyValue('--stack-weeks').trim() === '1';
    const targets: Record<string, number> = {
      ArrowUp: selected - (stacked ? 7 : 1),
      ArrowDown: selected + (stacked ? 7 : 1),
      ArrowLeft: selected - (stacked ? 1 : 7),
      ArrowRight: selected + (stacked ? 1 : 7),
      Home: 0,
      End: today,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(Math.min(today, Math.max(0, next)));
    buttons[selected]!.focus();
  };
}
