/**
 * The changes to several selected files in one scrolling list, one file after
 * another. Each file is an `embedded` PatchView, so staging, unstaging and
 * discarding hunks or lines works the same as for a single file.
 *
 * A file's diff is only loaded once it's scrolled near: selecting everything
 * can mean thousands of files, and each one runs git and highlights code.
 * Once loaded it stays, so selected lines aren't lost by scrolling away.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { FilePath } from '@/components/file-path'
import { DiffLayoutButtons } from '@/features/diff/layout-buttons'
import type { ListArea } from './file-selection'
import { PatchView } from './patch-view'

/** How far beyond the visible part files are loaded, so scrolling rarely shows a gap. */
const LOAD_MARGIN = '600px'

/** Shows the diffs of `files` (paths in one of the two lists), top to bottom. */
export function CombinedPatchView(props: { repoPath: string; area: ListArea; files: string[] }) {
  const { repoPath, area, files } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-sm">
        <span className="font-medium">{files.length} files selected</span>
        <span className="text-xs text-muted-foreground">
          {area === 'staged' ? 'Staged' : 'Unstaged'}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <DiffLayoutButtons />
        </div>
      </div>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto"
        data-testid="combined-patch-view"
        // Lets keyboard users scroll it.
        tabIndex={0}
        role="group"
        aria-label="Changes in the selected files"
      >
        {files.map((file) => (
          <FileSection
            key={`${area}:${file}`}
            repoPath={repoPath}
            area={area}
            file={file}
            scrollRef={scrollRef}
          />
        ))}
      </div>
    </div>
  )
}

/** One file: a placeholder of about the right shape until it's scrolled near. */
function FileSection(props: {
  repoPath: string
  area: ListArea
  file: string
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  const { repoPath, area, file, scrollRef } = props
  const ref = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    if (near || !ref.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true)
      },
      // The margin only applies to the scroll area if that's the root.
      { root: scrollRef.current, rootMargin: `${LOAD_MARGIN} 0px` },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [near, scrollRef])

  return (
    <section ref={ref} aria-label={file} data-testid="combined-file">
      {near ? (
        <PatchView repoPath={repoPath} file={file} area={area} embedded />
      ) : (
        <>
          <div className="flex h-9 items-center border-b px-3 text-sm">
            <FilePath path={file} />
          </div>
          <div className="h-40" />
        </>
      )}
    </section>
  )
}
