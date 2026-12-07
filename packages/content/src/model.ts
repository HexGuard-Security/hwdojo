/** The content model the site renders. Everything here is public. */

export type ContentSet = 'production' | 'staging' | 'test';
export type Status = 'draft' | 'published' | 'retired';
/** hwdojo has one certification, CHH (Certified Hardware Hacker): every Path counts towards it. */
export type Level = 'CHH';
export const LEVELS: readonly Level[] = ['CHH'];

/** The drawn icons a Path can show on its card (one visual language); a Path without one gets `chip`. */
export const PATH_ICONS = ['compass', 'connector', 'chip', 'memory', 'binary', 'radio', 'bolt', 'bug', 'lock', 'key', 'mesh', 'cloud'] as const;
export type PathIcon = (typeof PATH_ICONS)[number];

interface ItemBase {
  slug: string;
  title: string;
  minutes: number;
  status: Status;
  optional: boolean;
  url: string;
}

export type ItemSummary = (ItemBase & { kind: 'lesson' }) | (ItemBase & { kind: 'lab'; access: 'free' | 'paid' });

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
  icon: PathIcon;
}

/** How a page appears in search results and shared links (#157): overrides, else the defaults. */
export interface SearchFields {
  title: string;
  description: string;
  /** Kept out of search engines (noindex, and out of the sitemap). */
  hidden: boolean;
}

/** The default search title of a Path or Lesson, as its page has always shown it. */
export const defaultSearchTitle = (title: string, pathTitle?: string) => (pathTitle ? `${title} · ${pathTitle} · hwdojo` : `${title} · hwdojo`);

/** Google cuts titles and descriptions longer than these (Publish warns, never blocks). */
export const SEARCH_LIMITS = { title: 60, description: 160, thinDescription: 50 } as const;

/** The site's own pages with search fields in the admin's Search & links section. */
export const SITE_PAGES = ['home', 'paths', 'labs', 'articles', 'glossary', 'pricing'] as const;
export type SitePageId = (typeof SITE_PAGES)[number];
export type SitePages = Partial<Record<SitePageId, { title?: string | undefined; description?: string | undefined }>>;

export interface PathPage extends PathSummary {
  introHtml: string;
  search: SearchFields;
  modules: ModulePage[];
  /** Last git commit touching the Path's folder (ISO date), or null outside git. */
  updatedAt: string | null;
}

export interface LessonLink {
  title: string;
  url: string;
}

/** What a Visitor can see of a Checkpoint: prompts and options, never answers. */
export type PublicQuestion =
  | { id: string; kind: 'single' | 'multiple'; prompt: string; options: { id: string; text: string }[] }
  | { id: string; kind: 'short'; prompt: string };

export interface PublicCheckpoint {
  questions: PublicQuestion[];
}

/** Server-only grading data for one Checkpoint. */
export type GradedQuestion =
  | { id: string; kind: 'single'; answer: string; explanation: string }
  | { id: string; kind: 'multiple'; answer: string[]; explanation: string }
  | { id: string; kind: 'short'; accepted: string[]; explanation: string };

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
  checkpoint: PublicCheckpoint | null;
  /** The Path's Level, for structured data. */
  level: Level;
  /** Last git commit touching the Lesson's folder (ISO date), or null outside git. */
  updatedAt: string | null;
  /** Estimated reading time of the body, in minutes (at least 1). */
  readingMinutes: number;
  search: SearchFields;
}

export interface LabPage {
  slug: string;
  title: string;
  summary: string;
  minutes: number;
  status: Status;
  access: 'free' | 'paid';
  url: string;
  benchUrl: string;
  board: { id: string; name: string; mcu: string };
  tools: string[];
  learn: string[];
  introHtml: string;
  /** Step titles are public; Step bodies and hints are Bench-only (ADR 0005). */
  steps: { slug: string; title: string }[];
  /** Last git commit touching the Lab's folder (ISO date), or null outside git. */
  updatedAt: string | null;
}

/** A page an Article or term points readers to. */
export interface RelatedLink {
  kind: 'path' | 'lesson' | 'lab' | 'article' | 'term';
  title: string;
  url: string;
}

/** A Glossary term (#156) at /glossary/<slug>. */
export interface TermPage {
  slug: string;
  title: string;
  /** Also known as. */
  aka: string[];
  definition: string;
  status: Status;
  url: string;
  /** The optional longer explanation, rendered; empty when there is none. */
  html: string;
  related: RelatedLink[];
  /** Published Lessons and Articles that link to this term, computed at build. */
  usedIn: RelatedLink[];
  updatedAt: string | null;
  search: SearchFields;
}

/** An Article (spec #139, ticket #155): a standalone guide at /articles/<slug>. */
export interface ArticlePage {
  slug: string;
  title: string;
  summary: string;
  status: Status;
  url: string;
  html: string;
  /** The cover image's rendered <picture> (or <img> for SVG), or null. */
  coverHtml: string | null;
  related: RelatedLink[];
  /** The author's public name: never an email address. */
  author: string;
  /** First Published (ISO), or null for a Draft. */
  publishedAt: string | null;
  /** Last change to the words (ISO), or null. */
  updatedAt: string | null;
  readingMinutes: number;
  search: SearchFields;
}

export interface SiteNotice {
  text: string;
  startsAt: string | null;
  endsAt: string | null;
}

/** Is the notice showing at `now`? */
export const noticeActive = (n: SiteNotice | null | undefined, now: Date): n is SiteNotice =>
  Boolean(n?.text) && (!n!.startsAt || new Date(n!.startsAt) <= now) && (!n!.endsAt || now < new Date(n!.endsAt));

export type Currency = 'INR' | 'USD';

/** Pass prices (ADR 0004). Amounts in minor units (paise, cents). */
export interface Pricing {
  placeholder: boolean;
  /** Checkout open or closed (#164): when closed, the Pricing page shows no Buy buttons and the server refuses checkout. */
  checkoutOpen: boolean;
  plans: { id: string; months: number; prices: Record<Currency, number> }[];
}

export const LEGAL_PAGES = ['terms', 'privacy', 'refunds'] as const;
export type LegalPageId = (typeof LEGAL_PAGES)[number];

/** A legal policy and every version of it, newest (the one in effect) first. */
export interface LegalPage {
  id: LegalPageId;
  title: string;
  description: string;
  url: string;
  versions: { effective: string; url: string; html: string }[];
}

export interface SiteContent {
  contentSet: ContentSet;
  legal: LegalPage[];
  accessibility: { title: string; description: string; updated: string; html: string } | null;
  /** Who sells hwdojo (content/legal/seller.yaml), for the footer's company line. */
  seller: { legalName: string; tradingAs: string; city: string } | null;
  catalogue: { level: Level; paths: PathSummary[] }[];
  paths: PathPage[];
  lessons: LessonPage[];
  labs: LabPage[];
  /** Articles, newest first by publish date. */
  articles: ArticlePage[];
  /** Glossary terms, A to Z. */
  terms: TermPage[];
  pricing: Pricing;
  /** Search overrides for the landing page, /paths, /labs and Pricing; each page has its own defaults. */
  sitePages: SitePages;
}

/** Server-only output of the content build. Never part of the static site. */
export interface ServerManifest {
  contentSet: ContentSet;
  /** URLs a Visitor can reach in this build (Published and Retired; Drafts only outside production). */
  urls: string[];
  /** Effective date of the Terms in this build: what a new Account records as accepted. */
  termsVersion: string | null;
  /** The seller's name and postal address, for the footer of every Campaign (#170). */
  sellerAddress?: string;
  /** content/redirects.yaml: renamed URLs, served as 301s. */
  redirects: { from: string; to: string }[];
  /** Every Path in this build with its Items in order (metrics' drop-off and the admin content view). */
  paths: { slug: string; title: string; status: Status; items: { kind: 'lesson' | 'lab'; slug: string; title: string; optional: boolean }[] }[];
  /** Every Lesson in this build, so the server can check Progress requests against content. */
  lessons: { path: string; lesson: string; status: Status; hasCheckpoint: boolean }[];
  /** Every Lab in this build, with where its firmware lives (relative to the content directory). */
  labs: {
    slug: string;
    title?: string;
    status: Status;
    access: 'free' | 'paid';
    board: string;
    firmware: string;
    flag: { word: string; length: number; encoding: string; version: number };
    /** Bench-only: Step bodies (rendered) and hints. */
    steps: { slug: string; title: string; html: string; hints: string[] }[];
    /** The Lab's Checks, bundled as a browser ES module (default export: slug → predicate). */
    checksJs: string;
  }[];
  /** The same prices the pricing page shows; the server charges exactly these. */
  pricing: Pricing;
  /** The Site notice (#165): the server shows it at the top of every page between its times; null when there is none. */
  siteNotice?: SiteNotice | null;
  /** Checkpoint answers and explanations, keyed by "<path>/<lesson>". Server-only. */
  checkpoints: Record<string, { questions: GradedQuestion[] }>;
}

export const lessonKey = (path: string, lesson: string) => `${path}/${lesson}`;

export const pathUrl = (path: string) => `/paths/${path}`;
export const lessonUrl = (path: string, lesson: string) => `/paths/${path}/${lesson}`;
export const labUrl = (lab: string) => `/labs/${lab}`;
export const articleUrl = (article: string) => `/articles/${article}`;
export const termUrl = (term: string) => `/glossary/${term}`;
export const benchUrl = (lab: string) => `/labs/${lab}/bench`;
