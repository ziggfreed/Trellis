/**
 * "Go to file" (Ctrl/Cmd+P): type part of a file's name or path and jump to
 * it in the Files view. Matching is fuzzy, so "flvw" finds
 * "features/files/files-view.tsx" (ranking in file-tree.ts). It searches the
 * files the Files view shows: the working tree, or the commit being browsed.
 */
import { useMemo, useState } from 'react'
import { FileText } from 'lucide-react'
import { create } from 'zustand'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useRepos } from '@/features/repos/use-repos'
import { useRepoView } from '@/features/repo-view/repo-view-store'
import { rankFiles } from './file-tree'
import { useFileList } from './use-files'
import { showFile } from './file-actions'

interface QuickOpenStore {
  open: boolean
  setOpen: (open: boolean) => void
}
const useQuickOpenStore = create<QuickOpenStore>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))

/** Open "Go to file" (from the shortcut or the command palette). */
export const openQuickOpen = () => useQuickOpenStore.getState().setOpen(true)

export function QuickOpen() {
  const open = useQuickOpenStore((s) => s.open)
  const setOpen = useQuickOpenStore((s) => s.setOpen)
  const { activeRepo } = useRepos()
  return (
    <Dialog open={open && activeRepo !== null} onOpenChange={setOpen}>
      <DialogContent className="overflow-hidden p-0" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>Go to file</DialogTitle>
          <DialogDescription>Type part of a file name to find it</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so each opening starts with an empty search. */}
        {open && activeRepo && (
          <QuickOpenContents repoPath={activeRepo.path} close={() => setOpen(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function QuickOpenContents({ repoPath, close }: { repoPath: string; close: () => void }) {
  const [view] = useRepoView(repoPath)
  const files = useFileList(repoPath, view.files.revision).data?.files
  const [query, setQuery] = useState('')
  const matches = useMemo(() => rankFiles(files ?? [], query), [files, query])
  return (
    // Our own ranking, not cmdk's filter (which can't rank fuzzy path matches well).
    <Command shouldFilter={false}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={
          view.files.revision ? `Go to file in ${view.files.revisionLabel}…` : 'Go to file…'
        }
        aria-label="Go to file"
      />
      <CommandList className="max-h-96">
        <CommandEmpty>{files ? 'No matching files.' : 'Loading files…'}</CommandEmpty>
        {matches.map((path) => {
          const slash = path.lastIndexOf('/')
          return (
            <CommandItem
              key={path}
              value={path}
              onSelect={() => {
                showFile(repoPath, path)
                close()
              }}
            >
              <FileText className="text-muted-foreground" />
              <span className="truncate">{path.slice(slash + 1)}</span>
              {slash > 0 && (
                <span className="truncate text-xs text-muted-foreground">
                  {path.slice(0, slash)}
                </span>
              )}
            </CommandItem>
          )
        })}
      </CommandList>
    </Command>
  )
}
