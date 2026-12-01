/** The content model the site renders. Everything here is public. */

export type ContentSet = 'production' | 'staging' | 'test';
export type Status = 'draft' | 'published' | 'retired';
export type Level = 'CHH' | 'CHHP' | 'CHHE';
export const LEVELS: readonly Level[] = ['CHH', 'CHHP', 'CHHE'];

export interface ItemSummary {
  kind: 'lesson';
  slug: string;
  title: string;
  minutes: number;
  status: Status;
  optional: boolean;
  url: string;
}

export interface ModulePage {
  slug: string;
  title: string;
  items: ItemSummary[];
}

export interface PathSummary {
  slug: string;
  title: string;
  level: Level;
  summary: string;
  status: Status;
  url: string;
  moduleCount: number;
  itemCount: number;
}

export interface PathPage extends PathSummary {
  introHtml: string;
  modules: ModulePage[];
}

export interface LessonLink {
  title: string;
  url: string;
}

export interface LessonPage {
  pathSlug: string;
  pathTitle: string;
  slug: string;
  title: string;
  summary: string;
  minutes: number;
  status: Status;
  url: string;
  html: string;
  /** Null for a Retired Lesson, which is out of the Path's navigation. */
  moduleTitle: string | null;
  previous: LessonLink | null;
  next: LessonLink | null;
}

export interface SiteContent {
  contentSet: ContentSet;
  catalogue: { level: Level; paths: PathSummary[] }[];
  paths: PathPage[];
  lessons: LessonPage[];
}

/** Server-only output of the content build. Never part of the static site. */
export interface ServerManifest {
  contentSet: ContentSet;
  /** URLs a Visitor can reach in this build (Published and Retired; Drafts only outside production). */
  urls: string[];
}

export const pathUrl = (path: string) => `/paths/${path}`;
export const lessonUrl = (path: string, lesson: string) => `/paths/${path}/${lesson}`;
export const labUrl = (lab: string) => `/labs/${lab}`;
