import { z } from 'zod';

export const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be lowercase words joined by hyphens');

const status = z.enum(['draft', 'published', 'retired']);

export const catalogueSchema = z
  .object({
    CHH: z.array(slug).default([]),
    CHHP: z.array(slug).default([]),
    CHHE: z.array(slug).default([]),
  })
  .strict();

const itemSchema = z.union([
  z.object({ lesson: slug, optional: z.boolean().default(false) }).strict(),
  z.object({ lab: slug, optional: z.boolean().default(false) }).strict(),
]);

export const pathFrontmatter = z
  .object({
    title: z.string().min(1),
    level: z.enum(['CHH', 'CHHP', 'CHHE']),
    summary: z.string().min(1),
    status,
    modules: z
      .array(z.object({ slug, title: z.string().min(1), items: z.array(itemSchema).min(1) }).strict())
      .min(1),
  })
  .strict();

export const lessonFrontmatter = z
  .object({
    title: z.string().min(1),
    summary: z.string().min(1),
    minutes: z.number().int().positive(),
    status,
  })
  .strict();

export type PathFrontmatter = z.infer<typeof pathFrontmatter>;
export type LessonFrontmatter = z.infer<typeof lessonFrontmatter>;
