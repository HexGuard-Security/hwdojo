import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { AccountService } from '../src/account/service.ts';
import { Forum } from '../src/community/forum.ts';
import { ForumImages, MAX_IMAGE_BYTES } from '../src/community/images.ts';
import { forumImages, forumPosts, users } from '../src/schema.ts';
import { Browser } from './auth-harness.ts';
import { DAY, del, forumSetup, GAP, patch, post, regular, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// Images in forum posts (plan 3b, task 5).
const database = useTestDatabase();
const db = () => database.current.db;
const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#ff5a1f' } });
const png = () => solid(40, 30).png().toBuffer();

async function setup() {
  const ctx = await forumSetup(database.current);
  const a = await regular(ctx);
  const b = await regular(ctx);
  const upload = async (who: typeof a, bytes?: Uint8Array) => {
    const res = await who.browser.fetch('/api/community/forum/images', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from(bytes ?? (await png())) });
    return { status: res.status, body: (await res.json()) as { id: string; url: string; width: number; height: number; code?: string } };
  };
  const get = (url: string) => ctx.app.request(url, { headers: { host: 'hw101.localhost' } });
  /** A thread by A with one image in it. */
  const withImage = async () => {
    const { body: image } = await upload(a);
    ctx.later(GAP);
    const t = (await (await post(a.browser, '/threads', thread('A board photo to look at', `Look:\n\n![The UART pads](${image.url})`))).json()) as { threadId: number; postId: number; url: string };
    return { image, t };
  };
  const row = async (id: string) => (await db().select().from(forumImages).where(eq(forumImages.id, id)))[0];
  return { ...ctx, a, b, upload, get, withImage, row };
}

describe('uploading', () => {
  it('re-encodes to WebP at most 1600 px wide, the right way up, with no metadata left', async () => {
    const c = await setup();
    const photo = await solid(2000, 1000)
      .jpeg()
      .withExif({ IFD0: { Make: 'SpyCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '15/1 29/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const { status, body } = await c.upload(c.a, photo);
    expect(status).toBe(201);
    expect(body.id).toMatch(/^[0-9a-f]{32}$/);
    expect(body.url).toBe(`/forum/images/${body.id}.webp`);
    const stored = (await c.row(body.id))!;
    const meta = await sharp(stored.bytes).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 1000, height: 2000 });
    expect([body.width, body.height]).toEqual([1000, 2000]);
    for (const k of ['exif', 'xmp', 'iptc', 'icc', 'orientation'] as const) expect(meta[k], k).toBeUndefined();
    const wide = await c.upload(c.a, await solid(3200, 800).webp().toBuffer());
    expect([wide.body.width, wide.body.height]).toEqual([1600, 400]);
  });

  it('keeps only the first frame of an animation', async () => {
    const c = await setup();
    const frames = await sharp([await solid(20, 20).png().toBuffer(), await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } }).png().toBuffer()], { join: { animated: true } }).webp().toBuffer();
    expect((await sharp(frames).metadata()).pages).toBe(2);
    const { body } = await c.upload(c.a, frames);
    expect((await sharp((await c.row(body.id))!.bytes).metadata()).pages ?? 1).toBe(1);
  });

  it('refuses anything that isn\'t a whole PNG, JPEG or WebP, and keeps answering', async () => {
    const c = await setup();
    const jpeg = await sharp(Buffer.from(Array.from({ length: 300 * 300 * 3 }, (_, i) => (i * 7919) % 256)), { raw: { width: 300, height: 300, channels: 3 } }).jpeg().toBuffer();
    // A perfectly good PNG of a few kilobytes that would take up over 40 million pixels.
    const bomb = await solid(6400, 6400).png().toBuffer();
    expect(bomb.length).toBeLessThan(MAX_IMAGE_BYTES);
    for (const [name, bytes] of [
      ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="9" height="9"/></svg>')],
      ['html', Buffer.from('<!doctype html><script>alert(1)</script>')],
      ['gif', await solid(10, 10).gif().toBuffer()],
      ['truncated jpeg', jpeg.subarray(0, Math.floor(jpeg.length / 2))],
      ['huge png', bomb],
      ['png signature only', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      ['empty', Buffer.alloc(0)],
    ] as const) {
      const { status, body } = await c.upload(c.a, bytes);
      expect(status, name).toBe(400);
      expect(body, name).toEqual({ code: 'BAD_IMAGE' });
    }
    expect((await c.upload(c.a)).status).toBe(201);
  });

  it('cuts off at 5 MB, whatever the request says its length is', async () => {
    const c = await setup();
    expect(await c.upload(c.a, Buffer.alloc(MAX_IMAGE_BYTES + 1))).toEqual({ status: 413, body: { code: 'TOO_LARGE' } });
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const res = await c.a.browser.fetch('/api/community/forum/images', { method: 'POST', body: endless, duplex: 'half' } as RequestInit);
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it('is for Members past the new-member limits, signed in, not suspended, from this site', async () => {
    const c = await setup();
    const fresh = await c.person();
    expect(await c.upload({ ...fresh, threadId: 0 })).toEqual({ status: 403, body: { code: 'NEW_MEMBER' } });
    const bytes = Buffer.from(await png());
    expect((await c.app.request('/api/community/forum/images', { method: 'POST', headers: { origin: 'http://hw101.localhost:4199' }, body: bytes })).status).toBe(401);
    expect((await c.a.browser.fetch('/api/community/forum/images', { method: 'POST', headers: { origin: 'https://evil.example' }, body: bytes })).status).toBe(403);
  });

  it('stops at 20 a day, even all at once', async () => {
    const c = await setup();
    const images = new ForumImages(db(), c.clock);
    const bytes = await png();
    const results = await Promise.all(Array.from({ length: 24 }, () => images.upload(c.a.id, bytes)));
    expect(results.filter((r) => 'id' in r)).toHaveLength(20);
    expect(await c.upload(c.a)).toEqual({ status: 429, body: { code: 'TOO_MANY_UPLOADS' } });
    c.later(DAY);
    expect((await c.upload(c.a)).status).toBe(201);
  });
});

describe('an image in a post', () => {
  it('shows with its description and size, served from this site only', async () => {
    const c = await setup();
    const { image, t } = await c.withImage();
    const html = await (await c.get(t.url)).text();
    expect(html).toContain(`<img src="${image.url}" alt="The UART pads" width="40" height="30" loading="lazy">`);
    const res = await c.get(image.url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).format).toBe('webp');
  });

  it('drops images from anywhere else', async () => {
    const c = await setup();
    const t = (await (await post(c.a.browser, '/threads', thread('Images from elsewhere', `![a](https://evil.example/x.png) ![b](//evil.example/x.webp) ![c](/forum/images/${'0'.repeat(32)}.webp) ![d](/forum/images/../../etc.webp) ![e](data:image/png;base64,xx) words stay`))).json()) as { url: string };
    const html = await (await c.get(t.url)).text();
    expect(html).not.toContain('<img');
    expect(html).toContain('words stay');
  });

  it('can only be the author\'s own, and only in one post', async () => {
    const c = await setup();
    const { body: theirs } = await c.upload(c.a);
    c.later(GAP);
    const stolen = (await (await post(c.b.browser, '/threads', thread('Using someone else\'s image', `![x](${theirs.url})`))).json()) as { url: string };
    expect(await (await c.get(stolen.url)).text()).not.toContain('<img');
    expect((await c.row(theirs.id))?.postId).toBeNull();
    const { image, t } = await c.withImage();
    c.later(GAP);
    const second = (await (await post(c.a.browser, '/threads', thread('The same image again', `![x](${image.url})`))).json()) as { url: string };
    expect(await (await c.get(second.url)).text()).not.toContain('<img');
    expect((await c.row(image.id))?.postId).toBe(t.postId);
  });

  it('at most 4 to a post', async () => {
    const c = await setup();
    const urls: string[] = [];
    for (let i = 0; i < 5; i += 1) urls.push((await c.upload(c.a)).body.url);
    c.later(GAP);
    const body = (n: number) => urls.slice(0, n).map((u) => `![x](${u})`).join('\n');
    const res = await post(c.a.browser, '/threads', thread('Five images at once', body(5)));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'TOO_MANY_IMAGES' });
    expect((await post(c.a.browser, '/threads', thread('Four images at once', body(4)))).status).toBe(201);
  });
});

describe('when an image stops being public', () => {
  it('before it is in a post, it never is', async () => {
    const c = await setup();
    const { body } = await c.upload(c.a);
    expect((await c.get(body.url)).status).toBe(404);
    expect((await c.a.browser.fetch(body.url)).status).toBe(404);
    for (const bad of ['/forum/images/x.webp', `/forum/images/${body.id}`, `/forum/images/${body.id}.png`]) expect((await c.get(bad)).status, bad).toBe(404);
  });

  it('while its post is hidden; a Moderator still sees it, and it comes back when unhidden', async () => {
    const c = await setup();
    const { image, t } = await c.withImage();
    await post(c.b.browser, `/posts/${t.postId}/report`, { reason: 'other' });
    const email = `mod-${Date.now()}@test.hwdojo.com`;
    const mod = new Browser(c.hwdojo, '203.0.113.77');
    await mod.signInWithCode(database.current, email);
    expect((await mod.fetch(`/api/admin/community/images/${image.id}`)).status).not.toBe(200);
    await db().update(users).set({ role: 'moderator' }).where(eq(users.email, email));
    const queue = (await (await mod.fetch('/api/admin/community/reports')).json()) as { items: { post: { id: number }; images: string[] }[] };
    expect(queue.items.find((i) => i.post.id === t.postId)?.images).toEqual([image.id]);
    expect((await mod.fetch(`/api/admin/community/posts/${t.postId}/hide`, { method: 'POST', json: { reason: 'Private data' } })).status).toBe(200);
    expect((await c.get(image.url)).status).toBe(404);
    const seen = await mod.fetch(`/api/admin/community/images/${image.id}`);
    expect(seen.status).toBe(200);
    expect(seen.headers.get('content-type')).toBe('image/webp');
    expect(seen.headers.get('cache-control')).toBe('no-store');
    expect((await mod.fetch(`/api/admin/community/images/${'0'.repeat(32)}`)).status).toBe(404);
    await mod.fetch(`/api/admin/community/posts/${t.postId}/unhide`, { method: 'POST', json: { reason: 'It was fine' } });
    expect((await c.get(image.url)).status).toBe(200);
  });

  it('for good when the post is deleted, or an edit takes it out', async () => {
    const c = await setup();
    const first = await c.withImage();
    expect((await del(c.a.browser, `/posts/${first.t.postId}`)).status).toBe(200);
    expect(await c.row(first.image.id)).toBeUndefined();
    const second = await c.withImage();
    const { body: added } = await c.upload(c.a);
    expect((await patch(c.a.browser, `/posts/${second.t.postId}`, { body: `![new](${added.url}) ![old](${second.image.url})` })).status).toBe(200);
    expect((await c.get(second.image.url)).status).toBe(200);
    expect((await patch(c.a.browser, `/posts/${second.t.postId}`, { body: `![new](${added.url})` })).status).toBe(200);
    expect(await c.row(second.image.id)).toBeUndefined();
    expect((await c.get(added.url)).status).toBe(200);
  });

  it('for good even when an edit is saved at the moment the post is deleted, or its author leaves', async () => {
    const c = await setup();
    for (const gone of [{ deletedAt: c.clock.now() }, { authorId: null }]) {
      const { t } = await c.withImage();
      const { body: added } = await c.upload(c.a);
      let editing: Promise<unknown> = Promise.resolve();
      // The post goes in a transaction that commits only once the edit has passed its first checks.
      await db().transaction(async (tx) => {
        await tx.update(forumPosts).set({ body: '', bodyHtml: '', ...gone }).where(eq(forumPosts.id, t.postId));
        editing = new Forum(db(), c.clock).edit(c.a.id, t.postId, { body: `back again ![x](${added.url})` });
        await new Promise((done) => setTimeout(done, 300));
      });
      expect(await editing).toEqual({ code: 'NOT_FOUND' });
      expect((await db().select().from(forumPosts).where(eq(forumPosts.id, t.postId)))[0]).toMatchObject({ body: '', bodyHtml: '' });
      expect((await c.row(added.id))?.postId).toBeNull();
    }
  });

  it('for good when its author leaves HW101, or deletes their Account', async () => {
    const c = await setup();
    const one = await c.withImage();
    const { body: loose } = await c.upload(c.a);
    expect((await c.a.browser.fetch('/api/community/leave', { method: 'POST', json: { handle: c.a.handle } })).status).toBe(200);
    expect((await c.get(one.image.url)).status).toBe(404);
    expect([await c.row(one.image.id), await c.row(loose.id)]).toEqual([undefined, undefined]);
    const { body: theirs } = await c.upload(c.b);
    await new AccountService(db(), { send: async () => ({}) }, c.clock).delete(c.b.id);
    expect(await c.row(theirs.id)).toBeUndefined();
  });

  it('after a day, if it never made it into a post', async () => {
    const c = await setup();
    const { image } = await c.withImage();
    const { body: loose } = await c.upload(c.a);
    const images = new ForumImages(db(), c.clock);
    await images.sweep();
    expect(await c.row(loose.id)).toBeDefined();
    c.later(DAY + 1000);
    expect(await images.sweep()).toBeGreaterThanOrEqual(1);
    expect(await c.row(loose.id)).toBeUndefined();
    expect(await c.row(image.id)).toBeDefined();
  });
});

describe('the Account export', () => {
  it('lists the Member\'s images and where they are', async () => {
    const c = await setup();
    const { image, t } = await c.withImage();
    const data = await new AccountService(db(), { send: async () => ({}) }, c.clock).export(c.a.id);
    expect(data?.forumImages).toEqual([{ address: image.url, postId: t.postId, width: 40, height: 30, uploadedAt: expect.any(String) }]);
    expect((await db().select().from(forumPosts).where(eq(forumPosts.id, t.postId)))[0]?.body).toContain(image.url);
  });
});
