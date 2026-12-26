import { AinaIcon } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from '@ui-sdk/react/autocomplete'
import type { ProjectId } from '../../domain'
import { beginEdit, type FileInfo, library } from '../../state/files'
import { text } from '../../text'
import { dataAttrs } from '../dom'

export function addTags(projectId: ProjectId, files: readonly FileInfo[], raw: string) {
  const names = raw
    .split(/[,，、]/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (names.length) library.tag(beginEdit(projectId), files, { add: names })
}

/** The tags of one or many files. One that only some of them have looks fainter; adding it gives it to all. */
export function TagEditor({
  projectId,
  files,
  known,
  readOnly,
  draft,
  onDraft: setDraft,
}: {
  projectId: ProjectId
  files: readonly FileInfo[]
  /** Every tag in the library, offered while typing. */
  known: readonly string[]
  readOnly: boolean
  /** What is typed and not added yet. Held outside, so a dialog can add it when it closes. */
  draft: string
  onDraft: (draft: string) => void
}) {
  const count = new Map<string, number>()
  for (const f of files) for (const t of f.tags) count.set(t, (count.get(t) ?? 0) + 1)
  const tags = [...count.keys()].sort()
  const suggestions = known.filter((t) => count.get(t) !== files.length)

  const add = (raw: string) => {
    setDraft('')
    addTags(projectId, files, raw)
  }

  return (
    <div className="tag-editor">
      {tags.map((t) => {
        const partial = count.get(t) !== files.length
        return (
          <span
            key={t}
            className="file-tag"
            {...dataAttrs({ 'data-partial': partial })}
            title={partial ? text.files.tagPartial : undefined}
          >
            {t}
            {readOnly ? null : (
              <button
                type="button"
                className="tag-remove"
                aria-label={text.files.tagRemove(t)}
                onClick={() => library.tag(beginEdit(projectId), files, { remove: [t] })}
              >
                <AinaIcon name="close" />
              </button>
            )}
          </span>
        )
      })}
      {readOnly ? (
        tags.length ? null : (
          <span className="muted">{text.files.tagNone}</span>
        )
      ) : (
        <Autocomplete
          openOnFocus
          value={draft}
          onValueChange={(value, details) => {
            if (details.item) add(details.item.value)
            else setDraft(value)
          }}
        >
          <AutocompleteInput
            className="tag-input"
            {...noAutofill}
            aria-label={text.files.tagAdd}
            placeholder={text.files.tagAdd}
            maxLength={200}
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || isComposing(e) || e.defaultPrevented) return
              if (e.currentTarget.getAttribute('aria-activedescendant')) return
              e.preventDefault()
              add(draft)
            }}
          />
          <AutocompleteContent className="aina-menu tag-menu">
            <AutocompleteList>
              {suggestions.map((t) => (
                <AutocompleteItem key={t} value={t} className="aina-menu-item">
                  {t}
                </AutocompleteItem>
              ))}
            </AutocompleteList>
          </AutocompleteContent>
        </Autocomplete>
      )}
    </div>
  )
}
