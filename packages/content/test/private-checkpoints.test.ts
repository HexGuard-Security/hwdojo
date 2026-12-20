import { existsSync, globSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Problems } from '../src/problems.ts';
import { filesSource } from '../src/source.ts';
import { build, lessonMd, oneModule, pathMd, tree, validTree } from './tree.ts';

const index = 'private-checkpoints.txt';
const local = 'paths/p/lessons/a/checkpoint.yaml';
const privateFile = join('labs', '_checkpoints', 'p', 'a', 'checkpoint.yaml');

describe('private lesson checkpoints', () => {
  it('reads the index once and keeps fixtures separate from private lessons', () => {
    const root = tree(validTree({
      [index]: 'p/a\r\n',
      [privateFile]: 'private document',
      'fixtures/paths/f/path.md': pathMd({ modules: oneModule('x') }),
      'fixtures/paths/f/lessons/x/index.md': lessonMd(),
      'fixtures/paths/f/lessons/x/checkpoint.yaml': 'fixture document',
    }));
    const source = filesSource(root, 'test');
    unlinkSync(join(root, index));
    const problems = new Problems();
    const paths = source.paths(problems);
    expect(paths.find((p) => p.slug === 'p')?.lessons.map((l) => l.checkpoint?.text ?? null)).toEqual(['private document', null]);
    expect(paths.find((p) => p.slug === 'f')?.lessons[0]?.checkpoint?.text).toBe('fixture document');
    expect(source.labs(problems)).toEqual([]);
    expect(problems.errors).toEqual([]);
  });

  it('keeps local checkpoints for independent trees without an index', () => {
    const root = tree(validTree({ [local]: 'synthetic document' }));
    const problems = new Problems();
    expect(filesSource(root, 'production').paths(problems)[0]?.lessons[0]?.checkpoint?.text).toBe('synthetic document');
    expect(problems.errors).toEqual([]);
  });

  it('reports missing private data only for included lessons', () => {
    const root = tree(validTree({
      [index]: 'p/a\np/b\n',
      'paths/p/lessons/b/index.md': lessonMd('Draft', { status: 'draft' }),
    }));
    const problems = new Problems();
    filesSource(root, 'production', { withholdDrafts: true }).paths(problems);
    expect(problems.errors).toEqual([
      expect.objectContaining({ file: privateFile, message: expect.stringMatching(/missing.*private checkpoint/) }),
    ]);
  });

  it('fails a production build instead of dropping a missing assessment', async () => {
    const root = tree(validTree({ [index]: 'p/a\n' }));
    await expect(build(root, 'production')).rejects.toThrow(/missing or invalid private checkpoint/);
  });

  it('rejects local copies of both indexed and unindexed real checkpoints', () => {
    const root = tree(validTree({
      [index]: 'p/a\n',
      [local]: 'duplicate',
      [privateFile]: 'private document',
      'paths/p/lessons/b/checkpoint.yaml': 'unexpected',
    }));
    const problems = new Problems();
    const lessons = filesSource(root, 'test').paths(problems)[0]!.lessons;
    expect(lessons.map((l) => l.checkpoint?.text ?? null)).toEqual(['private document', null]);
    expect(problems.errors).toHaveLength(2);
    for (const error of problems.errors) expect(error.message).toMatch(/private Labs/);
  });

  it('rejects malformed and duplicate keys without using them as paths', () => {
    const root = tree(validTree({ [index]: '../other\np/../../other\n/absolute/key\np/a\np/a\n', [privateFile]: 'private document' }));
    const problems = new Problems();
    filesSource(root, 'production').paths(problems);
    expect(problems.errors.map((e) => e.file)).toEqual([index, index, index, index]);
    expect(problems.errors.at(-1)?.message).toMatch(/duplicate/);
  });

  it('does not follow a private checkpoint directory outside its tree', () => {
    const root = tree(validTree({ [index]: 'p/a\n', 'labs/_checkpoints/p/.keep': '', 'other/checkpoint.yaml': 'outside' }));
    symlinkSync(join(root, 'other'), join(root, 'labs/_checkpoints/p/a'), 'junction');
    const problems = new Problems();
    const paths = filesSource(root, 'production').paths(problems);
    expect(paths[0]?.lessons[0]?.checkpoint).toBeNull();
    expect(problems.errors[0]?.message).toMatch(/invalid private checkpoint/);
  });

  it('keeps real checkpoint files out of public lessons and indexes the pinned private files', () => {
    const root = resolve(import.meta.dirname, '../../../content');
    expect(globSync('paths/**/checkpoint.{yaml,yml}', { cwd: root })).toEqual([]);
    const keys = readFileSync(join(root, index), 'utf8').trim().split(/\r?\n/);
    expect(keys).toEqual([...new Set(keys)].sort());
    for (const key of keys) {
      expect(key).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/);
      const [path, lesson] = key.split('/');
      expect(existsSync(join(root, 'paths', path!, 'lessons', lesson!, 'index.md')), key).toBe(true);
    }
    // Public contributors can run this guard without access to Labs.
    const privateRoot = join(root, 'labs', '_checkpoints');
    if (existsSync(privateRoot)) {
      const files = globSync('*/*/checkpoint.yaml', { cwd: privateRoot });
      expect(files.map((file) => file.split(sep).slice(0, 2).join('/')).sort()).toEqual(keys);
    }
  });
});
