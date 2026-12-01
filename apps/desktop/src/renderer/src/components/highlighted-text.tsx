/**
 * Text with the parts matching a search highlighted, for search results
 * (the sidebar, the home screen). Matching rules: features/sidebar/sidebar-search.ts.
 */
import { highlightParts } from '@/features/sidebar/sidebar-search'

export function HighlightedText({ text, words }: { text: string; words?: readonly string[] }) {
  if (!words?.length) return <>{text}</>
  return (
    <>
      {highlightParts(text, words).map((part, i) =>
        part.match ? (
          <mark key={i} className="rounded-sm bg-brand/25 text-foreground">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  )
}
