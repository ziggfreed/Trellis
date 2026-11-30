/**
 * Unsaved edits made in the Files view, kept per repository and file until
 * they're saved or discarded.
 *
 * Keeping them here (not in the editor) means switching to another file, to
 * the History tab or to another repository never loses an edit: come back
 * and it's still there. Files with a draft get a dot in the tree. Drafts are
 * in memory only, so closing the window while any are left asks first
 * (`useUnsavedDraftsGuard` here, and the main process's will-prevent-unload
 * handler in main/index.ts, which shows the question).
 */
import { useEffect } from 'react'
import { create } from 'zustand'

export interface Draft {
  /** The edited text. */
  text: string
  /** The file's content when editing started, to notice it changing on disk meanwhile. */
  base: string
}

interface DraftStore {
  /** Repository path -> file path -> draft. */
  drafts: Record<string, Record<string, Draft>>
  set: (repo: string, file: string, draft: Draft | null) => void
}

export const useDraftStore = create<DraftStore>((set) => ({
  drafts: {},
  set: (repo, file, draft) =>
    set((state) => {
      const forRepo = { ...state.drafts[repo] }
      if (draft) forRepo[file] = draft
      else delete forRepo[file]
      return { drafts: { ...state.drafts, [repo]: forRepo } }
    }),
}))

/** The draft for a file, if there's one. */
export function useDraft(repo: string, file: string | null): Draft | undefined {
  return useDraftStore((s) => (file ? s.drafts[repo]?.[file] : undefined))
}

/** Files in a repository with unsaved edits. */
export function useDraftPaths(repo: string): string[] {
  const forRepo = useDraftStore((s) => s.drafts[repo])
  return forRepo ? Object.keys(forRepo) : []
}

export const setDraft = (repo: string, file: string, draft: Draft | null) =>
  useDraftStore.getState().set(repo, file, draft)

/** True if any repository has unsaved edits in the Files view. */
export function hasDrafts(): boolean {
  return Object.values(useDraftStore.getState().drafts).some((d) => Object.keys(d).length > 0)
}

/** The draft text for a file right now (outside React, e.g. when saving). */
export function draftText(repo: string, file: string): string | undefined {
  return useDraftStore.getState().drafts[repo]?.[file]?.text
}

/** Ask before the window closes with unsaved drafts. Mount once, near the top of the app. */
export function useUnsavedDraftsGuard() {
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasDrafts()) event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])
}
