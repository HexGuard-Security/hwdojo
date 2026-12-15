/**
 * One-off import of the old GitHub Pages site (seedon198/seedon198.github.io at 315f6e2) into
 * apps/hw101: crew photos, the 2025 badges and stickers, the village picture, the Lockpicking
 * flipbook and the 2024 member write-ups (as news posts, images made local). Kept for the record.
 *
 *   node apps/hw101/scripts/import-old-site.ts <path to a clone of the old repo>
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const old = process.argv[2];
if (!old || !existsSync(join(old, 'index.html'))) throw new Error('usage: import-old-site.ts <old repo clone>');
const app = fileURLToPath(new URL('..', import.meta.url));
const media = join(old, '2025/static/media');
const out = (...p: string[]) => {
  const file = join(app, 'public', ...p);
  mkdirSync(join(file, '..'), { recursive: true });
  return file;
};
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** WebP, metadata stripped, longest edge at most `edge`, quality lowered until under 400 KB. */
async function webp(src: string, dest: string, edge: number): Promise<void> {
  for (const size of [edge, Math.round(edge * 0.66), Math.round(edge * 0.5), Math.round(edge * 0.33)]) {
    for (const quality of [80, 65, 50]) {
      const buf = await sharp(src, { animated: true }).rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).webp({ quality }).toBuffer();
      if (buf.length < 400 * 1024) {
        writeFileSync(dest, buf);
        return;
      }
    }
  }
  // An animation that won't fit even small: its first frame, still.
  const still = await sharp(src).rotate().resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
  if (still.length >= 400 * 1024) throw new Error(`${src}: can't get it under 400 KB`);
  console.warn(`${src}: kept as a still image`);
  writeFileSync(dest, still);
}

// Crew (the 2026 page's eleven, in its order).
const CREW: [string, string][] = [
  ["Adlin Seedon D'Souza", 'seedon.png'], ['Sanju Patil', 'sanju.jpeg'], ['Mohd. Arif', 'arif.png'], ['Fazalu', 'fazalu.png'],
  ['Abhinav', 'Abhinav.png'], ['Minhaj', 'pfp.png'], ['Muhsin', 'muhsin.png'], ['Rageet', 'rageeth.png'],
  ['Kiran Gupta', 'kiran.png'], ['Kartheek', 'kartheek.png'], ['Chanchal Kalnarayan', 'chanchal.png'],
];
for (const [name, file] of CREW) await webp(join(media, 'mugshots', file), out('images/crew', `${slug(name)}.webp`), 480);

// Seasides 2025: badges and stickers, the village picture, the flipbook.
const STICKERS = ['soldering_village', 'flipper_zero_village', 'ham_village', 'drone_village', 'ics_village', 'lock_p_village', 'digi_forensic_village', 'cap_shield_village', 'HHV_Captain', 'HHV_Deadpool', 'HHV_Hulk', 'HHV_Ironman', '0day', 'blackpanther', 'captianamerica', 'doctor', 'groot', 'spiderman', 'lockpicking_flipbook'];
for (const s of STICKERS) {
  const src = join(media, 'stickers', `${s}.png`);
  if (existsSync(src)) await webp(src, out('images/badges', `${slug(s)}.webp`), 600);
  else console.warn(`missing sticker ${s}`);
}
await webp(join(media, 'village.png'), out('images/villages', 'seasides-2025.webp'), 1600);
copyFileSync(join(media, 'pdf/Lockpicking_Flipbook.pdf'), out('files', 'lockpicking-flipbook.pdf'));

// The 2024 write-ups, listed in blog.js: title, file, cover, date, author.
const blog = readFileSync(join(old, '2025/static/js/blog.js'), 'utf8');
const posts = [...blog.matchAll(/title: '([^']+)',\s*filename: '([^']+)',\s*image: '([^']+)',[\s\S]*?date: '([^']+)',\s*author: '([^']+)'/g)];
const newsDir = join(app, 'src/content/news');
mkdirSync(newsDir, { recursive: true });
for (const [, title, filename, cover, date, author] of posts) {
  const id = slug(filename!.replace(/\.md$/, ''));
  let body = readFileSync(join(old, '2025/static/md', filename!), 'utf8').replace(/\ufeff/g, '');
  // Drop the post's own top heading (the page shows the title), and raw <img> tags: those point at
  // contributors' own repositories, and the site loads nothing from another origin.
  body = body.replace(/^\s*#\s+.*\n/, '').replace(/<img\b[^>]*>/g, '');
  let n = 0;
  body = await replaceAsync(body, /!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, async (_m, alt: string, url: string) => {
    const local = url.replace(/^https:\/\/raw\.githubusercontent\.com\/seedon198\/seedon198\.github\.io\/(refs\/heads\/)?master\//, '');
    const src = join(old, '2025', decodeURIComponent(local));
    if (!local.startsWith('static/') || !existsSync(src)) {
      console.warn(`${filename}: dropped image ${url}`);
      return '';
    }
    n += 1;
    const name = `${id}-${n}.webp`;
    await webp(src, out('images/news', name), 1200);
    return `![${(alt && alt !== 'alt text' ? alt : `${title} figure ${n}`).replace(/"/g, '')}](/images/news/${name})`;
  });
  const coverName = `${id}-cover.webp`;
  await webp(join(old, '2025', cover!), out('images/news', coverName), 1200);
  const summary =
    body
      .split(/\n\s*\n/)
      .map((p) => p.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim())
      .find((p) => p.length > 60 && !p.startsWith('<')) ?? title!;
  const front = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `date: ${date}`,
    `author: ${JSON.stringify(author)}`,
    `summary: ${JSON.stringify(summary.length > 220 ? `${summary.slice(0, 217).replace(/\s+\S*$/, '')}…` : summary)}`,
    `cover: { src: ${JSON.stringify(`/images/news/${coverName}`)}, alt: ${JSON.stringify(`Cover image for ${title}`)} }`,
    'writeUp: true',
    '---',
    '',
  ].join('\n');
  writeFileSync(join(newsDir, `${id}.md`), front + body.trim() + '\n');
  console.log(`news/${id}.md (${n} images)`);
}

async function replaceAsync(text: string, re: RegExp, fn: (...m: string[]) => Promise<string>): Promise<string> {
  const parts: Promise<string>[] = [];
  text.replace(re, (...m) => {
    parts.push(fn(...(m.slice(0, -2) as string[])));
    return '';
  });
  const done = await Promise.all(parts);
  return text.replace(re, () => done.shift()!);
}
void basename;
void extname;
