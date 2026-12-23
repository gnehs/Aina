import './parts.css'
import { type ReactNode, useId, useState } from 'react'

type Named = {
  title: ReactNode
  hint?: ReactNode
}

/** What a control needs to be tied to the words on its left. Spread it on the control. */
type Tied = { id: string; 'aria-describedby': string | undefined }

/** One setting: its name and what it does on the left, the control on the right. */
export function SettingRow({ title, hint, children }: Named & { children: (tied: Tied) => ReactNode }) {
  const id = useId()
  const about = `${id}-about`
  return (
    <div className="setting-row">
      <div className="setting-words">
        <label htmlFor={id}>{title}</label>
        {hint ? <p id={about}>{hint}</p> : null}
      </div>
      {children({ id, 'aria-describedby': hint ? about : undefined })}
    </div>
  )
}

/** A setting that is on or off and counts at once. */
export function SwitchRow({
  checked,
  onChange,
  disabled,
  ...named
}: Named & {
  checked: boolean
  /** A switch goes over when it is pressed. Return the promise of the change, and it stays there until that is settled. */
  onChange: (on: boolean) => unknown
  disabled?: boolean
}) {
  const [going, setGoing] = useState<boolean | null>(null)
  const change = async (on: boolean) => {
    if (going !== null) return
    setGoing(on)
    try {
      await onChange(on)
    } finally {
      setGoing(null)
    }
  }
  return (
    <SettingRow {...named}>
      {(tied) => (
        <input
          {...tied}
          type="checkbox"
          // biome-ignore lint/a11y/useAriaPropsForRole: a checkbox says itself whether it is checked
          role="switch"
          className="aina-switch"
          checked={going ?? checked}
          // The one being changed keeps the focus, where whoever set it aside means the others.
          disabled={disabled && going === null}
          onChange={(e) => void change(e.currentTarget.checked)}
        />
      )}
    </SettingRow>
  )
}
