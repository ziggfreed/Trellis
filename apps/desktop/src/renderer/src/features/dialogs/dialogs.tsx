/** Renders the current confirm, text or choice dialog from the dialog store. Mount once. */
import { useState } from 'react'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDialogStore, type DialogRequest } from './dialog-store'

export function Dialogs() {
  const current = useDialogStore((s) => s.current)
  const close = useDialogStore((s) => s.close)

  const cancel = () => {
    current?.resolve(null)
    close()
  }

  return (
    <Dialog open={current !== null} onOpenChange={(open) => !open && cancel()}>
      {/* `key` remounts the form for each new dialog, resetting its fields. */}
      {current && (
        <DialogForm key={current.id} request={current} onDone={close} onCancel={cancel} />
      )}
    </Dialog>
  )
}

function DialogForm({
  request,
  onDone,
  onCancel,
}: {
  request: DialogRequest
  onDone: () => void
  onCancel: () => void
}) {
  const { options } = request
  const isText = request.kind === 'text'
  const textOptions = isText ? request.options : null
  const choiceOptions = request.kind === 'choice' ? request.options : null
  const [value, setValue] = useState(
    textOptions?.initialValue ?? choiceOptions?.choices[0]?.value ?? '',
  )
  const [checked, setChecked] = useState(options.checkbox?.defaultChecked ?? false)
  const [touched, setTouched] = useState(false)

  const error = textOptions?.validate?.(value) ?? null
  const empty = isText && !textOptions!.optional && value.trim() === ''
  const canSubmit = !error && !empty

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (!canSubmit) return
    if (request.kind === 'text') request.resolve({ value, checked })
    else if (request.kind === 'choice') request.resolve(value)
    else request.resolve({ checked })
    onDone()
  }

  return (
    <DialogContent className="sm:max-w-md">
      {/* Title and buttons stay put; only the body scrolls when the text is long. */}
      <form onSubmit={submit} className="flex min-h-0 flex-col gap-4">
        <DialogHeader>
          <DialogTitle>{options.title}</DialogTitle>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {options.description && (
            <DialogDescription className="whitespace-pre-line">
              {options.description}
            </DialogDescription>
          )}

          {textOptions && (
            <div className="space-y-2">
              <Label htmlFor="dialog-input">{textOptions.label}</Label>
              {textOptions.multiline ? (
                <textarea
                  id="dialog-input"
                  autoFocus
                  rows={4}
                  value={value}
                  placeholder={textOptions.placeholder}
                  onChange={(e) => setValue(e.target.value)}
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                />
              ) : (
                <Input
                  id="dialog-input"
                  autoFocus
                  type={textOptions.secret ? 'password' : 'text'}
                  value={value}
                  placeholder={textOptions.placeholder}
                  aria-invalid={touched && error !== null}
                  onChange={(e) => {
                    setValue(e.target.value)
                    setTouched(true)
                  }}
                />
              )}
              {touched && error && <p className="text-xs text-destructive">{error}</p>}
            </div>
          )}

          {choiceOptions && (
            <div role="radiogroup" aria-label={options.title} className="space-y-2">
              {choiceOptions.choices.map((choice) => (
                <label
                  key={choice.value}
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-sm has-[:checked]:border-brand"
                >
                  <input
                    type="radio"
                    name="dialog-choice"
                    className="mt-0.5"
                    value={choice.value}
                    checked={value === choice.value}
                    onChange={() => setValue(choice.value)}
                  />
                  <span className="min-w-0">
                    <span className="block break-words">{choice.label}</span>
                    {choice.description && (
                      <span className="block text-xs text-muted-foreground">
                        {choice.description}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          )}

          {options.checkbox && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
              />
              {options.checkbox.label}
            </label>
          )}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={
              request.kind === 'confirm' && request.options.destructive ? 'destructive' : 'default'
            }
            disabled={isText && !canSubmit && touched}
            autoFocus={!isText}
          >
            {options.confirmLabel ?? 'OK'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
