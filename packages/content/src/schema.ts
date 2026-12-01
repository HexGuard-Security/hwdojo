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

const questionId = slug;

const option = z.object({ id: questionId, text: z.string().min(1) }).strict();

export const checkpointSchema = z
  .object({
    questions: z
      .array(
        z.discriminatedUnion('kind', [
          z
            .object({
              id: questionId,
              kind: z.literal('single'),
              prompt: z.string().min(1),
              options: z.array(option).min(2),
              answer: questionId,
              explanation: z.string().min(1),
            })
            .strict(),
          z
            .object({
              id: questionId,
              kind: z.literal('multiple'),
              prompt: z.string().min(1),
              options: z.array(option).min(2),
              answer: z.array(questionId).min(1),
              explanation: z.string().min(1),
            })
            .strict(),
          z
            .object({
              id: questionId,
              kind: z.literal('short'),
              prompt: z.string().min(1),
              accepted: z.array(z.union([z.string().min(1), z.number()]).transform(String)).min(1),
              explanation: z.string().min(1),
            })
            .strict(),
        ]),
      )
      .min(1),
  })
  .strict();

export type CheckpointFile = z.infer<typeof checkpointSchema>;
