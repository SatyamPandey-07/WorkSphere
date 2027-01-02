/**
 * @jest-environment node
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  checkRepository,
  findLeftovers,
  main,
} = require('./check-merge-leftovers.cjs');

const lines = (text, file, trackedPaths) =>
  findLeftovers(text, file, trackedPaths).map((item) => item.line);

describe('merge leftover check', () => {
  let temporaryDirectories;

  beforeEach(() => {
    temporaryDirectories = [];
  });

  afterEach(() => {
    for (const directory of temporaryDirectories) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  function makeDirectory(files) {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'worksphere-leftovers-'),
    );
    temporaryDirectories.push(directory);
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(directory, name)), {
        recursive: true,
      });
      fs.writeFileSync(path.join(directory, name), content);
    }
    return directory;
  }

  test('reports lines that are only a branch name', () => {
    const text = 'a\n feature/some-thing\ndocs/11084-notes\r\n  main\nHEAD\n';

    expect(lines(text, 'notes.md')).toEqual([2, 3, 4, 5]);
  });

  test('reports Git conflict markers', () => {
    const text = '<<<<<<< HEAD\nours\n||||||| base\n\n=======\n>>>>>>> other\n';

    expect(lines(text, 'code.ts')).toEqual([1, 3, 5, 6]);
    expect(lines(text, 'notes.md')).toEqual([1, 3, 5, 6]);
  });

  test('ignores branch names inside sentences and fenced code blocks', () => {
    const text = [
      'Merge into main',
      'See the docs/ folder',
      '````md',
      '```',
      'main',
      '````',
      '   ~~~',
      'feature/example',
      '   ~~~',
      'fix/real-leftover',
    ].join('\n');

    expect(lines(text, 'notes.md')).toEqual([10]);
  });

  test('ignores heading underlines, tracked paths and shell main calls', () => {
    expect(lines('Heading\n=======\n', 'notes.md')).toEqual([]);
    expect(
      lines('docs/guide.md\n', 'notes.md', new Set(['docs/guide.md'])),
    ).toEqual([]);
    expect(lines('main() { :; }\nmain\n', 'run.sh')).toEqual([]);
    expect(lines('#!/usr/bin/env bash\nmain\n', 'hooks/run')).toEqual([]);
  });

  test('fails with the file and line of each leftover', () => {
    const rootDir = makeDirectory({
      'docs/guide.md': '# Guide\nchore/old-branch\n',
    });
    const files = ['docs/guide.md'];
    const output = { log: jest.fn(), error: jest.fn() };

    expect(main({ rootDir, files, output })).toBe(1);
    expect(output.error).toHaveBeenCalledWith(
      '  docs/guide.md:2: chore/old-branch',
    );
    expect(output.error).toHaveBeenCalledTimes(2);
  });

  test('mentions known exceptions without failing', () => {
    const file = 'src/hooks/useMeshCanvasWhiteboard.ts';
    const rootDir = makeDirectory({ [file]: 'main\n' });
    const output = { log: jest.fn(), error: jest.fn() };

    expect(main({ rootDir, files: [file], output })).toBe(0);
    expect(output.log).toHaveBeenCalledWith(
      `Skipped 1 known line(s) in ${file} (see #11252).`,
    );
  });

  test('looks in every tracked text file', () => {
    const rootDir = makeDirectory({
      'bom.md': '\uFEFFfix/first-line\n',
      'schema.proto': 'message A {\n main\n}\n',
      'merge.txt': '>>>>>>> other\n',
      'image.bin': '\0\nmain\n',
      'clean.md': 'Nothing here\n',
    });
    execFileSync('git', ['init', '--quiet'], { cwd: rootDir });
    execFileSync('git', ['-c', 'core.autocrlf=false', 'add', '.'], {
      cwd: rootDir,
    });

    const { leftovers } = checkRepository(rootDir);

    expect(leftovers.map((item) => item.file)).toEqual([
      'bom.md',
      'merge.txt',
      'schema.proto',
    ]);
  });

  test('finds no leftovers in this repository', () => {
    const repository = path.resolve(__dirname, '..');

    expect(checkRepository(repository).leftovers).toEqual([]);
  });
});
