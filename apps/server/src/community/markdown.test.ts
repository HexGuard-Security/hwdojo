import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown.ts';

// Forum posts are Markdown, rendered on the server through a fixed allow-list (plan 3a, task 2).
describe('forum Markdown', () => {
  it('renders the basics, with headings kept below the page title', async () => {
    const { html } = await renderMarkdown('# Big\n\n**bold** and *em* and ~~gone~~\n\n- one\n- two\n\n> quoted\n\n---');
    expect(html).toContain('<h3>Big</h3>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>em</em>');
    expect(html).toContain('<del>gone</del>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<hr>');
    expect(html).not.toContain('<h1');
  });

  it('keeps code as text', async () => {
    const { html } = await renderMarkdown('```c\nint main() { return 1 < 2 && "<b>"; }\n```\n\nand `<i>x</i>` inline');
    expect(html).toContain('<pre><code');
    expect(html).toContain('return 1 &#x3C; 2 &#x26;&#x26; "&#x3C;b>"');
    expect(html).toContain('<code>&#x3C;i>x&#x3C;/i></code>');
  });

  it('marks links as user-written, and counts them', async () => {
    const { html, links } = await renderMarkdown('See [the docs](https://example.org/a) and https://example.com/b and <mailto:a@b.co>');
    expect(html).toContain('<a href="https://example.org/a" rel="nofollow ugc noopener">the docs</a>');
    expect(html).toContain('href="https://example.com/b"');
    expect(links).toBe(3);
  });

  it('counts only links that lead off the page they are on, however they are written', async () => {
    expect((await renderMarkdown('[x](javascript:alert(1)) [y](/forum/help) [z](#post-1) [w](tel:123)')).links).toBe(0);
    expect((await renderMarkdown('[a](//evil.example) [b](https://evil.example) [c](mailto:a@b.co)')).links).toBe(3);
  });

  it('leaves footnotes as typed', async () => {
    const { html, links } = await renderMarkdown('A claim[^1] here.\n\n[^1]: The source\n\n~~still GFM~~');
    expect(html).toContain('A claim[^1] here.');
    expect(html).toContain('[^1]: The source');
    expect(html).toContain('<del>still GFM</del>');
    expect(html).not.toContain('<a');
    expect(links).toBe(0);
  });

  it('leaves footnotes as typed when their source is an address, which stays a link', async () => {
    const { html, links } = await renderMarkdown('A claim[^1].\n\n[^1]: https://example.org/ds.pdf "Datasheet"\n\n[real][r]\n\n[r]: https://example.com');
    expect(html).toContain('<p>A claim[^1].</p>');
    expect(html).toContain('<p>[^1]: <a href="https://example.org/ds.pdf" rel="nofollow ugc noopener">https://example.org/ds.pdf</a> "Datasheet"</p>');
    expect(html).toContain('<a href="https://example.com" rel="nofollow ugc noopener">real</a>');
    expect(links).toBe(2);
    const bad = await renderMarkdown('x[^1]\n\n[^1]: javascript:alert(1)');
    expect(bad.html).not.toMatch(/href="javascript/i);
    expect(bad.links).toBe(0);
  });

  it('renders tables', async () => {
    const { html } = await renderMarkdown('| pin | use |\n| --- | --- |\n| TX | out |');
    expect(html).toContain('<table>');
    expect(html).toContain('<td>TX</td>');
  });

  it('makes hostile input inert', async () => {
    for (const source of [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '[a](javascript:alert(1))',
      '[a](JaVaScRiPt:alert(1))',
      '[a](&#106;avascript:alert(1))',
      '<a href="javascript:x">x</a>',
      '![i](https://x.example/y.png)',
      '[a](data:text/html,<script>x</script>)',
      '<iframe src="https://evil.example"></iframe>',
      '<div onclick="x()">hi</div>',
      '[a](vbscript:x)',
    ]) {
      const { html } = await renderMarkdown(source);
      // No live tags or handlers, and no dangerous target: the words may stay, as escaped text.
      expect(html, source).not.toMatch(/<(script|img|iframe|div)\b/i);
      expect(html, source).not.toMatch(/<[^>]+\son\w+=/i);
      expect(html, source).not.toMatch(/(href|src)="\s*(javascript|vbscript|data):/i);
    }
  });

  it('gives the plain text for search and page descriptions', async () => {
    const { text } = await renderMarkdown('# Title\n\nSome **bold** [link](https://x.example)');
    expect(text).toBe('Title Some bold link');
  });
});
