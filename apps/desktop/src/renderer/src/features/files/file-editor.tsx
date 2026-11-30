/**
 * A file in the Files view: CodeMirror with syntax highlighting and the
 * app's theme (the same set-up as the diff view), editable for working-tree
 * files and read-only for files at a commit.
 *
 * Loaded on demand (with the rest of CodeMirror), so it's not in the
 * start-up bundle. The parent remounts it (`key`) for a different file.
 * While you type, the text lives in the editor and is reported through
 * `onChange`; if `text` changes from outside (the file changed on disk, or
 * the draft was discarded), the editor's content is replaced to match.
 */
import { useEffect, useRef } from 'react'
import { EditorState } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { loadLanguage } from '@/features/diff/load-language'
import { diffEditorTheme } from '@/features/diff/editor-theme'

interface FileEditorProps {
  path: string
  /** The text to start with. */
  text: string
  /** False for files at a commit, which can't be changed. */
  editable: boolean
  /** Called with the full text on every edit. */
  onChange: (text: string) => void
}

/** The cursor shows in an editable file (the shared theme hides it, for diffs). */
const editableTheme = EditorView.theme({
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-activeLine, .cm-activeLineGutter': {
    backgroundColor: 'color-mix(in oklch, var(--muted) 60%, transparent)',
  },
})

export function FileEditor({ path, text, editable, onChange }: FileEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  // The text to start with once the editor exists (it's created after its
  // language loads, by which time `text` may have changed).
  const textRef = useRef(text)
  // Keep the latest callbacks without re-creating the editor (which would
  // lose the cursor and undo history).
  const callbacks = useRef({ onChange })
  useEffect(() => {
    callbacks.current = { onChange }
    textRef.current = text
  })

  useEffect(() => {
    const parent = containerRef.current
    if (!parent) return
    let view: EditorView | null = null
    let destroyed = false
    void loadLanguage(path).then((language) => {
      if (destroyed) return
      view = new EditorView({
        parent,
        doc: textRef.current,
        extensions: [
          lineNumbers(),
          highlightSpecialChars(),
          drawSelection(),
          history(),
          // Ctrl/Cmd+S is handled by the Files view, so it works wherever the focus is.
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          EditorView.contentAttributes.of({
            'aria-label': `${editable ? 'Edit' : 'Contents of'} ${path}`,
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange(update.state.doc.toString())
          }),
          diffEditorTheme,
          editable ? [editableTheme, highlightActiveLine(), highlightActiveLineGutter()] : [],
          EditorState.readOnly.of(!editable),
          EditorView.editable.of(editable),
          language ?? [],
          EditorState.tabSize.of(4),
        ],
      })
      viewRef.current = view
    })
    return () => {
      destroyed = true
      view?.destroy()
      viewRef.current = null
    }
    // Re-created only by remounting (see the header comment).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Text changed from outside: replace the content (typing never gets here,
  // as the parent then passes back exactly what the editor holds).
  useEffect(() => {
    const view = viewRef.current
    if (!view || view.state.doc.toString() === text) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  }, [text])

  return (
    <div
      ref={containerRef}
      data-testid="file-editor"
      className="h-full overflow-auto select-text [&_.cm-editor]:min-h-full"
    />
  )
}
