/** What a month is drawn from. It knows nothing of where an item comes from. */
export type CalendarItem = {
  /** Unlike every other in the same month; not necessarily the id of a row. */
  readonly id: string
  readonly title: string
  /** As it is stored: a day, or a day and a time. No time zone. */
  readonly start: string
  /** Whether it can be dragged, or moved by key, to another day. */
  readonly movable: boolean
}
