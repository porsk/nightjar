import { Icon } from './icon.tsx'

/** The journal's emoji, else the book icon, or the stack for all journals. Never alone: the name comes with it. */
export function JournalMark({ journal }: { journal: { emoji: string | null } | 'all' }) {
  if (journal === 'all') return <Icon name="stack" />
  if (journal.emoji) {
    return (
      <span className="em" aria-hidden="true">
        {journal.emoji}
      </span>
    )
  }
  return <Icon name="book" />
}
