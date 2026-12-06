import { PATH_ICONS } from '@hwdojo/content/model';
import { z } from 'zod';

/**
 * What the editor and the authoring API (#154) may send when creating and saving content: the
 * same validation for people and agents.
 */
export const createBody = z.object({ kind: z.enum(['path', 'lesson', 'article', 'term']), title: z.string(), pathSlug: z.string().optional(), slug: z.string().optional() });

const editableQuestion = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60),
  kind: z.enum(['single', 'multiple', 'short']),
  prompt: z.string().max(2000),
  options: z.array(z.object({ id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60), text: z.string().max(1000) })).max(12).optional(),
  answer: z.union([z.string().max(60), z.array(z.string().max(60)).max(12)]).optional(),
  accepted: z.array(z.string().max(200)).max(20).optional(),
  explanation: z.string().max(4000),
});
export const saveBody = z.object({
  checkpoint: z.object({ questions: z.array(editableQuestion).max(40) }).nullable().optional(),
  body: z.string().max(400_000).optional(),
  fields: z
    .object({
      title: z.string().trim().min(1).max(120),
      summary: z.string().max(400),
      minutes: z.number().int().min(1).max(600),
      // Search & sharing (#157): empty or null goes back to the default.
      searchTitle: z.string().trim().max(200).nullable(),
      searchDescription: z.string().trim().max(500).nullable(),
      hideFromSearch: z.boolean(),
      // Articles (#155): a cover image next to it, its alt text, and up to 8 related pages.
      cover: z.string().regex(/^\.\/[^/]+$/).max(200).nullable(),
      coverAlt: z.string().trim().max(300).nullable(),
      related: z.array(z.string().regex(/^(lesson:[a-z0-9-]+\/[a-z0-9-]+|path:[a-z0-9-]+|lab:[a-z0-9-]+|article:[a-z0-9-]+|term:[a-z0-9-]+)$/)).max(8),
      // Labs (#152): what you'll learn, and each Step's text (the Steps themselves are the package's).
      learn: z.array(z.string().trim().min(1).max(300)).max(12),
      steps: z.array(z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60), title: z.string().trim().min(1).max(200), hints: z.array(z.string().trim().max(2000)).max(10), body: z.string().max(100_000) })).max(40),
      // Glossary terms (#156): other names and a one- or two-sentence definition.
      aka: z.array(z.string().trim().min(1).max(80)).max(8),
      definition: z.string().trim().max(320),
      // A Path's card icon (one of the drawn set).
      icon: z.enum(PATH_ICONS),
      // A Path's Modules: each a slug, a title and its Lessons and Labs in order. Whether every Item
      // exists (and may be listed) is the Publish check's job, as for the content files.
      modules: z
        .array(
          z
            .object({
              slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60),
              title: z.string().trim().min(1).max(120),
              items: z
                .array(z.union([z.object({ lesson: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80), optional: z.boolean().optional() }).strict(), z.object({ lab: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80), optional: z.boolean().optional() }).strict()]))
                .min(1)
                .max(60),
            })
            .strict(),
        )
        .min(1)
        .max(40)
        // Stored as the files write it: "optional" only when it's true.
        .transform((mods) => mods.map((m) => ({ ...m, items: m.items.map((i) => (i.optional ? i : Object.fromEntries(Object.entries(i).filter(([k]) => k !== 'optional')))) }))),
    })
    .partial()
    .optional(),
});

/** A request body up to `max` bytes, or null once it goes over (whatever Content-Length says). */
export async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

