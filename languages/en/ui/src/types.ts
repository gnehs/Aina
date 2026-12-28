/**
 * What @aina/ui offers, as types with nothing but React imported: this file is also the declaration file
 * each repo gets, and its comments are the catalog agents read (read_skill's app-ui, server/src/apps/ui-guide.ts). index.ts
 * implements `Ui`, and compiles only while the components take what is written here.
 *
 * In `Ui`, the first sentence says what a component is for and `@example` is one line that works. The one line
 * above `Ui` is about all of them, and heads the catalog.
 */
import type { ComponentProps, ReactElement, ReactNode } from 'react'

/** Colors for categories: the same names as look.color in aina.json. */
export type ColorName =
  'red' | 'orange' | 'amber' | 'olive' | 'green' | 'teal' | 'sky' | 'blue' | 'indigo' | 'purple' | 'pink' | 'gray'

/** The tone. The default is neutral. */
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

type ButtonVariant = 'default' | 'primary' | 'subtle' | 'ghost'
/**
 * One fixed look. `on ? 'primary' : 'subtle'` is a button made into a tab or a filter, and the compiler answers it
 * with what to use. The whole of ButtonVariant passes: a component of your own that hands its props on.
 */
type OneVariant<V extends ButtonVariant, All extends ButtonVariant = V> = [ButtonVariant] extends [All]
  ? V
  : V extends unknown
    ? [All] extends [V]
      ? V
      : 'Don’t use the look of a Button to show what is selected. To switch, use SegmentedControl. To filter, use FilterBar. To pick a date, use DateBar. If you only want another look, write two Buttons'
    : never
type Fixed<Props, V extends ButtonVariant> = Omit<Props, 'variant'> & { variant?: OneVariant<V> }

type ButtonLook = {
  /**
   * Use primary once per screen. subtle and ghost are for less important actions. variant can’t depend on a condition:
   * to switch, use SegmentedControl. To filter, use FilterBar. To pick a date, use DateBar.
   */
  variant?: ButtonVariant
  /** For actions such as deleting. Makes the text red. Only the last button of ConfirmDialog has a red background. */
  danger?: boolean
  small?: boolean
  /** As wide as its container. Often used for the main action on phones. */
  wide?: boolean
}
export type ButtonProps = ComponentProps<'button'> &
  ButtonLook & {
    /**
     * Work is going on: shows a spinner, ignores more presses, and keeps its focus and width. Change the text too,
     * such as “Saving”.
     */
    busy?: boolean
  }
export type ButtonLinkProps = ComponentProps<'a'> & ButtonLook
export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> & {
  /** The name a screen reader says. Always required, such as “Delete lunch”. */
  label: string
  small?: boolean
}

export type FormProps = Omit<ComponentProps<'form'>, 'onSubmit' | 'action'> & {
  /** You don’t need to call preventDefault. If you return a Promise, submitting again does nothing until it’s done. */
  onSubmit: (data: FormData, form: HTMLFormElement) => unknown
}
export type FieldProps = {
  label: ReactNode
  /** A note below the field. */
  hint?: ReactNode
  /**
   * When it has contents, the field is marked as wrong and this is shown. Without it, a field that fails a condition
   * such as required explains itself on submit.
   */
  error?: ReactNode
  /** One Input, Textarea, Select or DateInput. The label, hint and error are connected to it automatically. */
  children: ReactNode
}
/**
 * The native input: value, defaultValue, onChange, name, required and type all work the same. For dates, use
 * DateInput. With autoComplete="off", most password managers don’t fill it either.
 */
export type InputProps = ComponentProps<'input'>
export type TextareaProps = ComponentProps<'textarea'>
/** The native select. Put <option> inside. */
export type SelectProps = ComponentProps<'select'>
/**
 * The value is 2026-04-01, or 2026-04-01T09:30 with time, the same as dates in @aina/sdk. It’s an empty string when nothing
 * is chosen. People can type in it. With a mouse, the button on the right of the field (or Alt+Down) opens Aina’s calendar.
 * Touch devices use their own date picker.
 * value, defaultValue, onChange, name, required, min, max, disabled and ref all work as on the native input.
 */
export type DateInputProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** Choose a time as well. */
  time?: boolean
}
/**
 * The native checkbox: checked, defaultChecked, onChange (e.currentTarget.checked). Only the look is Aina’s.
 * The partly checked state is a DOM property. Set box.indeterminate = true with a ref. aria-invalid="true" marks it as wrong.
 */
export type CheckboxProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** The text next to it. */
  children: ReactNode
  hint?: ReactNode
}
export type RadioGroupProps<Value extends string> = {
  label: ReactNode
  options: readonly { value: Value; label: ReactNode; hint?: ReactNode }[]
  /** If you give this, you control it, so you also need onChange. */
  value?: Value
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** The name for reading the value in a Form. */
  name?: string
}
export type FileDropProps = {
  /** Called once after files are chosen or dropped, with only the files that were accepted. */
  onFiles: (files: File[]) => void
  /** Such as 'image/*' or ['.csv', '.xlsx']. Other files are refused, with a message below. */
  accept?: string | string[]
  multiple?: boolean
  disabled?: boolean
  /** The default is “Drop a file here”. */
  children?: ReactNode
}

type Opening = {
  /** The button that opens it: one Button or IconButton. */
  trigger?: ReactElement
  /** To control it yourself, give open and onOpenChange, without trigger. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}
export type DialogProps = Opening & {
  title: ReactNode
  description?: ReactNode
  /** 760px. The default is 560px. On phones it’s always a panel that comes up from the bottom. */
  wide?: boolean
  /** The contents. End with one <Inline end> that holds DialogClose and the main button. */
  children: ReactNode
  /** Called when the closing animation is over. Use it to clear the form. */
  onClosed?: () => void
}
export type ConfirmDialogProps = Opening & {
  /** A question, such as “Delete ‘Lunch’?” */
  title: ReactNode
  /** What will happen, and whether it can be undone. */
  description?: ReactNode
  /** The button names the action, such as “Delete”. Don’t write “OK”. */
  confirm: string
  danger?: boolean
  onConfirm: () => void
}
export type MenuProps = {
  trigger: ReactElement
  /** MenuItem, MenuLabel, MenuSeparator. */
  children: ReactNode
}
export type MenuItemProps = {
  onSelect: () => void
  /** Put an icon before the text: <MenuItem onSelect={…}><Pencil />Rename</MenuItem> */
  children: ReactNode
  danger?: boolean
  disabled?: boolean
}
export type PopoverProps = Opening & {
  title?: ReactNode
  children: ReactNode
}
export type ToastOptions = {
  type?: 'success' | 'warning' | 'error'
  description?: string
  /** Such as { label: 'Undo', onAction: () => … }. */
  action?: { label: string; onAction: () => void }
}

export type TabsProps<Value extends string> = {
  /** The name a screen reader says, such as “View”. */
  label: string
  items: readonly { value: Value; label: ReactNode; content: ReactNode }[]
  value?: Value
  /** The default is the first one. */
  defaultValue?: Value
  onChange?: (value: Value) => void
}
/** One option of a filter. If you give only a string, it’s both the value and the text. color puts a dot before the text, in the color of that category’s Tile in the list. */
export type FilterOption<Value extends string> =
  Value | { value: Value; label?: ReactNode; count?: number; color?: ColorName }
export type FilterBarProps<Value extends string> = {
  /** The name a screen reader says, such as “Category”. */
  label: string
} & (
  | { options: readonly FilterOption<Value>[]; data?: never; column?: never }
  /** The options and counts come from this column of the data. data takes the same as charts do. */
  | { data: ChartData; column: string; options?: never }
) &
  (
    | { multiple?: false; value: Value | null; onChange: (value: Value | null) => void }
    | { multiple: true; value: readonly Value[]; onChange: (value: Value[]) => void }
  )
export type DateBarProps = {
  /** The name a screen reader says, such as “Date”. */
  label: string
  /**
   * Strings such as 2026-04-01. Give the date column of every row as it is: any order, repeated or empty. Every day
   * from the first to the last is shown.
   */
  dates: readonly unknown[]
  /**
   * The chosen day. If it’s an empty string or not in the list, DateBar picks today (or the first day if today isn’t
   * there) and calls onChange.
   */
  value: string
  onChange: (date: string) => void
}
export type Column<Item> = {
  /** For a column of buttons, write “Actions”. Put it last, with small Buttons whose aria-label names the row. */
  label: string
  cell: (item: Item) => ReactNode
  /** Aligns to the right, so numbers line up. */
  number?: boolean
}
export type TableProps<Item> = {
  /** The name a screen reader says, such as “Expenses”. */
  label: string
  /**
   * The first column names the row. If each row is a person, put an Avatar before the name. On phones, each row
   * takes two lines.
   */
  columns: readonly Column<Item>[]
  rows: readonly Item[]
  rowKey: (item: Item) => string
  /** Shown when there are no rows. Usually an EmptyState. */
  empty?: ReactNode
  /** What happens when a row is pressed, usually opening a Detail. The whole row is pressed, so no button in the first column. */
  onRowClick?: (item: Item) => void
  /** The rowKey of the row being looked at. */
  current?: string | null
  /** The name of its group, such as a date. Neighbours with the same name form a group, so sort the rows first. */
  group?: (item: Item) => string
  /** Text to the right of the group’s name, such as a subtotal. */
  groupTotal?: (items: readonly Item[]) => ReactNode
}
export type ListProps = {
  /** The name a screen reader says. */
  label: string
  /** ListItem. */
  children: ReactNode
}
export type ListItemProps = {
  title: ReactNode
  /**
   * Small text below the title, for one or two short things. Don’t string several items together here (such as the
   * items of an order). See DetailList.
   */
  meta?: ReactNode
  /**
   * Give one to every row, so the list is easy to scan: a Tile (categories), an Avatar (people), an Image (films,
   * products) or an AinaIcon.
   */
  icon?: ReactNode
  /** A large number or short word at the end, such as formatNumber(45, 'money'). Use it instead of meta for any number people compare or look for. */
  value?: ReactNode
  /** On the right: buttons, a Badge, a Menu, or a NumberStepper that saves on change. */
  actions?: ReactNode
  /** What happens when the row is pressed. Usually it opens a Detail. */
  onClick?: () => void
  /** The row that is open now. */
  current?: boolean
}
export type TileProps = {
  /** Always use the same color for the same category. */
  color: ColorName
  /** One letter or character, or an AinaIcon. */
  children: ReactNode
}
export type TimelineProps = {
  /** The name a screen reader says. */
  label: string
  /** TimelineItem, directly inside. They’re shown in the order you give. */
  children: ReactNode
  /**
   * What time it is, such as '10:20': what has passed turns pale and what is on now is marked. Only for stops of one
   * day, and only when that day is today.
   */
  now?: string
}
export type TimelineItemProps = {
  /**
   * 09:30, 2026-04-01 or 2026-04-01T09:30. Give the value of the date column as it is. A date alone shows the day
   * and weekday in large text. Any other text is shown unchanged.
   */
  time?: ReactNode
  /**
   * Until when, such as '10:30'. If it runs past midnight, give the time on the next day. It is written as small text,
   * “until 10:30”, so don’t repeat it in meta. With the looks story and poster, the line is drawn to scale.
   */
  until?: string
  title: ReactNode
  meta?: ReactNode
  /** An AinaIcon, or the Image of a work. */
  icon?: ReactNode
  actions?: ReactNode
  /** What happens when the title is pressed. */
  onClick?: () => void
  children?: ReactNode
}
export type CardProps = {
  title?: ReactNode
  meta?: ReactNode
  /**
   * A block of the main color, for the one thing this screen is about. At most one per screen, and none if nothing stands
   * out. The text, lines, buttons and charts inside change color by themselves.
   */
  main?: boolean
  icon?: ReactNode
  /** Any component, laid out from top to bottom: Stat, Divider, DetailList, Grid, a chart, Button. But not another Card. */
  children?: ReactNode
  /** Makes the whole card a button. Then don’t put other buttons inside. */
  onClick?: () => void
}
export type BadgeProps = { tone?: Tone; children: ReactNode }

export type ImageProps = Omit<ComponentProps<'img'>, 'src' | 'alt'> & {
  /** The image URL. If it’s missing or can’t be loaded, a placeholder is shown. */
  src?: string | null
  /** What the image shows. Use an empty string if it’s only decoration. */
  alt: string
  /** Width to height. The default is 4/3. What doesn’t fit is cropped. */
  ratio?: string
}
export type GalleryImage = { src: string; alt?: string; caption?: ReactNode }
export type GalleryProps = {
  /** The name a screen reader says, such as “Trip photos”. */
  label: string
  /** URLs, or images with a caption. */
  images: readonly (string | GalleryImage)[]
  /** Shown when there are no images. */
  empty?: ReactNode
}
export type LoadingProps = {
  /**
   * Gray blocks in the shape of the contents: a list (default), cards, stat cards or some text. spinner is a spinner
   * with text, for work that starts when something is pressed.
   */
  of?: 'list' | 'cards' | 'stats' | 'text' | 'spinner'
  /** How many blocks. The default is 3. */
  count?: number
  children?: ReactNode
}

/**
 * number is 12,345. money is NT$12,345, always New Taiwan dollars. percent is 45% (the value is 45). For anything
 * else, give a function: (n) => `$${n.toLocaleString('en')}` or (n) => `${n} km`.
 */
export type NumberFormat = 'number' | 'money' | 'percent' | ((value: number) => string)
export type GridProps = {
  /**
   * small (default) is for Stat and small cards. large is for charts, or for two Sections side by side, whose headings and
   * blocks then line up. split is for two things, the left one narrow: a Stat and a chart, or an Image and a Stack. It
   * wraps when there isn’t enough room. On phones it’s one column.
   */
  size?: 'small' | 'large' | 'split'
  /**
   * How many columns on phones. The default is one. Use 2 for short numbers (Stat), small cards, and a split with a picture
   * beside text. Use 3 for small upright pictures such as posters and covers, or for three very short Stats. Not for charts
   * or long contents.
   */
  phoneColumns?: 2 | 3
  children: ReactNode
}
export type StatProps = {
  label: string
  /** The one number this screen is about, in the largest size. One per screen. It only sets the size: for the main color, put it in a Card with main. */
  main?: boolean
  /**
   * A number, or short text that isn’t counted: a time such as '18:00', or a name. Write '18:00 Dinner' as one: the number
   * is large and the words after it a size smaller, so they read as one thing. null and undefined are shown as “—”. Use
   * them while loading or when there is no value.
   */
  value: number | string | null | undefined
  format?: NumberFormat
  /** How much more or less than before, in the same format. */
  change?: number
  /** What it’s compared with, such as “vs last month”. */
  changeLabel?: string
  /** Whether more is good (up) or bad (down). This sets the color. For expenses, use down. */
  better?: 'up' | 'down'
  /** Small text below. */
  meta?: ReactNode
}
export type ProgressProps = {
  label: string
  /** From 0 to 100. Over 100 is marked as over. null means nobody knows yet how long it will take. */
  value: number | null
  /** The text on the right, such as “$8,200 / $10,000”. The default is the percentage. */
  detail?: ReactNode
}
/**
 * Data for a chart. Give the result of a query as it is, without converting it:
 * data from useRows, what query() or sql() returns, or your own [{ Category: 'Food', Amount: 1200 }]. null and undefined
 * mean it’s still loading.
 */
export type ChartData =
  | {
      readonly columns: readonly (string | { readonly name: string })[]
      readonly rows: readonly (readonly unknown[] | { readonly cells: { readonly [column: string]: unknown } })[]
      readonly total?: number
    }
  | readonly { readonly [column: string]: unknown }[]
  | null
  | undefined
export type ChartProps = {
  /** The title of the chart, such as “Expenses by category”. */
  title: string
  data: ChartData
  /** The name of the column with categories or times. Rows with the same value are added up. */
  x: string
  /** The name of the number column. Give an array for several series: at most 6, all in the same unit. */
  y: string | readonly string[]
  format?: NumberFormat
  /** The text when there is no data. */
  empty?: ReactNode
}
export type BarChartProps = ChartProps & {
  /** The x of the bar to look at, such as '2026-12' or 'Food'. The others turn pale. Only with one series. */
  main?: string
  /**
   * What happens when a bar is pressed. It gets the bar’s x, which you usually keep and give to main. Without it, bars
   * can’t be pressed. When x is a date and there are too many bars to fit, they’re added up by month and it gets
   * '2026-12'.
   */
  onPick?: (x: string) => void
}
export type BreakdownProps = {
  /** What screen readers say, such as “This year’s money”. For a large number people can see, put a Stat before it. */
  label: string
  /**
   * The parts that make up the whole, in the order to show them. value is 0 or more. Without color they differ in shade.
   * With it, a part has the same color as the Tile of that category.
   */
  parts: readonly { label: string; value: number; color?: ColorName }[]
  /** The label of the part to look at, such as “Left”. It is bold, and in the main color if it has no color. */
  main?: string
  format?: NumberFormat
}

export type NoticeProps = {
  tone?: Tone
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
}
export type EmptyStateProps = {
  /** One sentence, such as “No expenses yet”. */
  title: ReactNode
  /** What the person can do next. */
  children?: ReactNode
  action?: ReactNode
}

export type PageProps = {
  title: ReactNode
  description?: ReactNode
  /** Buttons to the right of the title. */
  actions?: ReactNode
  /** One Nav. It’s on the left on wide screens and a row at the top on phones. */
  nav?: ReactNode
  /** The page before. Only for second-level pages. */
  back?: { label: string; onClick: () => void }
  /**
   * The main picture, one Image or svg, for decoration. Shown only when look is story or poster. A poster without one
   * shows the app’s icon.
   */
  cover?: ReactNode
  /**
   * narrow is 760px (default, for text and forms), wide is 1120px (for tables, cards and dashboards), full is the
   * whole width.
   */
  width?: 'narrow' | 'wide' | 'full'
  children: ReactNode
}
export type AsideProps = {
  /** Section and Detail. Beside the rest on a wide screen with the look tool or story. Elsewhere it stays where you write it. */
  children: ReactNode
}
/** Only while an item is picked. Beside the list, or a dialog when there is no room or the look is poster. */
export type DetailProps = {
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  children: ReactNode
}
export type SectionProps = { actions?: ReactNode; children: ReactNode } & (
  | { title: ReactNode; date?: never }
  /**
   * 2026-12-27: the day and weekday in large text on the left, with the month if it isn’t this one. For records with
   * dates, use one Section per day with that day’s List inside.
   */
  | { date: string; title?: never }
)
export type NavProps = {
  /** The name a screen reader says. It’s also shown above the sidebar. */
  label: string
  /** NavItem. */
  children: ReactNode
}
export type NavItemProps = {
  /** This is the current page. */
  current?: boolean
  onClick: () => void
  children: ReactNode
}
export type InlineProps = ComponentProps<'div'> & {
  /** Aligns to the right. For the buttons of a dialog or form. */
  end?: boolean
}

export type AinaIconProps = Omit<ComponentProps<'svg'>, 'name' | 'children'> & {
  /**
   * The same names as Aina’s project icons, such as map-point. Write it as a plain string. If it’s wrong, the build
   * lists similar ones.
   */
  name: string
  /** The name a screen reader says, when the icon means something and has no text next to it. */
  label?: string
}

/** The components’ own words, dates and numbers are in Traditional Chinese by default. If the app is in English, make this the first line of its code: document.documentElement.lang = 'en' (or 'ja', 'zh-CN'). format="money" is always New Taiwan dollars. For US dollars, use format={(n) => `$${n.toLocaleString('en')}`}. */
export interface Ui {
  /** The frame of a page: title, buttons on the right, sidebar and contents. Use it as the outermost component of every app.
   * @example <Page title="Expenses" actions={<Button variant="primary">Add</Button>}>…</Page> */
  Page(props: PageProps): ReactElement
  /** A part of a page, with a small title. For records with dates, give date.
   * @example <Section date="2026-12-27">…</Section> */
  Section(props: SectionProps): ReactElement
  /** What goes beside the main content. Directly in Page, one a page.
   * @example <Aside><Section title="To buy">…</Section></Aside> */
  Aside(props: AsideProps): ReactElement
  /** The details of the item picked, inside Aside.
   * @example <Detail title="Lunch" onClose={() => {}}>…</Detail> */
  Detail(props: DetailProps): ReactElement
  /** A sidebar for switching pages. Goes in nav of Page, with NavItem inside.
   * @example <Nav label="Plans"><NavItem current onClick={() => {}}><CalendarDays />All</NavItem></Nav> */
  Nav(props: NavProps): ReactElement
  NavItem(props: NavItemProps): ReactElement
  /** Side by side, and wraps when there isn’t enough room. For toolbars and rows of buttons. end aligns to the right.
   * @example <Inline><Input type="search" aria-label="Search" /><Button>Export</Button></Inline> */
  Inline(props: InlineProps): ReactElement
  /** Top to bottom, with space between items.
   * @example <Stack><Notice>…</Notice><Card title="Total">…</Card></Stack> */
  Stack(props: ComponentProps<'div'>): ReactElement
  /** A grid, one column on phones. Takes Stat, Card and charts. For cards with short numbers, set phoneColumns, or they won’t be side by side on phones.
   * @example <Grid phoneColumns={2}><Stat label="Days" value={4} /></Grid> */
  Grid(props: GridProps): ReactElement

  /** A solid icon that stands for a thing: a category, a place, a row in a list. For buttons and actions, use lucide-react.
   * @example <AinaIcon name="map-point" /> */
  AinaIcon(props: AinaIconProps): ReactElement | null
  /** A button. Put an icon right before the text.
   * @example <Button variant="primary" onClick={() => {}}><Plus />Add</Button> */
  Button<V extends ButtonVariant = 'default'>(props: Fixed<ButtonProps, V>): ReactElement
  /** A link that looks like a button, for downloading a file or opening another page.
   * @example <ButtonLink href={fileUrl(file, { download: true })}><Download />Download</ButtonLink> */
  ButtonLink<V extends ButtonVariant = 'default'>(props: Fixed<ButtonLinkProps, V>): ReactElement
  /** A button with only an icon. label is what a screen reader says.
   * @example <IconButton label="Delete lunch" onClick={() => {}}><Trash2 /></IconButton> */
  IconButton(props: IconButtonProps): ReactElement

  /** A form that gives you the FormData. The submit button needs type="submit".
   * @example <Form onSubmit={(data, form) => { console.log(data.get('name')); form.reset() }}>…</Form> */
  Form(props: FormProps): ReactElement
  /** The label, hint and error of a field. Wrap it around any of the inputs below.
   * @example <Field label="Name" hint="Shown to other people"><Input name="name" required /></Field> */
  Field(props: FieldProps): ReactElement
  /** One line of text. Works like the native input.
   * @example <Input type="number" name="amount" min={0} /> */
  Input(props: InputProps): ReactElement
  /** Several lines of text. Grows with its contents.
   * @example <Textarea name="note" rows={3} /> */
  Textarea(props: TextareaProps): ReactElement
  /** A drop-down menu, with option inside.
   * @example <Select name="kind"><option>Food</option><option>Transport</option></Select> */
  Select(props: SelectProps): ReactElement
  /** One day. The value is 2026-04-01. time adds a time. For a start and an end date, use DateRangeInput.
   * @example <DateInput name="date" defaultValue="2026-04-01" /> */
  DateInput(props: DateInputProps): ReactElement
  /** A checkbox with text next to it.
   * @example <Checkbox name="paid">Paid</Checkbox> */
  Checkbox(props: CheckboxProps): ReactElement
  /** A switch, for settings such as “On” or “Allow” that take effect at once. The text is on the right. If it’s submitted with a form, use Checkbox.
   * @example <Switch defaultChecked onChange={(e) => console.log(e.currentTarget.checked)}>Remind me every day</Switch> */
  Switch(props: CheckboxProps): ReactElement
  /** Choose one of two to five, all visible. For more, use Select.
   * @example <RadioGroup label="How to split" name="split" defaultValue="even" options={[{ value: 'even', label: 'Evenly' }, { value: 'one', label: 'One person pays' }]} /> */
  RadioGroup<Value extends string>(props: RadioGroupProps<Value>): ReactElement
  /** Choose files, drop them here or paste them.
   * @example <FileDrop accept=".csv" onFiles={([file]) => console.log(file?.name)} /> */
  FileDrop(props: FileDropProps): ReactElement

  /** A dialog, for things that need attention, such as adding or editing. It already has a close button at the top right.
   * @example <Dialog trigger={<Button>Add</Button>} title="Add an expense">…<Inline end><DialogClose>Cancel</DialogClose></Inline></Dialog> */
  Dialog(props: DialogProps): ReactElement
  DialogClose(props: ButtonProps): ReactElement
  /** Asks once more before doing something. Use this instead of the browser’s confirm(), which doesn’t work in apps.
   * @example <ConfirmDialog trigger={<Button danger>Delete</Button>} title="Delete “Lunch”?" confirm="Delete" danger onConfirm={() => {}} /> */
  ConfirmDialog(props: ConfirmDialogProps): ReactElement
  /** A menu that a button opens, with MenuItem, MenuLabel and MenuSeparator inside.
   * @example <Menu trigger={<IconButton label="More"><Ellipsis /></IconButton>}><MenuItem onSelect={() => {}}><Pencil />Edit</MenuItem></Menu> */
  Menu(props: MenuProps): ReactElement
  MenuItem(props: MenuItemProps): ReactElement
  MenuLabel(props: { children: ReactNode }): ReactElement
  MenuSeparator(): ReactElement
  /** A small panel next to a button, for filters and extra information.
   * @example <Popover trigger={<Button>Filter</Button>} title="Filter">…</Popover> */
  Popover(props: PopoverProps): ReactElement
  /** A short message after something is done. It disappears after a few seconds. Call it from anywhere, with no component to add first.
   * @example <Button onClick={() => toast('Added', { type: 'success' })}>Add</Button> */
  toast(title: string, options?: ToastOptions): void

  /** Tabs that switch the contents, not the page.
   * @example <Tabs label="View" items={[{ value: 'list', label: 'List', content: <p>…</p> }, { value: 'map', label: 'Map', content: <p>…</p> }]} /> */
  Tabs<Value extends string>(props: TabsProps<Value>): ReactElement
  /** Filters in one row that scrolls sideways. null (an empty array with multiple) means “All”. Filter the rows yourself: rows.filter((r) => !kind || r.cells['Category'] === kind).
   * @example <FilterBar label="Category" data={data} column="Category" value={null} onChange={() => {}} /> */
  FilterBar<Value extends string = string>(props: FilterBarProps<Value>): ReactElement
  /** A bar of consecutive days to choose one from. Shows the weekday above the date.
   * @example <DateBar label="Date" dates={data?.rows.map((r) => r.cells['Date']) ?? []} value="" onChange={() => {}} /> */
  DateBar(props: DateBarProps): ReactElement
  /** A table, for data people compare column by column. For anything else, use List.
   * @example <Table label="Expenses" columns={[{ label: 'Name', cell: (r) => r.cells['Name'] }]} rows={data?.rows ?? []} rowKey={(r) => r.rowId} /> */
  Table<Item>(props: TableProps<Item>): ReactElement
  /** A list, with ListItem inside. If a row holds several items, use Card with DetailList instead.
   * @example <List label="Expenses"><ListItem icon={<Tile color="orange">N</Tile>} title="Noodles" value="$860" /></List> */
  List(props: ListProps): ReactElement
  ListItem(props: ListItemProps): ReactElement
  /** A colored square for a category, for the icon of a ListItem.
   * @example <Tile color="teal">G</Tile> */
  Tile(props: TileProps): ReactElement
  /** A timeline for plans and logs, with TimelineItem inside.
   * @example <Timeline label="Plans"><TimelineItem time="09:00" title="British Museum" meta="Free entry" /></Timeline> */
  Timeline(props: TimelineProps): ReactElement
  TimelineItem(props: TimelineItemProps): ReactElement
  /** An image with a fixed ratio. Has a background while loading, and a placeholder if it can’t be loaded.
   * @example <Image src={fileUrl(file)} alt="British Museum" /> */
  Image(props: ImageProps): ReactElement
  /** A grid of images, at least two in a row on phones. Press one to see it large and move to the next. caption is the text people see below the photo.
   * @example <Gallery label="Photos" images={[{ src: fileUrl(file), alt: 'The British Museum at dusk', caption: 'British Museum' }]} /> */
  Gallery(props: GalleryProps): ReactElement
  /** A block that holds whatever you put together. For several, put them in a Grid.
   * @example <Card main><Stat main label="Up next" value="18:00 Dinner" /><Divider /></Card> */
  Card(props: CardProps): ReactElement
  /** A line between two parts of a Card. */
  Divider(): ReactElement
  /** A small label for a status or category.
   * @example <Badge tone="warning">Not confirmed</Badge> */
  Badge(props: BadgeProps): ReactElement

  /** A large number. It can also show the change from before. Goes in a Card or a Grid.
   * @example <Stat label="Total spent" value={48200} format="money" change={-3200} changeLabel="vs budget" better="down" /> */
  Stat(props: StatProps): ReactElement
  /** A progress bar. Also shows how much of a budget is used.
   * @example <Progress label="Hotels" value={82} detail="$8,200 / $10,000" /> */
  Progress(props: ProgressProps): ReactElement
  /** A bar chart, for comparing sizes. If x is a date, the bars stand side by side. If it’s a category, each bar gets its own row. Takes the result of useRows or sql as it is, and adds up rows with the same x.
   * @example <BarChart title="Expenses by category" data={data} x="Category" y="Amount" format="money" /> */
  BarChart(props: BarChartProps): ReactElement
  /** What a whole is made of: one bar in parts.
   * @example <Breakdown label="Budget" parts={[{ label: 'Hotel', value: 600 }, { label: 'Left', value: 400 }]} main="Left" format="money" /> */
  Breakdown(props: BreakdownProps): ReactElement
  /** A line chart, for changes over time. Takes data the same way as BarChart.
   * @example <LineChart title="Expenses by day" data={data} x="Date" y="Amount" format="money" /> */
  LineChart(props: ChartProps): ReactElement
  /** A number in the same format as in Stat and charts. Use it in tables.
   * @example <Badge>{formatNumber(12800, 'money')}</Badge> */
  formatNumber(value: number, format?: NumberFormat): string

  /** Information, a warning or an error that stays on the screen.
   * @example <Notice tone="danger">Can’t load the data. Try again.</Notice> */
  Notice(props: NoticeProps): ReactElement
  /** Gray blocks in the shape of the contents while they load. Only for the first load (while data is null). When you load again, keep the old contents.
   * @example <Loading of="cards" /> */
  Loading(props: LoadingProps): ReactElement
  /** When there is nothing yet, put this where the contents will be: one sentence, and a button for the first step.
   * @example <EmptyState title="No expenses yet" action={<Button><Plus />Add an expense</Button>} /> */
  EmptyState(props: EmptyStateProps): ReactElement

  /** Photos or cards to swipe through. Don’t put anything important here.
   * @example <Carousel label="Sights">…</Carousel> */
  Carousel(props: CarouselProps): ReactElement
  /** Names and values: the details and subtotals of one record. If a person or an order has several items, give each item its own row, with the total last. Don’t string them together in one line.
   * @example <Card title="Amy"><DetailList><DetailRow label="Tickets × 2">$1,000</DetailRow><DetailRow label="Total" strong>$1,000</DetailRow></DetailList></Card> */
  DetailList(props: DetailListProps): ReactElement
  DetailRow(props: DetailRowProps): ReactElement
  /** If a list has more than 50 items, show 50 and put this below. With filters, filter first and then slice, and set total to the filtered count.
   * @example <LoadMore shown={50} total={120} onLoadMore={() => {}} /> */
  LoadMore(props: LoadMoreProps): ReactElement | null
  /** A person’s picture. Works without a photo too. Wherever you list people, put it before every name: in icon of ListItem, or in the first column of a table.
   * @example <Table label="Orders" columns={[{ label: 'Who', cell: (name) => <><Avatar small name={name} /> {name}</> }]} rows={['Amy', 'Ben']} rowKey={(name) => name} /> */
  Avatar(props: AvatarProps): ReactElement
  /** Choose one of two to four. For large contents, use Tabs.
   * @example <SegmentedControl label="View" options={[{ value: 'a', label: 'Map' }]} /> */
  SegmentedControl<Value extends string>(props: SegmentedControlProps<Value>): ReactElement
  /** Type to find an option among many: for more than ten, or to choose several (multiple). Don’t lay all the options out as Checkbox.
   * @example <SearchSelect multiple aria-label="Tags" options={['Beach', 'Hiking']} value={[]} onChange={() => {}} /> */
  SearchSelect(props: SearchSelectProps): ReactElement
  /** From one day to another. The end can’t be before the start. Don’t use two DateInput fields. You can rename the start and the end.
   * @example <DateRangeInput startLabel="Check-in" endLabel="Check-out" value={{ start: '', end: '' }} onChange={({ start, end }) => console.log(start, end)} /> */
  DateRangeInput(props: DateRangeInputProps): ReactElement
  /** A quantity or number of people, with minus and plus buttons. People can also type. In a row of a list, use onSave to save each change. For amounts of money, use Input.
   * @example <NumberStepper aria-label="Number of batteries" min={0} value={12} onSave={async (n) => console.log(n)} /> */
  NumberStepper(props: NumberStepperProps): ReactElement
  /** A star rating. Outside a form, use onSave to save as soon as it’s pressed. To only show it, use readOnly.
   * @example <Rating label="Rating" value={4} onSave={async (n) => console.log(n)} /> */
  Rating(props: RatingProps): ReactElement
  /** Hides contents people rarely need until they open it.
   * @example <Collapsible title="Notes">…</Collapsible> */
  Collapsible(props: CollapsibleProps): ReactElement
  /** Shows which step someone is on. current counts from 0.
   * @example <Steps label="Progress" items={['Choose', 'Fill in']} current={1} /> */
  Steps(props: StepsProps): ReactElement
}

export type CarouselProps = {
  /** The name a screen reader says, such as “Sights”. */
  label: string
  /** Each child is one slide. */
  children: ReactNode
}
export type DetailListProps = {
  /** DetailRow. */
  children: ReactNode
}
export type DetailRowProps = {
  label: ReactNode
  /** The value. */
  children: ReactNode
  /** For a row that should stand out, such as the total. */
  strong?: boolean
}
export type LoadMoreProps = {
  /** How many are shown now. */
  shown: number
  /**
   * How many there are in all. limit of useRows is at most 500, so if there are more, give Math.min(data.total, 500)
   * and have people filter or search for the rest.
   */
  total: number
  onLoadMore: () => void
}
export type AvatarProps = {
  /** The person’s name. A screen reader says it too. */
  name: string
  /** The photo’s URL, such as fileUrl(file). If it can’t be loaded, letters of the name are shown. */
  src?: string
  small?: boolean
}
export type SegmentedControlProps<Value extends string> = {
  /** The name of this group. Not needed inside a Field. */
  label?: string
  options: readonly { value: Value; label: ReactNode }[]
  /** If you give this, you control it, so you also need onChange. */
  value?: Value
  /** The default is the first one. */
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** The name for reading the value in a Form. */
  name?: string
}
export type SearchSelectProps = {
  /** Strings, or { value, label } when the value and the text differ. */
  options: readonly (string | { value: string; label: string })[]
  /** The name for reading the value in a Form. With multiple, use data.getAll(name). */
  name?: string
  /** The text when nothing is chosen yet. */
  placeholder?: string
  required?: boolean
  disabled?: boolean
  /** Required outside a Field. */
  'aria-label'?: string
} & ( // Repeated and empty options are skipped. When you control it and nothing is chosen, give an empty string or array. With undefined, it keeps the last one.
  | { multiple?: false; value?: string; defaultValue?: string; onChange?: (value: string) => void }
  | {
      multiple: true
      value?: readonly string[]
      defaultValue?: readonly string[]
      onChange?: (value: string[]) => void
    }
)
/**
 * Both days are strings such as 2026-04-01, or empty strings when not chosen. While someone types a year, it passes
 * through very early years. Before you list every day in between, check that the year makes sense.
 */
export type DateRange = { start: string; end: string }
export type DateRangeInputProps = {
  /** The name of this group. Not needed inside a Field. */
  label?: string
  /**
   * The name of each field. The defaults are “Start” and “End”. Use the words people say, such as “Check-in” and
   * “Check-out”.
   */
  startLabel?: string
  endLabel?: string
  /** The names for reading the start and the end in a Form. */
  startName?: string
  endName?: string
  value?: DateRange
  defaultValue?: DateRange
  onChange?: (value: DateRange) => void
  min?: string
  max?: string
  required?: boolean
  disabled?: boolean
}
/**
 * The native type="number": value, defaultValue, onChange, name, min, max and step all work the same, with minus and
 * plus buttons added.
 */
export type NumberStepperProps = Omit<ComponentProps<'input'>, 'type'> & {
  /**
   * For a list where changes are saved at once: set value to the row’s current number, and return the Promise of the write
   * here. You don’t need onChange or a save button.
   * While someone keeps pressing or typing, it’s called once, after they stop. If it fails, the old number comes back and the
   * reason is shown below.
   */
  onSave?: (value: number) => Promise<unknown>
}
export type RatingProps = {
  /** The name of this group. Not needed inside a Field. */
  label?: string
  /**
   * How many stars. 0 is not rated yet (when you control it, also give 0 if there is no value). With readOnly, it can
   * have decimals.
   */
  value?: number
  defaultValue?: number
  onChange?: (value: number) => void
  /**
   * Use this outside a form. It saves as soon as a star is pressed: set value to the row’s current rating, and return
   * the Promise of the write here. If it fails, the old stars come back and the reason is shown.
   */
  onSave?: (value: number) => Promise<unknown>
  /** The name for reading the value in a Form. */
  name?: string
  /** The default is 5. */
  max?: number
  readOnly?: boolean
  required?: boolean
}
export type CollapsibleProps = {
  title: ReactNode
  /** Open from the start. */
  defaultOpen?: boolean
  children: ReactNode
}
export type StepsProps = {
  /** The name a screen reader says, such as “Booking progress”. */
  label: string
  /** The name of each step, in order. */
  items: readonly ReactNode[]
  /** Which step this is now. The first is 0. If it equals the number of steps, all of them are done. */
  current: number
}
