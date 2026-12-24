import './base.css'
import './Steps.css'
import { Check } from './glyphs'
import { text } from './text'
import type { StepsProps } from './types'

export function Steps({ label, items, current }: StepsProps) {
  return (
    <div className="aina-steps">
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets */}
      <ol role="list" aria-label={label} data-many={items.length > 5 || undefined}>
        {items.map((item, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo'
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a step is its place
              key={i}
              data-state={state}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              {/* A tick or a number, so which are done does not rest on color. */}
              <span className="aina-step-mark" aria-hidden="true">
                {state === 'done' ? <Check /> : i + 1}
              </span>
              <span className="aina-step-name">{item}</span>
              <span className="aina-sr">
                {state === 'current' ? `${text.steps.at(i + 1, items.length)}，` : ''}
                {text.steps[state]}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
