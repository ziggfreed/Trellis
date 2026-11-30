/**
 * The button at the top of the Files view's tree that chooses whose files
 * to show: the working tree (the files on disk, editable) or any branch or
 * tag (read-only, as they were in that commit). Commits can also be
 * browsed from the history's right-click menu ("Browse files at this commit").
 */
import { useState } from 'react'
import { Check, ChevronDown, GitBranch, HardDrive, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useRefs } from '@/features/repos/use-repo-data'
import { useRepoView } from '@/features/repo-view/repo-view-store'
import { cn } from '@/lib/utils'
import { browseFilesAt, browseWorkingTree } from './file-actions'

export function RevisionPicker({ repoPath }: { repoPath: string }) {
  const [view] = useRepoView(repoPath)
  const refs = useRefs(repoPath).data ?? []
  const { revision, revisionLabel } = view.files
  // Closes once something is picked (it would otherwise cover the tree).
  const [open, setOpen] = useState(false)
  const pick = (choose: () => void) => {
    choose()
    setOpen(false)
  }
  const groups = [
    { heading: 'Branches', icon: GitBranch, refs: refs.filter((r) => r.type === 'branch') },
    { heading: 'Tags', icon: Tag, refs: refs.filter((r) => r.type === 'tag') },
    {
      heading: 'Remote branches',
      icon: GitBranch,
      refs: refs.filter((r) => r.type === 'remote-branch'),
    },
  ]
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn('min-w-0 justify-start', revision === null && 'text-muted-foreground')}
          aria-label="Files of"
          title="Choose the working tree, or a branch or tag to browse"
        >
          {revision === null ? <HardDrive /> : <GitBranch />}
          <span className="truncate">{revision === null ? 'Working tree' : revisionLabel}</span>
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput
            placeholder="Search branches and tags…"
            aria-label="Search branches and tags"
          />
          <CommandList className="max-h-80">
            <CommandEmpty>Nothing found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="working tree"
                onSelect={() => pick(() => browseWorkingTree(repoPath))}
              >
                <HardDrive />
                Working tree
                <span className="ml-auto text-xs text-muted-foreground">editable</span>
                {revision === null && <Check className="size-4" />}
              </CommandItem>
            </CommandGroup>
            {groups.map(
              (group) =>
                group.refs.length > 0 && (
                  <CommandGroup key={group.heading} heading={group.heading}>
                    {group.refs.map((ref) => (
                      <CommandItem
                        key={ref.fullName}
                        value={ref.fullName}
                        keywords={[ref.name]}
                        onSelect={() => pick(() => browseFilesAt(repoPath, ref.sha, ref.name))}
                      >
                        <group.icon />
                        <span className="truncate">{ref.name}</span>
                        {revision === ref.sha && revisionLabel === ref.name && (
                          <Check className="ml-auto size-4" />
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ),
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
