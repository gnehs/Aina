import { isComposing } from '@ui-sdk/core'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { useState } from 'react'
import type { NodeId } from '../domain'
import { workspace } from '../state/workspace'
import { text } from '../text'
import { emojiPicker } from './overlays'

const EMOJI = [
  '📝',
  '📊',
  '🗓️',
  '🗃️',
  '📈',
  '📉',
  '🧩',
  '🗺️',
  '📌',
  '💡',
  '✅',
  '📦',
  '🧾',
  '💰',
  '🏠',
  '✈️',
  '🌸',
  '🏕️',
  '🍳',
  '🎒',
  '📷',
  '🎵',
  '📚',
  '🧪',
  '🔧',
  '🧠',
  '❤️',
  '⭐',
  '🌱',
  '🛋️',
]

export function EmojiPicker() {
  const [custom, setCustom] = useState('')
  const pick = (id: NodeId | undefined, icon: string | null) => {
    if (!id) return
    void workspace.setIcon(id, icon)
    setCustom('')
    emojiPicker.close()
  }

  return (
    <Popover controller={emojiPicker}>
      <PopoverContent<{ id: NodeId }> className="popover emoji-picker" side="bottom" align="start" sideOffset={6}>
        {(state) => (
          <>
            <PopoverTitle className="popover-title">{text.emoji.label}</PopoverTitle>
            <div className="emoji-grid">
              {EMOJI.map((e) => (
                <button key={e} type="button" className="emoji-cell" onClick={() => pick(state.payload?.id, e)}>
                  {e}
                </button>
              ))}
            </div>
            <form
              className="emoji-custom"
              onSubmit={(ev) => {
                ev.preventDefault()
                if (custom.trim()) pick(state.payload?.id, custom.trim())
              }}
            >
              <label className="field-label" htmlFor="emoji-custom">
                {text.emoji.custom}
              </label>
              <div className="field-row">
                <input
                  id="emoji-custom"
                  className="input"
                  value={custom}
                  maxLength={8}
                  placeholder={text.emoji.customPlaceholder}
                  onChange={(ev) => setCustom(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' && isComposing(ev)) ev.preventDefault()
                  }}
                />
                <button type="submit" className="button" disabled={!custom.trim()}>
                  {text.emoji.apply}
                </button>
              </div>
            </form>
            <button type="button" className="link-button emoji-reset" onClick={() => pick(state.payload?.id, null)}>
              {text.emoji.reset}
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
