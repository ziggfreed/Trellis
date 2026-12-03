/**
 * Creating repositories: `git clone` (with progress reporting, a choice of
 * branch and optionally all submodules) and `git init`. Also lists a remote
 * repository's branches before cloning, for the clone dialog's branch picker.
 */
import { mkdir } from 'node:fs/promises'
import { relative } from 'node:path'
import { runGit } from './run-git'
import type { RemoteBranchList } from './types'

export interface CloneProgress {
  /** What git is doing, e.g. "Receiving objects" or "Resolving deltas". */
  phase: string
  /** 0-100 for the current phase. */
  percent: number
}

/**
 * Parse the last progress line in a chunk of `git clone --progress` stderr.
 *
 * Git redraws its progress line in place using carriage returns, so a chunk
 * looks like: "Receiving objects:  45% (450/1000)\rReceiving objects:  46% ..."
 * Returns null if the chunk contains no progress line.
 */
export function parseCloneProgress(chunk: string): CloneProgress | null {
  let latest: CloneProgress | null = null
  for (const line of chunk.split(/[\r\n]+/)) {
    // Lines may be prefixed with "remote: " when the server reports progress.
    const match = /^(?:remote: )?([A-Za-z][A-Za-z ]+):\s+(\d+)%/.exec(line.trim())
    if (match) latest = { phase: match[1]!, percent: Number(match[2]) }
  }
  return latest
}

/**
 * Follows `git clone --progress --recurse-submodules` output across chunks.
 * Each submodule is a clone of its own, so its progress starts again from 0%;
 * this labels that progress with the submodule's path ("Submodule lib:
 * Receiving objects") so the bar going back to the start makes sense.
 *
 * Returns a function to call with each stderr chunk; it returns the latest
 * progress in the chunk, or null if there's nothing new to show.
 */
export function cloneProgressTracker(targetDir: string): (chunk: string) => CloneProgress | null {
  let clones = 0
  let submodule: string | null = null
  return (chunk) => {
    let latest: CloneProgress | null = null
    for (const line of chunk.split(/[\r\n]+/)) {
      // "Cloning into '<path>'..." starts the main clone, then each submodule.
      const start = /^Cloning into '(.+)'\.\.\.$/.exec(line.trim())
      if (start) {
        clones++
        if (clones > 1) {
          // Submodule paths are printed in full; show them relative to the repo.
          submodule = relative(targetDir, start[1]!).replace(/\\/g, '/') || start[1]!
          latest = { phase: `Cloning submodule ${submodule}`, percent: 0 }
        }
        continue
      }
      const progress = parseCloneProgress(line)
      if (progress)
        latest = submodule
          ? { phase: `Submodule ${submodule}: ${progress.phase}`, percent: progress.percent }
          : progress
    }
    return latest
  }
}

export interface CloneOptions {
  onProgress?: (progress: CloneProgress) => void
  signal?: AbortSignal
  /** Check out this branch (or tag) instead of the remote's default branch. */
  branch?: string
  /** Also clone and check out every submodule, and their submodules. */
  recurseSubmodules?: boolean
}

/**
 * Clone `url` into `targetDir` (which must not exist or be empty).
 * `--progress` makes git report progress even though stderr isn't a terminal.
 * Fails if `options.branch` doesn't exist on the remote.
 */
export async function cloneRepository(
  url: string,
  targetDir: string,
  options: CloneOptions = {},
): Promise<void> {
  const branch = options.branch?.trim()
  const track = cloneProgressTracker(targetDir)
  await runGit(
    [
      'clone',
      '--progress',
      ...(branch ? ['--branch', branch] : []),
      ...(options.recurseSubmodules ? ['--recurse-submodules'] : []),
      '--',
      url,
      targetDir,
    ],
    {
      // Run from the current directory: the target may not exist yet.
      cwd: process.cwd(),
      signal: options.signal,
      onStderr: (chunk) => {
        const progress = track(chunk)
        if (progress) options.onProgress?.(progress)
      },
    },
  )
}

/** Create a new, empty repository in `dir` (creating the folder if needed). */
export async function initRepository(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await runGit(['init'], { cwd: dir })
}

/**
 * List the branches of the repository at `url` without cloning it
 * (`git ls-remote`). The default branch comes first, the rest by name.
 */
export async function listRemoteBranches(
  url: string,
  options: { signal?: AbortSignal } = {},
): Promise<RemoteBranchList> {
  const { stdout } = await runGit(['ls-remote', '--symref', '--', url, 'HEAD', 'refs/heads/*'], {
    cwd: process.cwd(),
    signal: options.signal,
  })
  return parseRemoteBranches(stdout)
}

/**
 * Parse `git ls-remote --symref <url> HEAD refs/heads/*` output: lines of
 * "<sha>\t<ref>", plus "ref: refs/heads/<default>\tHEAD" naming the branch
 * HEAD points at.
 */
export function parseRemoteBranches(output: string): RemoteBranchList {
  let defaultBranch: string | null = null
  const branches: string[] = []
  for (const line of output.split('\n')) {
    const symref = /^ref: refs\/heads\/(.+)\tHEAD$/.exec(line)
    if (symref) defaultBranch = symref[1]!
    const head = /^[0-9a-f]+\trefs\/heads\/(.+)$/.exec(line)
    if (head) branches.push(head[1]!)
  }
  branches.sort((a, b) => a.localeCompare(b))
  // Put the default branch first: it's the one most people want.
  const index = defaultBranch === null ? -1 : branches.indexOf(defaultBranch)
  if (index > 0) branches.unshift(...branches.splice(index, 1))
  return { branches, defaultBranch }
}
