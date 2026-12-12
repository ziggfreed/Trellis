/**
 * Helping new users set their git name and email.
 *
 * Git records an author on every commit and refuses to commit without one
 * ("Please tell me who you are"). This file provides:
 * - useGitIdentity(repo): the identity commits would use (null repo = global)
 * - GitSetupCard: shown on the home screen while no global identity is set
 * - IdentityDialog / openIdentityDialog(): asks for the name and email and
 *   saves them in the global git config
 * - openRepoIdentityDialog(repo): the same dialog opened from a repository,
 *   which can also save them for that repository only
 * - CommitIdentity: "Committing as Ada <ada@…>" above the commit box, so
 *   people notice a wrong name or email before it's pushed
 */
import { useState } from 'react'
import { create } from 'zustand'
import { useQuery } from '@tanstack/react-query'
import { UserRound } from 'lucide-react'
import type { GitIdentity } from '@shared/ipc'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { queryClient } from '@/lib/query-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  defaultIdentityTarget,
  describeIdentitySource,
  isRepoScope,
  type IdentityTarget,
} from './identity-source'

const identityKey = ['git-identity'] as const

/** The identity commits in `repo` would use, or the global one for null. */
export function useGitIdentity(repo: string | null) {
  return useQuery({
    queryKey: [...identityKey, repo],
    queryFn: () => api.invoke('git:getIdentity', repo),
  })
}

/** Whether an identity is complete (both name and email). */
export const isComplete = (identity: { name: string | null; email: string | null } | undefined) =>
  !!identity?.name && !!identity.email

/** A rough check that catches typos, not a full email validator. */
export function emailProblem(email: string): string | null {
  const value = email.trim()
  if (!value) return 'Enter your email.'
  if (!/^[^\s@]+@[^\s@]+$/.test(value)) return 'That doesn’t look like an email address.'
  return null
}

/** `repo` is set when the dialog was opened from a repository (see openRepoIdentityDialog). */
const useIdentityDialog = create<{ open: boolean; repo: string | null }>(() => ({
  open: false,
  repo: null,
}))
/** Change the global name and email. Takes no arguments, so it works as an onClick. */
export const openIdentityDialog = () => useIdentityDialog.setState({ open: true, repo: null })
/** Change the name and email used in `repo`: globally, or for that repository only. */
export const openRepoIdentityDialog = (repo: string) =>
  useIdentityDialog.setState({ open: true, repo })

/** Home screen card, shown until a global identity is set. */
export function GitSetupCard() {
  const identity = useGitIdentity(null)
  if (identity.isPending || isComplete(identity.data)) return null
  return (
    <section
      aria-labelledby="git-setup-title"
      className="flex items-start gap-3 rounded-lg border border-brand/40 bg-brand/5 p-4"
      data-testid="git-setup-card"
    >
      <UserRound className="mt-0.5 size-5 shrink-0 text-brand" />
      <div className="flex-1 space-y-1">
        <h2 id="git-setup-title" className="text-sm font-medium">
          Tell git who you are
        </h2>
        <p className="text-sm text-muted-foreground">
          Every commit records its author&apos;s name and email. Set them once and every repository
          on this computer will use them.
        </p>
      </div>
      <Button size="sm" onClick={openIdentityDialog}>
        Set up
      </Button>
    </section>
  )
}

/** "Ada <ada@example.com>  Change…", for Settings > General. */
export function IdentitySummary() {
  const identity = useGitIdentity(null).data
  return (
    <div className="flex items-center gap-2 text-sm">
      <span id="setting-identity" className="min-w-0 truncate">
        {isComplete(identity) ? `${identity!.name} <${identity!.email}>` : 'Not set yet'}
      </span>
      <Button size="xs" variant="outline" onClick={openIdentityDialog}>
        Change…
      </Button>
    </div>
  )
}

/**
 * "Committing as Ada Lovelace <ada@example.com> · from your global git
 * settings  Change", shown above the commit box. Git stamps this on every
 * commit and hosts like GitHub show it as the author, so a stale or wrong
 * identity (often an old repository-only override) is easy to miss otherwise.
 */
export function CommitIdentity({ repoPath }: { repoPath: string }) {
  const identity = useGitIdentity(repoPath).data
  if (!isComplete(identity)) return null
  const source = describeIdentitySource(identity!.scope)
  return (
    <div
      className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground"
      data-testid="commit-identity"
      title={`Git records this name and email on each commit you make here (${source}). Hosts like GitHub show commits under the account that owns the email.`}
    >
      <UserRound className="mt-px size-3.5 shrink-0" aria-hidden />
      {/* Wraps rather than truncating: the email is the part that matters most. */}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        Committing as <span className="font-medium text-foreground">{identity!.name}</span> &lt;
        {identity!.email}&gt;
        {isRepoScope(identity!.scope) && (
          <span className="block">Set for this repository only</span>
        )}
      </span>
      <button
        type="button"
        className="ml-auto shrink-0 underline hover:text-foreground"
        onClick={() => openRepoIdentityDialog(repoPath)}
      >
        Change
      </button>
    </div>
  )
}

export function IdentityDialog() {
  const { open, repo } = useIdentityDialog()
  const current = useGitIdentity(repo).data
  return (
    <Dialog open={open} onOpenChange={(value) => useIdentityDialog.setState({ open: value })}>
      {/* Re-mounted on each open, so the fields start from the saved values. */}
      {open && current && <IdentityForm repo={repo} current={current} />}
    </Dialog>
  )
}

function IdentityForm({ repo, current }: { repo: string | null; current: GitIdentity }) {
  const [name, setName] = useState(current.name ?? '')
  const [email, setEmail] = useState(current.email ?? '')
  // Only offered when opened from a repository; otherwise it's always global.
  const [target, setTarget] = useState<IdentityTarget>(defaultIdentityTarget(current.scope))
  const repoOverrides = repo !== null && isRepoScope(current.scope)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const nameProblem = name.trim() ? null : 'Enter your name.'
  const problem = nameProblem ?? emailProblem(email)

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (problem) return
    setSaving(true)
    try {
      if (repo && target === 'repo') {
        await api.invoke('git:setIdentity', name, email, repo)
      } else {
        await api.invoke('git:setIdentity', name, email)
        // The repository's own name/email would still win over the global
        // ones, so saving "for every repository" here also removes them.
        if (repo && repoOverrides) await api.invoke('git:clearRepoIdentity', repo)
      }
      await queryClient.invalidateQueries({ queryKey: identityKey })
      toast.success(
        repo && target === 'repo'
          ? 'Saved. Commits in this repository will use this name and email.'
          : 'Saved. Your commits will use this name and email.',
      )
      useIdentityDialog.setState({ open: false })
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogContent className="sm:max-w-md">
      <form onSubmit={(e) => void save(e)} className="space-y-4" noValidate>
        <DialogHeader>
          <DialogTitle>Your name and email for commits</DialogTitle>
          <DialogDescription>
            {repo && target === 'repo'
              ? 'Saved in this repository’s own git settings '
              : 'Saved in your global git settings '}
            <span className="whitespace-nowrap">
              (git config {repo && target === 'repo' ? '--local' : '--global'}).
            </span>{' '}
            Anyone who can see your commits, for example on GitHub, will see these.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="identity-name">Name</Label>
          <Input
            id="identity-name"
            autoFocus
            value={name}
            placeholder="Ada Lovelace"
            aria-invalid={touched && nameProblem !== null}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="identity-email">Email</Label>
          <Input
            id="identity-email"
            type="email"
            value={email}
            placeholder="ada@example.com"
            aria-invalid={touched && emailProblem(email) !== null}
            aria-describedby="identity-email-help"
            onChange={(e) => setEmail(e.target.value)}
          />
          <p id="identity-email-help" className="text-xs text-muted-foreground">
            Tip: GitHub can give you a private “noreply” address under Settings &gt; Emails.
          </p>
        </div>
        {repo && (
          <fieldset className="space-y-1.5">
            <legend className="mb-1.5 text-sm font-medium">Use for</legend>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="identity-target"
                className="mt-1"
                checked={target === 'global'}
                onChange={() => setTarget('global')}
              />
              <span>
                Every repository
                {repoOverrides && (
                  <span className="block text-xs text-muted-foreground">
                    Removes the name and email set for this repository only.
                  </span>
                )}
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="identity-target"
                className="mt-1"
                checked={target === 'repo'}
                onChange={() => setTarget('repo')}
              />
              <span>
                Only this repository
                <span className="block text-xs text-muted-foreground">
                  For example, a work email for a work project.
                </span>
              </span>
            </label>
          </fieldset>
        )}
        {touched && problem && (
          <p className="text-sm text-destructive" role="alert">
            {problem}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => useIdentityDialog.setState({ open: false })}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
