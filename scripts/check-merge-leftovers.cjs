#!/usr/bin/env node

// Fails when a badly resolved merge has left branch names or conflict markers
// in a tracked text file.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// A line that holds nothing but a branch name.
const BRANCH_LINE =
  /^\s*(?:(?:feature|feat|fix|bugfix|hotfix|docs|chore|refactor)\/[\w.\-/]+|main|HEAD)\s*$/;
const CONFLICT_MARKER = /^(?:<{7}|\|{7}|>{7})(?:\s|$)/;
// Loose form of the two above (and "======="), used by git to pick the files
// worth opening. Opening every tracked file takes minutes on Windows.
const SUSPECT_LINE =
  '^(\uFEFF)?[[:space:]]*((feature|feat|fix|bugfix|hotfix|docs|chore|refactor)/|main|HEAD)|^(<{7}|\\|{7}|={7}|>{7})';

// Files whose leftovers are tracked in their own issue. They are mentioned but
// do not fail the check. Remove an entry once its file is clean.
const KNOWN_EXCEPTIONS = {
  'src/hooks/useMeshCanvasWhiteboard.ts': '#11252',
};

function findLeftovers(text, file, trackedPaths = new Set()) {
  const markdown = /\.mdx?$/i.test(file);
  // A lone "main" is how a shell script calls its main function.
  const shell = /\.(?:sh|bash)$/i.test(file) || /^#!.*sh\b/.test(text);
  const found = [];
  let fence = null;
  let previous = '';

  text.split(/\r?\n/).forEach((line, index) => {
    if (markdown) {
      const [, marks, rest] = line.match(/^\s*(`{3,}|~{3,})(.*)$/) ?? [];
      if (fence) {
        // Only a bare fence of the same kind and at least as long closes it.
        if (marks?.startsWith(fence) && !rest.trim()) fence = null;
        return;
      }
      if (marks) {
        fence = marks;
        return;
      }
    }

    const name = line.trim();
    // In Markdown, "=======" under a line of text is a heading underline.
    const separator = /^={7}$/.test(line) && !(markdown && previous.trim());
    const branch =
      BRANCH_LINE.test(line) &&
      !trackedPaths.has(name) &&
      !(shell && name === 'main');

    if (separator || branch || CONFLICT_MARKER.test(line)) {
      found.push({ file, line: index + 1, text: name });
    }
    previous = line;
  });

  return found;
}

// Runs a git command that prints NUL-separated paths.
function gitFiles(rootDir, args) {
  const result = spawnSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  // "git grep" exits with 1 when nothing matches.
  if (result.status !== 0 && !(args[0] === 'grep' && result.status === 1)) {
    throw new Error(`git ${args[0]} failed: ${result.stderr || result.error}`);
  }
  return result.stdout.split('\0').filter(Boolean);
}

// Text files in the working tree that may hold a leftover.
function listSuspectFiles(rootDir) {
  const args = ['grep', '--no-color', '-I', '-l', '-z', '-E', SUSPECT_LINE];
  return gitFiles(rootDir, args);
}

function checkRepository(
  rootDir,
  files = listSuspectFiles(rootDir),
  trackedFiles = gitFiles(rootDir, ['ls-files', '-z']),
) {
  // Tracked files and folders, so that a line naming one is not a branch name.
  const trackedPaths = new Set();
  for (const file of trackedFiles) {
    for (let name = file; name !== '.'; name = path.posix.dirname(name)) {
      trackedPaths.add(name);
    }
  }

  const leftovers = [];
  const known = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(rootDir, file), 'utf8');
    const found = findLeftovers(text, file, trackedPaths);
    (Object.hasOwn(KNOWN_EXCEPTIONS, file) ? known : leftovers).push(...found);
  }

  return { leftovers, known };
}

function main({
  rootDir = path.resolve(__dirname, '..'),
  files,
  trackedFiles = files,
  output = console,
} = {}) {
  const { leftovers, known } = checkRepository(rootDir, files, trackedFiles);

  for (const [file, issue] of Object.entries(KNOWN_EXCEPTIONS)) {
    const count = known.filter((item) => item.file === file).length;
    if (count > 0) {
      output.log(`Skipped ${count} known line(s) in ${file} (see ${issue}).`);
    }
  }

  if (leftovers.length === 0) {
    output.log('No merge leftovers found.');
    return 0;
  }

  output.error('Merge leftovers found. Remove these lines:');
  for (const { file, line, text } of leftovers) {
    output.error(`  ${file}:${line}: ${text}`);
  }
  return 1;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  checkRepository,
  findLeftovers,
  main,
};
