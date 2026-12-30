/** Submodules and Git LFS helpers. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  discardAllChanges,
  discardFiles,
  forgetLfsVersion,
  getBisectState,
  getLfsPatterns,
  getLfsVersion,
  getStatus,
  getSubmodules,
  ignoredPaths,
  lfsTrack,
  lfsUntrack,
  onGitCommand,
  parseGitmodules,
  parseLfsLocks,
  parseLfsPatterns,
  parseLfsPointer,
  parseSubmoduleStatus,
  recordOperation,
  redo,
  runGit,
  undo,
  updateSubmodules,
} from '../src'
import { createTempRepo, type TempRepo } from './helpers'

const cleanup: TempRepo[] = []
afterEach(async () => {
  for (const repo of cleanup.splice(0)) await repo.cleanup()
})

async function repo() {
  const r = await createTempRepo()
  cleanup.push(r)
  await r.write('README.md', '# test\n')
  await r.commit('initial commit')
  return r
}

describe('submodules', () => {
  it('parses status flags and .gitmodules', () => {
    expect(
      parseSubmoduleStatus(
        '-abc123 libs/a\n+def456 libs/b (v1.0-2-gdef456)\n 0123ab libs/c (heads/main)\nUfff000 libs/d\n',
      ),
    ).toEqual([
      { sha: 'abc123', path: 'libs/a', state: 'uninitialized' },
      { sha: 'def456', path: 'libs/b', state: 'changed' },
      { sha: '0123ab', path: 'libs/c', state: 'ok' },
      { sha: 'fff000', path: 'libs/d', state: 'conflict' },
    ])
    expect(
      parseGitmodules(
        'submodule.lib.path libs/lib\nsubmodule.lib.url https://example.com/lib.git\n',
      ),
    ).toEqual(new Map([['lib', { path: 'libs/lib', url: 'https://example.com/lib.git' }]]))
  })

  it('lists a submodule, uninitialised after cloning, then updates it', async () => {
    const library = await repo()
    const project = await repo()
    // Local file:// submodules need this since git 2.38 (a security default).
    await project.git('-c', 'protocol.file.allow=always', 'submodule', 'add', library.path, 'lib')
    await project.commit('add lib')
    expect(await getSubmodules(project.path)).toMatchObject([
      { name: 'lib', path: 'lib', url: library.path, state: 'ok' },
    ])

    // A fresh clone has the submodule declared but not checked out.
    const clone = await repo()
    await clone.git('remote', 'add', 'origin', project.path)
    await clone.git('fetch', '-q', 'origin')
    await clone.git('reset', '-q', '--hard', 'origin/main')
    expect((await getSubmodules(clone.path))[0]?.state).toBe('uninitialized')

    process.env.GIT_CONFIG_COUNT = '1'
    process.env.GIT_CONFIG_KEY_0 = 'protocol.file.allow'
    process.env.GIT_CONFIG_VALUE_0 = 'always'
    try {
      await updateSubmodules(clone.path)
    } finally {
      delete process.env.GIT_CONFIG_COUNT
      delete process.env.GIT_CONFIG_KEY_0
      delete process.env.GIT_CONFIG_VALUE_0
    }
    expect((await getSubmodules(clone.path))[0]?.state).toBe('ok')
    // A fresh submodule checkout follows the machine's line-ending setting (CRLF on Windows).
    const readme = await readFile(join(clone.path, 'lib', 'README.md'), 'utf8')
    expect(readme.replace(/\r\n/g, '\n')).toBe('# test\n')
  })

  it("checks ignored paths inside a submodule against the submodule's own rules", async () => {
    const library = await repo()
    await library.write('.gitignore', 'obj/\n')
    await library.commit('ignore build output')
    const project = await repo()
    await project.git('-c', 'protocol.file.allow=always', 'submodule', 'add', library.path, 'lib')
    await project.write('.gitignore', '*.log\n')
    await project.commit('add lib')
    // obj/ is only ignored in the submodule, *.log only in the project.
    expect(
      await ignoredPaths(project.path, [
        ...['a.log', 'obj/x.cache', 'lib', 'lib/obj/x.cache', 'lib/a.log', 'lib/README.md'],
      ]),
    ).toEqual(['a.log', 'lib/obj/x.cache'])
  })

  /** A project whose submodule `lib` has moved to a newer commit than recorded. */
  async function movedSubmodule() {
    const library = await repo()
    const project = await repo()
    await project.git('-c', 'protocol.file.allow=always', 'submodule', 'add', library.path, 'lib')
    await project.commit('add lib')
    const lib = join(project.path, 'lib')
    const git = async (...args: string[]) => (await runGit(args, { cwd: lib })).stdout.trim()
    const recorded = await git('rev-parse', 'HEAD')
    await git(
      ...['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'],
      ...['commit', '-q', '--allow-empty', '-m', 'newer'],
    )
    const moved = await git('rev-parse', 'HEAD')
    const head = () => git('rev-parse', 'HEAD')
    const changes = async () => (await getStatus(project.path)).files.map((f) => f.path)
    expect(await changes()).toEqual(['lib'])
    return { project, lib, recorded, moved, head, changes }
  }
  const LIB = [{ path: 'lib', untracked: false }]

  it('discards a moved submodule by checking out the recorded commit', async () => {
    const { project, recorded, head, changes } = await movedSubmodule()
    await project.write('README.md', 'changed\n')
    const files = [...LIB, { path: 'README.md', untracked: false }]
    expect(await discardFiles(project.path, files)).toEqual([])
    expect(await head()).toBe(recorded)
    expect(await changes()).toEqual([])
  })

  it('discards a staged submodule change', async () => {
    const { project, recorded, head, changes } = await movedSubmodule()
    await project.git('add', 'lib')
    expect(await discardAllChanges(project.path, ['lib'])).toEqual([])
    expect(await head()).toBe(recorded)
    expect(await changes()).toEqual([])
  })

  it('undoes and redoes discarding a submodule', async () => {
    const { project, recorded, moved, head, changes } = await movedSubmodule()
    await recordOperation(project.path, 'Discard', { worktree: true, untracked: true }, () =>
      discardFiles(project.path, LIB),
    )
    await undo(project.path)
    expect(await head()).toBe(moved)
    expect(await changes()).toEqual(['lib'])
    await redo(project.path)
    expect(await head()).toBe(recorded)
    expect(await changes()).toEqual([])
  })

  it('keeps uncommitted edits inside a discarded submodule, and reports it', async () => {
    const { project, lib, recorded, head } = await movedSubmodule()
    await writeFile(join(lib, 'README.md'), 'precious\n')
    expect(await discardFiles(project.path, LIB)).toEqual(['lib'])
    expect(await head()).toBe(recorded)
    expect(await readFile(join(lib, 'README.md'), 'utf8')).toBe('precious\n')
  })

  it('is empty without submodules', async () => {
    expect(await getSubmodules((await repo()).path)).toEqual([])
  })
})

describe('Git LFS', () => {
  it('reads LFS patterns from .gitattributes', () => {
    expect(
      parseLfsPatterns(
        '# assets\n*.psd filter=lfs diff=lfs merge=lfs -text\n*.txt text\nvideos/** filter=lfs\n',
      ),
    ).toEqual(['*.psd', 'videos/**'])
  })

  it('recognises pointer files', () => {
    const oid = 'a'.repeat(64)
    expect(
      parseLfsPointer(`version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 1234\n`),
    ).toEqual({ oid, size: 1234 })
    expect(parseLfsPointer('hello')).toBeNull()
  })

  it('parses locks', () => {
    expect(
      parseLfsLocks(
        '[{"id":"1","path":"art/logo.psd","owner":{"name":"Ada"},"locked_at":"2026-01-02T03:04:05Z"}]',
      ),
    ).toEqual([
      { id: '1', path: 'art/logo.psd', owner: 'Ada', lockedAt: Date.parse('2026-01-02T03:04:05Z') },
    ])
  })

  it('tracks and untracks patterns when git-lfs is installed', async () => {
    const r = await repo()
    if (!(await getLfsVersion(r.path))) return // git-lfs isn't installed here
    await lfsTrack(r.path, '*.psd')
    expect(await getLfsPatterns(r.path)).toEqual(['*.psd'])
    await lfsUntrack(r.path, '*.psd')
    expect(await getLfsPatterns(r.path)).toEqual([])
  })
})

/** The git commands `work` runs. */
async function commandsRunBy(work: () => Promise<unknown>): Promise<string[][]> {
  const seen: string[][] = []
  const stop = onGitCommand((event) => seen.push([...event.args]))
  try {
    await work()
  } finally {
    stop()
  }
  return seen
}

describe('refresh reads that usually have nothing to say', () => {
  it('finds no submodules without starting git when there is no .gitmodules', async () => {
    const r = await repo()
    await getSubmodules(r.path) // warm up anything cached per repository
    expect(await commandsRunBy(() => getSubmodules(r.path))).toEqual([])
  })

  it('finds no bisect without starting git when none is running', async () => {
    const r = await repo()
    // Where the git folder and BISECT_LOG are is looked up (and remembered) first.
    await getBisectState(r.path)
    await getBisectState(r.path)
    const commands = await commandsRunBy(async () => {
      expect(await getBisectState(r.path)).toBeNull()
    })
    expect(commands).toEqual([])
  })

  it('asks for the git-lfs version only once', async () => {
    const r = await repo()
    forgetLfsVersion()
    const first = await getLfsVersion(r.path)
    const commands = await commandsRunBy(async () => {
      expect(await getLfsVersion(r.path)).toBe(first)
    })
    // A version found is remembered; "not installed" may be asked again later.
    if (first !== null) expect(commands).toEqual([])
    forgetLfsVersion()
  })
})
