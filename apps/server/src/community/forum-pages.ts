import { randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db.ts';
import { escapeHtml } from '../hw101/shell.ts';
import { communityMembers, forumPosts, forumThreads } from '../schema.ts';
import { CATEGORIES, type Category, categoryBySlug } from '@hwdojo/shared/forum-categories';
import { badgesOf, postBadges, type ShownBadge, type Village } from './badges.ts';
import { PAGE_SIZE, threadUrl } from './forum.ts';

/** Threads per list page. */
export const THREADS_PER_PAGE = 30;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const time = (d: Date) => `<time datetime="${d.toISOString().replace(/\.\d{3}Z$/, 'Z')}">${day(d)}</time>`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** A post's HTML as plain text, for page descriptions (escaped again where it's used). */
const plainText = (html: string) =>
  html
    .replace(/<\/(p|li|h3|h4|blockquote|pre|td|th|tr)>|<br>|<hr>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&(amp|lt|gt|quot);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[e] ?? '')
    .replace(/\s+/g, ' ')
    .trim();

export interface ThreadItem {
  id: number;
  slug: string;
  title: string;
  category: string;
  replyCount: number;
  lastPostAt: Date;
  lockedAt: Date | null;
  handle: string | null;
}

interface PostRow {
  id: number;
  authorId: string | null;
  body: string;
  bodyHtml: string;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  hiddenAt: Date | null;
  handle: string | null;
  displayName: string | null;
}

export type Page = { title: string; description: string; path: string; main: string; noindex?: boolean };
type Result = Page | { redirect: string } | null;

const opener = alias(forumPosts, 'opener');

/**
 * The HW101 forum's pages (plan 3a, ADR 0010): rendered per request, the same for every visitor.
 * Threads whose opening post a Moderator hid stay out of every list and search; their page shows
 * them as hidden. Everything Members wrote is escaped here, except post HTML, which was rendered
 * through the allow-list when it was written (community/markdown.ts).
 */
export class ForumPages {
  private readonly db: Db;
  /** Snippet markers nobody can type: a random nonce per process. */
  private readonly mark = randomBytes(8).toString('hex');
  private readonly villages: Village[];
  constructor(db: Db, villages: Village[] = []) {
    this.db = db;
    this.villages = villages;
  }

  private threads(where: ReturnType<typeof and>, limit: number, offset = 0): Promise<ThreadItem[]> {
    return this.db
      .select({
        id: forumThreads.id,
        slug: forumThreads.slug,
        title: forumThreads.title,
        category: forumThreads.category,
        replyCount: forumThreads.replyCount,
        lastPostAt: forumThreads.lastPostAt,
        lockedAt: forumThreads.lockedAt,
        handle: communityMembers.handle,
      })
      .from(forumThreads)
      .innerJoin(opener, and(eq(opener.threadId, forumThreads.id), eq(opener.isOpener, true)))
      .leftJoin(communityMembers, eq(communityMembers.userId, forumThreads.authorId))
      .where(and(isNull(opener.hiddenAt), where))
      .orderBy(desc(forumThreads.lastPostAt), desc(forumThreads.id))
      .limit(limit)
      .offset(offset);
  }

  private async countThreads(category?: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(forumThreads)
      .innerJoin(opener, and(eq(opener.threadId, forumThreads.id), eq(opener.isOpener, true)))
      .where(and(isNull(opener.hiddenAt), category ? eq(forumThreads.category, category) : undefined));
    return row?.n ?? 0;
  }

  /** The newest threads, for the static home page's "Latest on the forum". */
  async recent(limit = 5) {
    const rows = await this.threads(undefined, limit);
    return rows.map((t) => ({ title: t.title, url: threadUrl(t), category: t.category, replies: t.replyCount, lastPostAt: t.lastPostAt.toISOString() }));
  }

  /** A Member's threads, newest first, for their profile. */
  async threadsBy(handle: string, limit = 20): Promise<ThreadItem[]> {
    return this.threads(eq(communityMembers.handle, handle), limit);
  }

  private threadList(items: ThreadItem[], showCategory: boolean): string {
    if (items.length === 0) return '<p class="empty">No threads yet.</p>';
    return `<ol class="threads">${items
      .map((t) => {
        const category = categoryBySlug(t.category);
        const meta = [
          showCategory && category ? `<a href="/forum/${category.slug}">${escapeHtml(category.name)}</a>` : '',
          t.handle ? `by <a href="/u/${escapeHtml(t.handle)}">@${escapeHtml(t.handle)}</a>` : 'by a deleted member',
          plural(t.replyCount, 'reply', 'replies'),
          time(t.lastPostAt),
          t.lockedAt ? 'locked' : '',
        ].filter(Boolean);
        return `<li class="thread"><a class="thread-title" href="${threadUrl(t)}">${escapeHtml(t.title)}</a><p class="meta">${meta.join(' · ')}</p></li>`;
      })
      .join('')}</ol>`;
  }

  private pager(base: string, page: number, pages: number): string {
    if (pages <= 1) return '';
    const link = (p: number, label: string, rel: string) => `<a href="${base}${p > 1 ? `?page=${p}` : ''}" rel="${rel}">${label}</a>`;
    return `<nav class="pages" aria-label="Pages">${page > 1 ? link(page - 1, 'Newer', 'prev') : ''}<span>Page ${page} of ${pages}</span>${page < pages ? link(page + 1, 'Older', 'next') : ''}</nav>`;
  }

  private searchForm(q = ''): string {
    return `<form class="forum-search" action="/forum/search" method="get" role="search"><label for="forum-q">Search the forum</label><input id="forum-q" name="q" type="search" maxlength="200" value="${escapeHtml(q)}"><button class="button" type="submit">Search</button></form>`;
  }

  async index(): Promise<Page> {
    const counts = await this.db
      .select({ category: forumThreads.category, n: count() })
      .from(forumThreads)
      .innerJoin(opener, and(eq(opener.threadId, forumThreads.id), eq(opener.isOpener, true)))
      .where(isNull(opener.hiddenAt))
      .groupBy(forumThreads.category);
    const n = (slug: string) => counts.find((c) => c.category === slug)?.n ?? 0;
    const latest = await this.threads(undefined, 20);
    const categories = `<ul class="categories">${CATEGORIES.map(
      (c) => `<li><h2><a href="/forum/${c.slug}">${escapeHtml(c.name)}</a></h2><p>${escapeHtml(c.blurb)}</p><p class="meta">${plural(n(c.slug), 'thread', 'threads')}</p></li>`,
    ).join('')}</ul>`;
    return {
      title: 'Forum · HW101',
      description: 'The HW101 forum: hardware hacking questions, teardowns, badges, villages and talks.',
      path: '/forum',
      main: `<section class="wrap forum">
<header class="forum-head"><p class="label">Community</p><h1 class="display">Forum</h1><p class="lede">Ask questions, show what you opened up, and help the next person. Anyone can read; members can post.</p><p class="actions"><a class="button primary" href="/forum/new">Start a thread</a></p>${this.searchForm()}</header>
${categories}
<h2 class="section-title">Latest threads</h2>
${this.threadList(latest, true)}
</section>`,
    };
  }

  async category(slug: string, page: number): Promise<Page | null> {
    const category = categoryBySlug(slug);
    if (!category) return null;
    const pages = Math.max(1, Math.ceil((await this.countThreads(slug)) / THREADS_PER_PAGE));
    if (page > pages) return null;
    const items = await this.threads(eq(forumThreads.category, slug), THREADS_PER_PAGE, (page - 1) * THREADS_PER_PAGE);
    return {
      title: `${category.name} · Forum · HW101`,
      description: category.blurb,
      path: `/forum/${slug}${page > 1 ? `?page=${page}` : ''}`,
      main: this.categoryMain(category, items, page, pages),
    };
  }

  private categoryMain(category: Category, items: ThreadItem[], page: number, pages: number): string {
    return `<section class="wrap forum">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/forum">Forum</a></nav>
<header class="forum-head"><h1 class="display">${escapeHtml(category.name)}</h1><p class="lede">${escapeHtml(category.blurb)}</p><p class="actions"><a class="button primary" href="/forum/new?category=${category.slug}">Start a thread</a></p></header>
${this.threadList(items, false)}
${this.pager(`/forum/${category.slug}`, page, pages)}
</section>`;
  }

  /** A thread's page, a redirect to its one address, or null (not there). */
  async thread(ref: string, page: number, search: string): Promise<Result> {
    const m = /^(\d{1,15})(?:-(.*))?$/.exec(ref);
    if (!m) return null;
    const [t] = await this.db.select().from(forumThreads).where(eq(forumThreads.id, Number(m[1])));
    if (!t) return null;
    // A thread whose opening post a Moderator hid has no title anywhere, its address included.
    const [first] = await this.db.select().from(forumPosts).where(and(eq(forumPosts.threadId, t.id), eq(forumPosts.isOpener, true)));
    const hidden = Boolean(first?.hiddenAt);
    const url = hidden ? `/forum/t/${t.id}` : threadUrl(t);
    if ((hidden ? m[2] !== undefined : m[2] !== t.slug)) return { redirect: `${url}${search}` };
    const [total] = await this.db.select({ n: count() }).from(forumPosts).where(eq(forumPosts.threadId, t.id));
    const pages = Math.max(1, Math.ceil((total?.n ?? 0) / PAGE_SIZE));
    if (page > pages) return null;
    const posts: PostRow[] = await this.db
      .select({
        id: forumPosts.id,
        authorId: forumPosts.authorId,
        body: forumPosts.body,
        bodyHtml: forumPosts.bodyHtml,
        createdAt: forumPosts.createdAt,
        editedAt: forumPosts.editedAt,
        deletedAt: forumPosts.deletedAt,
        hiddenAt: forumPosts.hiddenAt,
        handle: communityMembers.handle,
        displayName: communityMembers.displayName,
      })
      .from(forumPosts)
      .leftJoin(communityMembers, eq(communityMembers.userId, forumPosts.authorId))
      .where(eq(forumPosts.threadId, t.id))
      .orderBy(asc(forumPosts.createdAt), asc(forumPosts.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const badges = await badgesOf(this.db, this.villages, [...new Set(posts.flatMap((p) => p.authorId ?? []))]);
    const category = categoryBySlug(t.category);
    const title = hidden ? 'A hidden thread' : t.title;
    const openerText = first && !first.hiddenAt && !first.deletedAt ? plainText(first.bodyHtml).slice(0, 160) : '';
    return {
      title: `${title} · HW101`,
      description: openerText || (category ? category.blurb : 'A thread on the HW101 forum.'),
      path: `${url}${page > 1 ? `?page=${page}` : ''}`,
      main: `<article class="wrap forum-thread" data-thread="${t.id}"${t.lockedAt ? ' data-locked' : ''}>
<nav class="crumbs" aria-label="Breadcrumb"><a href="/forum">Forum</a>${category ? ` › <a href="/forum/${category.slug}">${escapeHtml(category.name)}</a>` : ''}</nav>
<h1 class="display">${escapeHtml(title)}</h1>
${t.lockedAt ? '<p class="notice">This thread is locked: no new replies.</p>' : ''}
<ol class="posts">${posts.map((p) => this.post(p, badges.get(p.authorId ?? '') ?? [])).join('')}</ol>
${this.pager(url, page, pages)}
${hidden ? '' : '<div class="reply-slot" data-reply-slot></div>\n'}</article>`,
    };
  }

  private post(p: PostRow, badges: ShownBadge[]): string {
    let body: string;
    if (p.deletedAt) body = '<p class="post-gone">This post was deleted.</p>';
    else if (p.hiddenAt) body = '<p class="post-gone">Hidden by a moderator.</p>';
    else if (!p.authorId) body = '<p class="post-gone">Removed when its author left HW101.</p>';
    else body = p.bodyHtml;
    const author = p.handle
      ? `<a class="author" href="/u/${escapeHtml(p.handle)}">${escapeHtml(p.displayName ?? p.handle)}</a> <span class="handle">@${escapeHtml(p.handle)}</span>${postBadges(badges)}`
      : '<span class="author">deleted member</span>';
    const edited = p.editedAt && !p.deletedAt && !p.hiddenAt ? ` · <span class="edited">edited ${time(p.editedAt)}</span>` : '';
    return `<li class="post" id="post-${p.id}" data-post="${p.id}"><header class="post-meta">${author} · <a href="#post-${p.id}">${time(p.createdAt)}</a>${edited}</header><div class="post-body">${body}</div></li>`;
  }

  async search(raw: string): Promise<Page> {
    const q = raw.trim().slice(0, 200);
    let results = '';
    if (q) {
      const start = `\u0001${this.mark}`;
      const stop = `\u0002${this.mark}`;
      // The 20 best threads first, then a snippet for each of those only: snippets read the whole post.
      const rows = await this.db.execute<{ id: number; slug: string; title: string; post_id: number; snippet: string }>(sql`
        select best.id, best.slug, best.title, best.post_id,
          ts_headline('english', best.body, websearch_to_tsquery('english', ${q}), ${`StartSel=${start}, StopSel=${stop}, MaxFragments=1, MaxWords=30, MinWords=12`}) as snippet
        from (select * from (
          select distinct on (t.id) t.id, t.slug, t.title, p.id as post_id, p.body,
            ts_rank(p.search, query) + case when p.is_opener then ts_rank(t.search, query) else 0 end as rank
          from forum_posts p
          join forum_threads t on t.id = p.thread_id
          join forum_posts o on o.thread_id = t.id and o.is_opener
          cross join websearch_to_tsquery('english', ${q}) query
          where (p.search @@ query or (p.is_opener and t.search @@ query))
            and p.hidden_at is null and p.deleted_at is null and p.body <> '' and o.hidden_at is null
          order by t.id, rank desc
        ) matches order by rank desc, id desc limit 20) best order by best.rank desc, best.id desc`);
      const items = rows.rows.map((r) => {
        const snippet = escapeHtml(r.snippet).split(start).join('<mark>').split(stop).join('</mark>');
        return `<li class="result"><a class="thread-title" href="${threadUrl({ id: Number(r.id), slug: r.slug })}#post-${r.post_id}">${escapeHtml(r.title)}</a><p class="snippet">${snippet}</p></li>`;
      });
      results = items.length ? `<ol class="results">${items.join('')}</ol>` : '<p class="empty">No posts match. Try other words.</p>';
    }
    return {
      title: q ? `${q} · Search · HW101` : 'Search the forum · HW101',
      description: 'Search the HW101 forum.',
      path: '/forum/search',
      noindex: true,
      main: `<section class="wrap forum">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/forum">Forum</a></nav>
<header class="forum-head"><h1 class="display">Search</h1>${this.searchForm(q)}</header>
${results}
</section>`,
    };
  }

  /** The threads list on a Member's profile. */
  profileThreads(items: ThreadItem[]): string {
    return items.length ? `<section class="profile-threads"><h2>Threads</h2>${this.threadList(items, true)}</section>` : '';
  }
}
