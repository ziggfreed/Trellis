/**
 * Checking out when uncommitted changes are in the way.
 *
 * Git refuses to switch branch if the switch would overwrite uncommitted
 * changes. Instead of only showing that error, Trellis asks git whether the
 * changes would come back cleanly on the other branch (predicted without
 * touching anything, see packages/git/src/stash-switch.ts) and offers:
 *  - "Stash, switch and reapply" when they would: the changes end up on the
 *    new branch as they were, and the stash is left as it was;
 *  - otherwise, the files that would conflict, and "Stash and switch",
 *    which keeps the changes safely in the stash for later.
 * Either way it's one operation, so Undo puts everything back.
 */
import { toast } from 'sonner'
import type { CheckoutTarget, StashSwitchPlan } from '@shared/ipc'
import { api } from '@/lib/api'
import { runAction } from '@/lib/run-action'
import { errorMessage } from '@/lib/errors'
import { confirmDialog } from '@/features/dialogs/dialog-store'

/**
 * True if git refused a checkout because it would overwrite uncommitted
 * changes or new files. (Git runs with LC_ALL=C, so the wording is fixed.)
 */
export function isBlockedByLocalChanges(message: string): boolean {
  return /would be overwritten by checkout/.test(message)
}

/** The dialog for a plan: what it says and what the confirm button does. */
export function stashSwitchChoice(
  plan: StashSwitchPlan,
  name: string,
): { description: string; confirmLabel: string; reapply: boolean } {
  if (plan.reapply === 'clean') {
    return {
      description: `Trellis can put them aside, switch to ${name}, and bring them back. They don’t clash with ${name}, so they’ll come back exactly as they are.`,
      confirmLabel: 'Stash, switch and reapply',
      reapply: true,
    }
  }
  const keep = `They’ll stay in your stash (under Stashes in the sidebar), so you can apply them when you’re ready.`
  if (plan.reapply === 'conflicts') {
    const files =
      plan.files.length <= 5
        ? plan.files.join(', ')
        : `${plan.files.slice(0, 5).join(', ')} and ${plan.files.length - 5} more`
    return {
      description: `Bringing them back on ${name} would conflict in ${files}, so they won’t be reapplied. You can stash them and switch. ${keep}`,
      confirmLabel: 'Stash and switch',
      reapply: false,
    }
  }
  return {
    description: `This version of git can’t check in advance whether they’d come back cleanly (that needs git 2.40 or newer), so they won’t be reapplied. You can stash them and switch. ${keep}`,
    confirmLabel: 'Stash and switch',
    reapply: false,
  }
}

/** Offer to stash the changes in the way, switch to `target` (named `name`), and maybe reapply them. */
export async function offerStashSwitch(repo: string, target: CheckoutTarget, name: string) {
  let plan: StashSwitchPlan
  try {
    plan = await api.invoke('repo:planStashSwitch', repo, target)
  } catch (error) {
    toast.error(errorMessage(error))
    return
  }
  const choice = stashSwitchChoice(plan, name)
  const ok = await confirmDialog({
    title: `Your uncommitted changes are in the way of switching to ${name}`,
    description: choice.description,
    confirmLabel: choice.confirmLabel,
  })
  if (!ok) return
  const result = await runAction(
    repo,
    () => api.invoke('repo:stashSwitch', repo, target, choice.reapply),
    {
      pending: `Switching to ${name}…`,
    },
  )
  if (!result) return
  if (result.conflicts) {
    toast.warning(`Switched to ${name}, but bringing your changes back conflicted`, {
      description:
        'Resolve the conflicts in the Changes view. Your changes are also still in the stash.',
    })
  } else if (result.reapplied) {
    toast.success(`Switched to ${name} with your changes`)
  } else {
    toast.success(`Switched to ${name}`, { description: 'Your changes are in the stash.' })
  }
}
