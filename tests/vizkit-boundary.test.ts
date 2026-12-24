/** vizkit is its own package: it reaches for nothing outside its source, and the app reaches it only by name. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const repo = fileURLToPath(new URL('..', import.meta.url));
const vizkit = join(repo, 'vizkit');
const src = join(vizkit, 'src');
const skip = new Set(['node_modules', 'dist', '.git', '.claude']);

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return skip.has(e.name) ? [] : sources(join(dir, e.name));
  return /\.[cm]?[jt]sx?$/.test(e.name) ? [join(dir, e.name)] : [];
});

/** Every module a file names: import, export from, import() and require(). */
const imports = (file: string) => ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map((i) => i.fileName);

const inside = (dir: string, path: string) => path === dir || path.startsWith(dir + sep);

const violations = (files: string[], bad: (file: string, spec: string) => boolean) =>
  files.flatMap((file) => imports(file).filter((spec) => bad(file, spec)).map((spec) => `${relative(repo, file)}: ${spec}`));

it('vizkit source imports only its own files', () => {
  const files = sources(src).filter((f) => !/\.test\.[cm]?[jt]sx?$/.test(f));
  expect(files.length).toBeGreaterThan(5);
  expect(violations(files, (file, spec) => !spec.startsWith('./') || !inside(src, resolve(dirname(file), spec)))).toEqual([]);
});

it('nothing outside vizkit imports it by path', () => {
  const files = sources(repo).filter((f) => !inside(vizkit, f));
  expect(files.length).toBeGreaterThan(20);
  expect(violations(files, (file, spec) =>
    spec.startsWith('vizkit/') || (spec.startsWith('.') && inside(vizkit, resolve(dirname(file), spec))))).toEqual([]);
});
