import { Popover, PopoverContent, PopoverTitle } from "@ui-sdk/react/popover"
import { useState } from "react"
import type { NodeId } from "../domain"
import { t } from "../i18n/zh-TW"
import { workspace } from "../state/workspace"
import { emojiPicker } from "./overlays"

const EMOJI = [
  "📄", "📝", "📊", "🗓️", "🗃️", "📈", "📉", "🧩", "🪟", "🗺️",
  "📌", "💡", "✅", "📦", "🧾", "💰", "🏠", "✈️", "🌸", "🏕️",
  "🍳", "🎒", "📷", "🎵", "📚", "🧪", "🔧", "🧠", "❤️", "⭐",
]

export function EmojiPicker() {
  const [custom, setCustom] = useState("")
  const pick = (id: NodeId | undefined, emoji: string) => {
    if (!id || !emoji.trim()) return
    void workspace.setEmoji(id, emoji.trim())
    setCustom("")
    emojiPicker.close()
  }

  return (
    <Popover controller={emojiPicker}>
      <PopoverContent<{ id: NodeId }> className="popover emoji-picker" side="bottom" align="start" sideOffset={6}>
        {(state) => (
          <>
            <PopoverTitle className="popover-title">{t.emoji.label}</PopoverTitle>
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
                pick(state.payload?.id, custom)
              }}
            >
              <label className="field-label" htmlFor="emoji-custom">
                {t.emoji.custom}
              </label>
              <div className="field-row">
                <input
                  id="emoji-custom"
                  className="input"
                  value={custom}
                  maxLength={8}
                  placeholder={t.emoji.customPlaceholder}
                  onChange={(ev) => setCustom(ev.target.value)}
                />
                <button type="submit" className="button" disabled={!custom.trim()}>
                  {t.emoji.apply}
                </button>
              </div>
            </form>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
