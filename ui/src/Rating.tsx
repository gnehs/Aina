import './base.css'
import './Field.css'
import './Rating.css'
import { useContext, useId } from 'react'
import { Control, InField } from './control'
import { Star } from './glyphs'
import { useSaved } from './saved'
import { text } from './text'
import type { RatingProps } from './types'

const t = text.rating

export function Rating({ onSave, ...rest }: RatingProps) {
  return onSave && !rest.readOnly ? <Saving {...rest} onSave={onSave} /> : <Stars {...rest} />
}

function Saving({ value, onSave, onChange, ...rest }: RatingProps & Required<Pick<RatingProps, 'onSave'>>) {
  const { shown, problem, ask } = useSaved(value ?? 0, onSave)
  return (
    <Stars
      {...rest}
      value={Number(shown)}
      problem={problem}
      onChange={(n) => {
        onChange?.(n)
        ask(String(n), n, false)
      }}
    />
  )
}

type StarsProps = Omit<RatingProps, 'onSave'> & { problem?: string | null }

function Stars({ label, value, defaultValue, onChange, name, max = 5, readOnly, required, problem }: StarsProps) {
  const own = useId()
  const inField = useContext(InField)
  const stars = Array.from({ length: max }, (_, i) => i + 1)

  if (readOnly) {
    const given = Math.round((value ?? defaultValue ?? 0) * 10) / 10
    const shown = (
      <span className="aina-stars" role="img" aria-label={given ? t.outOf(String(given), max) : t.none}>
        {stars.map((n) => {
          const part = Math.min(Math.max(given - n + 1, 0), 1)
          return (
            <span key={n} className="aina-star" aria-hidden="true">
              <Star />
              {part ? (
                <span className="aina-star-part" style={{ clipPath: `inset(0 ${(1 - part) * 100}% 0 0)` }}>
                  <Star />
                </span>
              ) : null}
            </span>
          )
        })}
        {name ? <input type="hidden" name={name} value={given} /> : null}
      </span>
    )
    if (!inField && !label) return <span className="aina-rating">{shown}</span>
    return (
      <Control>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot take a Field's label */}
        <div className="aina-rating" role="group" aria-label={inField ? undefined : label}>
          {shown}
        </div>
      </Control>
    )
  }

  // An average given to one that can be pressed still lights its nearest star.
  const chosen = value === undefined ? undefined : Math.round(Number(value))
  const radio = (n: number) => (
    <input
      type="radio"
      className="aina-rating-input"
      name={name ?? own}
      value={n}
      required={required}
      checked={chosen === undefined ? undefined : chosen === n}
      defaultChecked={value === undefined ? (defaultValue ?? 0) === n : undefined}
      onChange={() => onChange?.(n)}
    />
  )
  const group = (
    <div
      className="aina-rating"
      role="radiogroup"
      aria-labelledby={!inField && label ? `${own}-label` : undefined}
      aria-required={required || undefined}
    >
      <span className="aina-stars">
        {stars.map((n) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: radio() is the input
          <label key={n} className="aina-star">
            {radio(n)}
            <Star />
            <span className="aina-sr">{t.stars(n)}</span>
          </label>
        ))}
      </span>
      {/* The way back to 0. A required rating has none, so the browser asks for a star. */}
      {required ? null : (
        // biome-ignore lint/a11y/noLabelWithoutControl: radio() is the input
        <label className="aina-rating-none">
          {radio(0)}
          <span data-when="none">{t.none}</span>
          <span data-when="some">{text.date.clear}</span>
        </label>
      )}
      {problem ? (
        <span className="aina-error" role="alert">
          {problem}
        </span>
      ) : null}
    </div>
  )
  if (inField || !label) return <Control>{group}</Control>
  return (
    <div className="aina-field">
      <span className="aina-label" id={`${own}-label`}>
        {label}
      </span>
      {group}
    </div>
  )
}
