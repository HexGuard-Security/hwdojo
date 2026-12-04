import { encodingFor } from '@hwdojo/shared/flags';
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

/** Search & sharing (spec #139, ticket #157): overrides; left out, the page uses its defaults. */
const searchFields = {
  searchTitle: z.string().trim().min(1).max(200).optional(),
  searchDescription: z.string().trim().min(1).max(500).optional(),
  hideFromSearch: z.boolean().optional(),
};

export const pathFrontmatter = z
  .object({
    ...searchFields,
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
    ...searchFields,
    title: z.string().min(1),
    summary: z.string().min(1),
    minutes: z.number().int().positive(),
    status,
  })
  .strict();

/** A reference to another page, as links store them (`lesson:p/l`, `path:p`, `lab:l`, `article:a`). */
const reference = z.string().regex(/^(lesson:[a-z0-9-]+\/[a-z0-9-]+|path:[a-z0-9-]+|lab:[a-z0-9-]+|article:[a-z0-9-]+|term:[a-z0-9-]+)$/, 'must be lesson:<path>/<lesson>, path:<path>, lab:<lab>, article:<article> or term:<term>');

/**
 * Articles (spec #139, ticket #155). `author` and `published` are filled in by the source (from the
 * author's public name and the first Publish); in the content files they're written by hand.
 */
export const articleFrontmatter = z
  .object({
    ...searchFields,
    title: z.string().min(1),
    summary: z.string().min(1),
    status,
    cover: z.string().regex(/^\.\/[^/]+$/, 'must be a file next to the Article, like ./cover.png').optional(),
    coverAlt: z.string().trim().min(1).max(300).optional(),
    related: z.array(reference).max(8).default([]),
    author: z.string().trim().min(1).max(80).optional(),
    published: z.iso.date().or(z.iso.datetime()).optional(),
  })
  .strict()
  .refine((a) => !a.cover || a.coverAlt, { message: 'a cover needs coverAlt (what the image shows)', path: ['coverAlt'] });
export type ArticleFrontmatter = z.infer<typeof articleFrontmatter>;

/** Glossary terms (#156): the term, its other names, a one- or two-sentence definition, an optional body. */
export const termFrontmatter = z
  .object({
    ...searchFields,
    title: z.string().min(1).max(80),
    aka: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
    definition: z.string().trim().min(1).max(320),
    status,
    related: z.array(reference).max(8).default([]),
  })
  .strict();
export type TermFrontmatter = z.infer<typeof termFrontmatter>;

/** The Site notice (#165): a short plain-text message, shown at the top of every page between its times. */
export const siteNoticeSchema = z
  .object({
    text: z.string().trim().max(280),
    startsAt: z.iso.datetime().nullable().optional(),
    endsAt: z.iso.datetime().nullable().optional(),
  })
  .strict()
  .refine((n) => !n.startsAt || !n.endsAt || n.startsAt < n.endsAt, { message: 'the notice must start before it ends', path: ['endsAt'] });

/** The site's own pages' search fields (content/site-pages.yaml, or Postgres). */
export const sitePagesSchema = z
  .partialRecord(
    z.enum(['home', 'paths', 'labs', 'articles', 'glossary', 'pricing']),
    z.object({ title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().min(1).max(500).optional() }).strict(),
  )
  .default({});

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

export const labFrontmatter = z
  .object({
    title: z.string().min(1),
    summary: z.string().min(1),
    minutes: z.number().int().positive(),
    status,
    access: z.enum(['free', 'paid']),
    board: slug,
    tools: z.array(slug).default([]),
    /** The committed firmware image, relative to the Lab folder. */
    firmware: z.string().min(1),
    flag: z
      .object({
        /** The word in hwdojo{<word>_<16 hex>}; lowercase letters and digits. */
        word: z.string().regex(/^[a-z0-9]+$/, 'must be lowercase letters and digits'),
        length: z.number().int().min(27).max(64),
        /** A named encoding from the server's registry, never plain. */
        encoding: z.string().refine((name) => encodingFor(name) !== null, 'must be a known encoding such as xor8:0x5A or xorseq:0xA7 (plain is not allowed)'),
        version: z.number().int().positive(),
      })
      .strict(),
    learn: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const stepFrontmatter = z
  .object({
    title: z.string().min(1),
    hints: z.array(z.string().min(1)).default([]),
  })
  .strict();

export type LabFrontmatter = z.infer<typeof labFrontmatter>;

export const pricingSchema = z
  .object({
    placeholder: z.boolean().default(false),
    /** Checkout open or closed (#164): closed hides buying. Left out, it's open unless the prices are placeholders. */
    checkoutOpen: z.boolean().optional(),
    plans: z.array(z.object({ id: slug, months: z.number().int().positive() }).strict()).min(1),
    prices: z.object({ INR: z.record(z.string(), z.number().int().positive()), USD: z.record(z.string(), z.number().int().positive()) }).strict(),
  })
  .strict();
