/** Dashboard data never supplies links. Resolve every progress row against this build's published catalogue. */
export interface DojoItem {
  kind: 'lesson' | 'lab';
  path: string;
  slug: string;
  state: 'in-progress' | 'complete';
  updatedAt: string;
  completedAt: string | null;
  accessible: boolean;
  met: string[];
}
export interface DojoSnapshot {
  hasPass: boolean;
  items: DojoItem[];
  events: string[];
  cohort: { rank: number; total: number } | null;
}

interface Resource {
  slug: string;
  url: string;
  title: string;
  minutes: number;
}
export interface DojoCatalog {
  paths: {
    slug: string;
    title: string;
    url: string;
    items: (Resource & { kind: 'lesson' | 'lab'; optional: boolean })[];
  }[];
  labs: (Resource & { benchUrl: string; access: 'free' | 'paid' })[];
}

export const areas = ['basics','boards','interfaces','firmware','wireless','devices'] as const;
export type Area = typeof areas[number];
const topics: Record<string, Area> = {
  'getting-started': 'basics', electronics: 'basics',
  'pcb-reverse-engineering': 'boards', 'memory-chips': 'boards', 'microcontroller-security': 'boards',
  'wired-interfaces': 'interfaces', 'usb-ethernet-and-can': 'interfaces',
  'firmware-analysis': 'firmware', 'embedded-linux': 'firmware', 'firmware-reverse-engineering': 'firmware',
  'debugging-firmware': 'firmware', 'advanced-firmware-reverse-engineering': 'firmware',
  'wireless-basics': 'wireless', 'bluetooth-low-energy': 'wireless', 'smart-home-radios': 'wireless', 'rfid-and-access-control': 'wireless',
  'physical-access-and-supply-chain': 'devices', 'embedded-security': 'devices', 'device-ecosystems': 'devices', 'assessing-a-device': 'devices',
};

export type PickMode = 'course' | 'short' | 'practice' | 'review';
export interface StudyItem extends Resource {
  kind: DojoItem['kind'];
  path: string;
  area: Area;
  track?: DojoCatalog['paths'][number] | undefined;
  progress?: DojoItem | undefined;
  available: boolean;
  required: boolean;
  target: string;
}
const key = (item: Pick<DojoItem, 'kind' | 'slug'>, path: string) =>
  item.kind === 'lab' ? 'lab/' + item.slug : 'lesson/' + path + '/' + item.slug;
const complete = (item: StudyItem) => item.progress?.state === 'complete';
const newest = (a: StudyItem, b: StudyItem) => (b.progress?.updatedAt ?? '').localeCompare(a.progress?.updatedAt ?? '');
const tally = (items: StudyItem[]) => ({ done: items.filter(complete).length, total: items.length });

export function dashboard(catalog: DojoCatalog, snapshot: DojoSnapshot) {
  const rows = new Map(snapshot.items.map((row) => [key(row, row.path), row]));
  const labs = new Map(catalog.labs.map((lab) => [lab.slug, lab]));
  const all = new Map<string, StudyItem>();
  function register(resource: Resource & { kind: DojoItem['kind']; optional: boolean }, track?: DojoCatalog['paths'][number]) {
    const path = track?.slug ?? '';
    const id = key(resource, path);
    const existing = all.get(id);
    // Shared labs count once in overall coverage, but still count towards each path.
    if (existing && (existing.required || resource.optional)) return existing;
    const progress = rows.get(id);
    const lab = resource.kind === 'lab' ? labs.get(resource.slug) : undefined;
    if (resource.kind === 'lab' && !lab) return;
    const item: StudyItem = {
      ...resource, path, track, progress, required: !resource.optional,
      area: topics[path] ?? 'devices',
      available: !lab || ((lab.access === 'free' || snapshot.hasPass) && progress?.accessible !== false),
      target: lab && progress?.state === 'in-progress' ? lab.benchUrl + '#resume' : resource.url,
    };
    all.set(id, item);
    return item;
  }
  const tracks = catalog.paths.map((track) => {
    const required = track.items.flatMap((item) => {
      const entry = register(item, track);
      return !item.optional && entry ? [entry] : [];
    });
    const counts = tally(required);
    return { ...counts, title: track.title, url: track.url, slug: track.slug, finished: counts.total > 0 && counts.done === counts.total };
  });
  for (const lab of catalog.labs) register({ ...lab, kind: 'lab', optional: true });
  const items = [...all.values()];
  const curriculum = items.filter((item) => item.required);
  const recent = items.filter((item) => item.progress).sort(newest);
  const active = recent.filter((item) => item.available && !complete(item));
  const focus = active[0]?.path || recent[0]?.path;
  const next = items.filter((item) => item.available && !complete(item)).sort((a, b) =>
    Number(!!b.progress) - Number(!!a.progress)
      || (a.progress && b.progress ? newest(a,b) : 0)
      || Number(b.required) - Number(a.required)
      || Number(b.path === focus) - Number(a.path === focus));
  const review = recent.filter((item) => item.available && complete(item));
  const lead = next[0] ?? review[0];
  const skills = areas.map((area) => {
    const group = curriculum.filter((item) => item.area === area);
    return { area, ...tally(group), example: group.find((item) => item.available && !complete(item)) ?? group.find((item) => item.available) };
  });
  function suggestions(mode: PickMode) {
    if (mode === 'review') return review;
    if (mode === 'practice') return next.filter((item) => item.kind === 'lab');
    if (mode === 'short') return next.filter((item) => item.minutes <= 15);
    return next.filter((item) => item !== lead);
  }
  return {
    coverage: tally(curriculum), tracks, lead, skills, suggestions, recent,
    lessons: tally(items.filter((item) => item.kind === 'lesson')),
    labs: tally(items.filter((item) => item.kind === 'lab')),
    finished: recent.filter(complete).sort((a,b) => (b.progress!.completedAt ?? '').localeCompare(a.progress!.completedAt ?? '')),
  };
}
