import { Button, ButtonLink, DetailList, DetailRow, IconButton } from '@aina/ui'
import { ArrowLeft, ChevronLeft, ChevronRight, MapPinned, Phone } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { say } from './say'
import { source } from './source'
import { type Award, prizeName, prizesIn, type Store, sum } from './stores'
import { Tag } from './Tag'
import { words } from './words'

const googleMaps = (s: Store) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([s.name, s.address || s.city].filter(Boolean).join(' '))}`

const dial = (phone: string) => `tel:${phone.split(/[#/分]/)[0]?.replace(/[^\d+]/g, '')}`

/** 一欄裡的幾道菜拆開，括號裡的分隔不算。 */
export const dishesOf = (award: Award) =>
  award.dishes
    .split(/(?:、|，|, |；|;)(?![^（(]*[）)])/)
    .map((dish) => dish.trim())
    .filter(Boolean)

function Win({ award }: { award: Award }) {
  const dishes = dishesOf(award)
  return (
    <div className="win">
      <div className="win-head">
        <Tag prize={award.prize} count={award.count} />
        {award.fresh && <b>{words.fresh}</b>}
        {award.source && (
          <a href={award.source} aria-label={say(words.listOf, { year: award.year, prize: prizeName(award.prize) })}>
            {words.seeList}
          </a>
        )}
      </div>
      {dishes.length > 0 && (
        <ul>
          {dishes.map((dish) => (
            <li key={dish}>{dish}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

type Props = {
  store: Store
  onClose: () => void
  onBefore?: (() => void) | undefined
  onAfter?: (() => void) | undefined
}

export function StoreDetail({ store, onClose, onBefore, onAfter }: Props) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  const has = prizesIn(store.awards)
  const years = [...new Set(store.awards.map((a) => a.year))]
  return (
    <article className="detail">
      <nav className="detail-bar" aria-label={words.shop}>
        <Button variant="ghost" onClick={onClose}>
          <ArrowLeft />
          {words.back}
        </Button>
        <IconButton label={words.before} disabled={!onBefore} onClick={onBefore}>
          <ChevronLeft />
        </IconButton>
        <IconButton label={words.after} disabled={!onAfter} onClick={onAfter}>
          <ChevronRight />
        </IconButton>
      </nav>
      <h2 ref={title} tabIndex={-1} data-long={[...store.name].length > 16 ? '' : undefined}>
        {store.name}
      </h2>
      <p className="detail-kind">{[store.city, store.cuisine].filter(Boolean).join('・') || words.nowhere}</p>
      <p className="score">
        {has.map((prize) => (
          <Tag key={prize} prize={prize} count={sum(store.awards, prize)} big />
        ))}
      </p>
      <div className="detail-actions">
        <ButtonLink variant="primary" href={googleMaps(store)}>
          <MapPinned />
          {words.google}
        </ButtonLink>
        {store.phone && (
          <ButtonLink href={dial(store.phone)}>
            <Phone />
            {store.phone}
          </ButtonLink>
        )}
      </div>
      <DetailList>
        <DetailRow label={words.address}>
          {store.address || (store.city === source.online ? words.onlineOnly : words.unknown)}
        </DetailRow>
        {store.otherNames && <DetailRow label={words.otherNames}>{store.otherNames}</DetailRow>}
      </DetailList>
      {store.note && (
        <p className="note">
          <span>{words.note}</span>
          {store.note}
        </p>
      )}
      <h3>{!has.includes('bib') ? words.wins : has.length > 1 ? words.winsAndListed : words.listed}</h3>
      <ol className="years">
        {years.map((year) => (
          <li key={year}>
            <span className="year">{year}</span>
            <div>
              {store.awards
                .filter((a) => a.year === year)
                .map((a) => (
                  <Win key={a.prize} award={a} />
                ))}
            </div>
          </li>
        ))}
      </ol>
    </article>
  )
}
