import { HttpError } from './failure.ts';

/** Small client for /api/learning (same origin, cookie session). */
export interface ItemProgressDto {
  kind: 'lesson' | 'lab';
  slug: string;
  state: 'in-progress' | 'complete';
}

export interface LabProgressDto {
  slug: string;
  state: 'in-progress' | 'complete';
  met: string[];
  accessible: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/learning${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
  });
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()) as T;
}

export const learningApi = {
  roadmap: () => call<{ items: (ItemProgressDto & { path: string })[]; recent: string | null }>('/roadmap', { cache: 'no-store' }),
  labs: () => call<{ items: LabProgressDto[] }>('/labs', { cache: 'no-store' }),
  progress: (path: string) => call<{ items: ItemProgressDto[] }>(`/progress?path=${encodeURIComponent(path)}`),
  open: (path: string, lesson: string) => call<unknown>(`/lessons/${path}/${lesson}/open`, { method: 'POST' }),
  done: (path: string, lesson: string) => call<unknown>(`/lessons/${path}/${lesson}/done`, { method: 'POST' }),
  checkpoint: (path: string, lesson: string) =>
    call<{ answers: Record<string, string | string[]>; complete: boolean }>(`/checkpoints/${path}/${lesson}`),
  submit: (path: string, lesson: string, answers: Record<string, string | string[]>) =>
    call<{ passed: boolean; results: { id: string; correct: boolean; explanation: string }[] }>(`/checkpoints/${path}/${lesson}`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    }),
};
