/**
 * Choosing the history list's columns: a "Columns" button for the toolbar,
 * and a right-click menu for the column headers. Both edit the
 * `historyColumns` setting (see columns.ts), and also offer the Dates
 * setting (date and time, or relative), which the date columns follow.
 */
import { Columns3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import type { DateDisplay } from '@shared/ipc'
import { useSettingsStore } from '@/features/settings/settings-store'
import { COLUMNS, toggleColumn } from './columns'

function useColumnSelection() {
  const selected = useSettingsStore((s) => s.settings.historyColumns)
  const update = useSettingsStore((s) => s.update)
  return {
    isOn: (id: (typeof COLUMNS)[number]['id']) => selected.includes(id),
    toggle: (id: (typeof COLUMNS)[number]['id']) =>
      update({ historyColumns: toggleColumn(selected, id) }),
  }
}

/** The Dates choice, as shown in both menus. */
export const DATE_OPTIONS: { value: DateDisplay; label: string }[] = [
  { value: 'absolute', label: 'Date and time' },
  { value: 'relative', label: 'Relative (3 hours ago)' },
]

function useDateDisplay() {
  const display = useSettingsStore((s) => s.settings.dateDisplay)
  const update = useSettingsStore((s) => s.update)
  return [display, (value: string) => update({ dateDisplay: value as DateDisplay })] as const
}

/** "Columns" button with a checklist of the optional columns. */
export function ColumnsDropdown() {
  const { isOn, toggle } = useColumnSelection()
  const [dates, setDates] = useDateDisplay()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label="Columns"
          title="Choose columns"
        >
          <Columns3 />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        {COLUMNS.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            checked={isOn(column.id)}
            onCheckedChange={() => toggle(column.id)}
            // Keep the menu open so several columns can be changed at once.
            onSelect={(event) => event.preventDefault()}
            title={column.hint}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Dates</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={dates} onValueChange={setDates}>
          {DATE_OPTIONS.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              onSelect={(event) => event.preventDefault()}
            >
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Right-click menu for the column headers, with the same checklist. */
export function ColumnsContextMenu({ children }: { children: React.ReactNode }) {
  const { isOn, toggle } = useColumnSelection()
  const [dates, setDates] = useDateDisplay()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuLabel>Columns</ContextMenuLabel>
        {COLUMNS.map((column) => (
          <ContextMenuCheckboxItem
            key={column.id}
            checked={isOn(column.id)}
            onCheckedChange={() => toggle(column.id)}
            onSelect={(event) => event.preventDefault()}
            title={column.hint}
          >
            {column.label}
          </ContextMenuCheckboxItem>
        ))}
        <ContextMenuSeparator />
        <ContextMenuLabel>Dates</ContextMenuLabel>
        <ContextMenuRadioGroup value={dates} onValueChange={setDates}>
          {DATE_OPTIONS.map((option) => (
            <ContextMenuRadioItem
              key={option.value}
              value={option.value}
              onSelect={(event) => event.preventDefault()}
            >
              {option.label}
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
      </ContextMenuContent>
    </ContextMenu>
  )
}
