/**
 * What @aina/ui offers, as types with nothing but React imported: this file is also the declaration file
 * each repo gets, and its comments are the catalog agents read (read_skill's app-ui, server/src/apps/ui-guide.ts). index.ts
 * implements `Ui`, and compiles only while the components take what is written here.
 *
 * In `Ui`, the first sentence says what a component is for and `@example` is one line that works. The one line
 * above `Ui` is about all of them, and heads the catalog.
 */
import type { ComponentProps, ReactElement, ReactNode } from 'react'

/** 分類用的顏色，和 aina.json 的 look.color 是同一份名單。 */
export type ColorName =
  'red' | 'orange' | 'amber' | 'olive' | 'green' | 'teal' | 'sky' | 'blue' | 'indigo' | 'purple' | 'pink' | 'gray'

/** 語氣。預設是中性。 */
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
      : '不要用 Button 的樣式表示哪個選中：切換用 SegmentedControl，篩選用 FilterBar，選日期用 DateBar。只是換樣式就寫成兩個 Button'
    : never
type Fixed<Props, V extends ButtonVariant> = Omit<Props, 'variant'> & { variant?: OneVariant<V> }

type ButtonLook = {
  /**
   * primary 一個畫面只放一個。subtle 和 ghost 給次要的動作。不能依條件換：
   * 切換用 SegmentedControl，篩選用 FilterBar，選日期用 DateBar。
   */
  variant?: ButtonVariant
  /** 刪除這類動作，字用紅色。紅底只有 ConfirmDialog 最後那個按鈕用。 */
  danger?: boolean
  small?: boolean
  /** 和外框同寬，手機的主要動作常用。 */
  wide?: boolean
}
export type ButtonProps = ComponentProps<'button'> &
  ButtonLook & {
    /** 正在做：前面轉圈，再按沒有反應，焦點還在，不會變窄。字也換掉，例如「儲存中」。 */
    busy?: boolean
  }
export type ButtonLinkProps = ComponentProps<'a'> & ButtonLook
export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> & {
  /** 讀屏念的名稱，一定要給，例如「刪除午餐」。 */
  label: string
  small?: boolean
}

export type FormProps = Omit<ComponentProps<'form'>, 'onSubmit' | 'action'> & {
  /** 不用自己 preventDefault。回傳 Promise 時，做完之前再送出一次沒有反應。 */
  onSubmit: (data: FormData, form: HTMLFormElement) => unknown
}
export type FieldProps = {
  label: ReactNode
  /** 欄位下面的說明。 */
  hint?: ReactNode
  /** 有內容就標成錯誤並顯示。沒給時，required 這類條件沒過，送出時會自己說明。 */
  error?: ReactNode
  /** 放一個 Input、Textarea、Select 或 DateInput。標籤、說明和錯誤會自動接上。 */
  children: ReactNode
}
/** 就是原生的 input：value、defaultValue、onChange、name、required、type 都一樣。日期用 DateInput。autoComplete="off" 時，大多數密碼管理器也不會填。 */
export type InputProps = ComponentProps<'input'>
export type TextareaProps = ComponentProps<'textarea'>
/** 就是原生的 select，裡面放 <option>。 */
export type SelectProps = ComponentProps<'select'>
/**
 * 值是 2026-04-01，time 時是 2026-04-01T09:30，和 @aina/sdk 讀寫的日期一樣。沒選是空字串。
 * 可以直接打字。用滑鼠時按欄位右邊的按鈕（或 Alt+下鍵）開 Aina 的月曆；觸控裝置用系統自己的日期選單。
 * value、defaultValue、onChange、name、required、min、max、disabled、ref 都和原生的 input 一樣。
 */
export type DateInputProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** 連時間一起選。 */
  time?: boolean
}
/**
 * 就是原生的 checkbox：checked、defaultChecked、onChange（e.currentTarget.checked），外觀是 Aina 的。
 * 部分選取是 DOM 屬性，用 ref 設 box.indeterminate = true。aria-invalid="true" 會標成錯誤。
 */
export type CheckboxProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** 旁邊的字。 */
  children: ReactNode
  hint?: ReactNode
}
export type RadioGroupProps<Value extends string> = {
  label: ReactNode
  options: readonly { value: Value; label: ReactNode; hint?: ReactNode }[]
  /** 給了就由你控制，要接 onChange。 */
  value?: Value
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** 在 Form 裡取值用的名稱。 */
  name?: string
}
export type FileDropProps = {
  /** 選好或放下後呼叫一次，只含收下的檔案。 */
  onFiles: (files: File[]) => void
  /** 例如 'image/*' 或 ['.csv', '.xlsx']。不合的檔案不收，並在下面說明。 */
  accept?: string | string[]
  multiple?: boolean
  disabled?: boolean
  /** 預設「把檔案拖到這裡」。 */
  children?: ReactNode
}

type Opening = {
  /** 按了會打開的按鈕，放一個 Button 或 IconButton。 */
  trigger?: ReactElement
  /** 要自己控制開關時給 open 和 onOpenChange，不用 trigger。 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}
export type DialogProps = Opening & {
  title: ReactNode
  description?: ReactNode
  /** 760px，預設 560px。手機都是由下往上的面板。 */
  wide?: boolean
  /** 內容。最後放一個 <Inline end>，裡面是 DialogClose 和主要的按鈕。 */
  children: ReactNode
  /** 關閉的動畫結束後，用來清掉表單。 */
  onClosed?: () => void
}
export type ConfirmDialogProps = Opening & {
  /** 問句，例如「刪除『午餐』？」 */
  title: ReactNode
  /** 會發生什麼、能不能復原。 */
  description?: ReactNode
  /** 按鈕寫出動作，例如「刪除」，不要寫「確定」。 */
  confirm: string
  danger?: boolean
  onConfirm: () => void
}
export type MenuProps = {
  trigger: ReactElement
  /** MenuItem、MenuLabel、MenuSeparator。 */
  children: ReactNode
}
export type MenuItemProps = {
  onSelect: () => void
  /** 圖示放在字前面：<MenuItem onSelect={…}><Pencil />改名</MenuItem> */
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
  /** 例如 { label: '復原', onAction: () => … }。 */
  action?: { label: string; onAction: () => void }
}

export type TabsProps<Value extends string> = {
  /** 讀屏念的名稱，例如「檢視」。 */
  label: string
  items: readonly { value: Value; label: ReactNode; content: ReactNode }[]
  value?: Value
  /** 沒給時是第一個。 */
  defaultValue?: Value
  onChange?: (value: Value) => void
}
/** 一個篩選的選項。只給字串時，值和顯示的字相同。color 在字前面加一個色點，和清單上同一類的 Tile 同色。 */
export type FilterOption<Value extends string> =
  Value | { value: Value; label?: ReactNode; count?: number; color?: ColorName }
export type FilterBarProps<Value extends string> = {
  /** 讀屏念的名稱，例如「類別」。 */
  label: string
} & (
  | { options: readonly FilterOption<Value>[]; data?: never; column?: never }
  /** 選項和數量從資料的這一欄算出來。data 和圖表收的相同。 */
  | { data: ChartData; column: string; options?: never }
) &
  (
    | { multiple?: false; value: Value | null; onChange: (value: Value | null) => void }
    | { multiple: true; value: readonly Value[]; onChange: (value: Value[]) => void }
  )
export type DateBarProps = {
  /** 讀屏念的名稱，例如「日期」。 */
  label: string
  /** 2026-04-01 這種字串，直接給每一列的日期欄：順序和重複不管，空的略過。列出最早到最晚的每一天。 */
  dates: readonly unknown[]
  /** 選中的那一天。空字串或不在清單裡時，自己選今天（沒有今天就選第一天）並呼叫 onChange。 */
  value: string
  onChange: (date: string) => void
}
export type Column<Item> = {
  /** 放每一列的按鈕時寫「動作」。那一欄放最後，用小的 Button，aria-label 寫出是哪一筆。 */
  label: string
  cell: (item: Item) => ReactNode
  /** 靠右，數字對齊。 */
  number?: boolean
}
export type TableProps<Item> = {
  /** 讀屏念的名稱，例如「花費」。 */
  label: string
  /** 第一欄是每一列的名稱，一列是一個人時名字前面放 Avatar。手機上每一列變成兩行。 */
  columns: readonly Column<Item>[]
  rows: readonly Item[]
  rowKey: (item: Item) => string
  /** 沒有任何一列時顯示，通常放 EmptyState。 */
  empty?: ReactNode
  /** 按一列要做的事，通常是用 Detail 打開明細。整列都能按，第一欄裡就不要再放按鈕。 */
  onRowClick?: (item: Item) => void
  /** 正在看的那一列的 rowKey。 */
  current?: string | null
  /** 組名，例如日期。相鄰而且組名相同的列排成一組，所以先排好順序。 */
  group?: (item: Item) => string
  /** 組名右邊的字，例如小計。 */
  groupTotal?: (items: readonly Item[]) => ReactNode
}
export type ListProps = {
  /** 讀屏念的名稱。 */
  label: string
  /** ListItem。 */
  children: ReactNode
}
export type ListItemProps = {
  title: ReactNode
  /** 標題下面的小字，一兩項短的。好幾樣東西（一張單的品項）不要串在這裡，見 DetailList。 */
  meta?: ReactNode
  /** 每一列都給，才好往下掃：Tile（分類）、Avatar（人）、Image（作品、商品）或 AinaIcon。 */
  icon?: ReactNode
  /** 右邊粗而大的數字或短字，例如金額 formatNumber(45, 'money')。要比大小或找數字的清單都給，不要寫進 meta。 */
  value?: ReactNode
  /** 右邊的按鈕、Badge、Menu，或改了就存的 NumberStepper。 */
  actions?: ReactNode
  /** 按整列要做的事，通常是用 Detail 打開明細。 */
  onClick?: () => void
  /** 正在看的那一列。 */
  current?: boolean
}
export type TileProps = {
  /** 同一類一直用同一個顏色。 */
  color: ColorName
  /** 一個字，或一個 AinaIcon。 */
  children: ReactNode
}
export type TimelineProps = {
  /** 讀屏念的名稱。 */
  label: string
  /** TimelineItem，直接放，照給的順序排。 */
  children: ReactNode
  /** 現在幾點，例如 '10:20'：過去的變淡，正在做的標出來。只給同一天的行程，不是今天就不要給。 */
  now?: string
}
export type TimelineItemProps = {
  /** 09:30、2026-04-01 或 2026-04-01T09:30，直接給日期欄的值。只有日期時，日和星期用大字。其他字照原樣顯示。 */
  time?: ReactNode
  /** 到幾點，例如 '10:30'。知道要待多久才給。look 是 story 和 poster 時，線會照長短畫。 */
  until?: string
  title: ReactNode
  meta?: ReactNode
  /** AinaIcon，或作品的 Image。 */
  icon?: ReactNode
  actions?: ReactNode
  /** 按標題要做的事。 */
  onClick?: () => void
  children?: ReactNode
}
export type CardProps = {
  /** 標題上面的小字，例如「接下來」。 */
  label?: ReactNode
  title?: ReactNode
  /** 卡片上最大的字：時間、金額或數量，例如 '18:00'。 */
  value?: string
  meta?: ReactNode
  /** 這個畫面最重要的一件事，用主色底，例如接下來的行程。和 Stat 的 main 加起來，一個畫面一個。放 Image 時主角是圖：大圖在左邊，沒有底色。 */
  main?: boolean
  icon?: ReactNode
  children?: ReactNode
  /** 整張卡片可以按。裡面就不要再放按鈕。 */
  onClick?: () => void
  /** ticket 是一張票：時間和名稱在一邊，children（DetailList、按鈕）撕線隔開在另一邊。車票、入場、訂位、接下來的行程用。 */
  shape?: 'ticket'
}
export type BadgeProps = { tone?: Tone; children: ReactNode }

export type ImageProps = Omit<ComponentProps<'img'>, 'src' | 'alt'> & {
  /** 圖片網址。沒有或讀不到時顯示替代的樣子。 */
  src?: string | null
  /** 圖片裡是什麼。純裝飾給空字串。 */
  alt: string
  /** 寬比高，預設 4/3，超出的部分裁掉。 */
  ratio?: string
}
export type GalleryImage = { src: string; alt?: string; caption?: ReactNode }
export type GalleryProps = {
  /** 讀屏念的名稱，例如「旅行照片」。 */
  label: string
  /** 網址，或附說明的圖片。 */
  images: readonly (string | GalleryImage)[]
  /** 沒有任何圖片時顯示。 */
  empty?: ReactNode
}
export type LoadingProps = {
  /** 畫出內容形狀的灰塊：清單（預設）、卡片、數字卡或一段文字。spinner 是轉圈和字，給按下去才開始的事。 */
  of?: 'list' | 'cards' | 'stats' | 'text' | 'spinner'
  /** 幾塊，預設 3。 */
  count?: number
  children?: ReactNode
}

/** number 是 12,345，money 是 $12,345（一律是台幣），percent 是 45%（值就是 45）。其他單位給函式：(n) => `${n} 公里`。 */
export type NumberFormat = 'number' | 'money' | 'percent' | ((value: number) => string)
export type GridProps = {
  /** small（預設）放 Stat 和小卡片，large 放圖表。寬度不夠會自己換行，手機上是一欄。 */
  size?: 'small' | 'large'
  /** 手機上排幾欄，沒給是一欄。2 給短的小數字卡（Stat）和小卡片，3 只給海報、封面這種直的小圖。圖表和長內容不要用。 */
  phoneColumns?: 2 | 3
  children: ReactNode
}
export type StatProps = {
  label: string
  /** 這個畫面最重要的數字，用主色底，最大。和 Card 的 main 加起來，一個畫面一個。 */
  main?: boolean
  /** null 或 undefined 顯示「—」，讀取中或沒有值時用。 */
  value: number | null | undefined
  format?: NumberFormat
  /** 和之前比多了或少了多少，用同一種格式。 */
  change?: number
  /** 和什麼比，例如「比上個月」。 */
  changeLabel?: string
  /** 變多是好事還是壞事，決定顏色。花費寫 down。 */
  better?: 'up' | 'down'
  /** 下面的小字。 */
  meta?: ReactNode
}
export type ProgressProps = {
  label: string
  /** 0 到 100。超過 100 會標成超過。null 是還不知道要多久。 */
  value: number | null
  /** 右邊的字，例如「$8,200 / $10,000」。沒給時是百分比。 */
  detail?: ReactNode
}
/**
 * 圖表的資料，直接給查到的結果，不用轉換：
 * useRows 的 data、query() 或 sql() 的回傳值，或自己整理好的 [{ 類別: '餐飲', 金額: 1200 }]。null 或 undefined 是還在讀取。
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
  /** 圖的標題，例如「各類花費」。 */
  title: string
  data: ChartData
  /** 分類或時間的欄位名稱。這一欄相同的列會加總。 */
  x: string
  /** 數字的欄位名稱。給陣列就是好幾組，最多 6 組，單位要相同。 */
  y: string | readonly string[]
  format?: NumberFormat
  /** 圖要說的那個數字，大字寫在標題下面，例如 '$7,000'。有它就不用再放一張 Stat。 */
  value?: string
  /** 數字下面的小字。 */
  meta?: ReactNode
  /** 沒有資料時的字。 */
  empty?: ReactNode
}
export type BarChartProps = ChartProps & {
  /** 要看的那一條的 x，例如 '2026-12' 或 '餐飲'。其他條變淡。只有一組數字時用。 */
  main?: string
  /**
   * 按一條要做的事，拿到它的 x，通常存起來再給 main。沒給就不能按。
   * x 是日期而且一條一條放不下時會按月加總，拿到的是 '2026-12'。
   */
  onPick?: (x: string) => void
}
export type BreakdownProps = {
  /** value 是什麼，例如「今年剩下」。 */
  title: string
  /** 最重要的那個數字，大字，例如 '12.4 萬'。 */
  value: string
  meta?: ReactNode
  /** 合起來是全部的幾份，照要排的順序給。value 是 0 以上的數字，color 沒給時用深淺分。 */
  parts: readonly { label: string; value: number; color?: ColorName }[]
  /** 要看的那一份的 label，用主色，例如「剩下」。 */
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
  /** 一句話，例如「還沒有花費」。 */
  title: ReactNode
  /** 接下來可以做什麼。 */
  children?: ReactNode
  action?: ReactNode
}

export type PageProps = {
  title: ReactNode
  description?: ReactNode
  /** 標題右邊的按鈕。 */
  actions?: ReactNode
  /** 一個 Nav。寬的時候在左邊，手機上變成最上面一列。 */
  nav?: ReactNode
  /** 上一頁。第二層的畫面才給。 */
  back?: { label: string; onClick: () => void }
  /** 主圖，一個 Image 或 svg，純裝飾。look 是 story 和 poster 時才顯示，poster 沒給就用 APP 的圖示。 */
  cover?: ReactNode
  /** narrow 760px（預設，適合文字和表單）、wide 1120px（表格、卡片和儀表板）、full 整個寬度。 */
  width?: 'narrow' | 'wide' | 'full'
  children: ReactNode
}
export type AsideProps = {
  /** Section 和 Detail。look 是 tool 和 story 的寬螢幕上排在旁邊，其他接在它寫的位置。 */
  children: ReactNode
}
/** 選中一筆才放。排在清單旁邊，放不下或 look 是 poster 時是對話框。 */
export type DetailProps = {
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  /** receipt 是一張收據：店名在上面置中，品項用 DetailList，合計那一列給 strong。發票、訂單、帳單用。 */
  shape?: 'receipt'
  children: ReactNode
}
export type SectionProps = { actions?: ReactNode; children: ReactNode } & (
  | { title: ReactNode; date?: never }
  /** 2026-12-27：左邊用大字寫日和星期，不是這個月時再加上月份。有日期的紀錄一天一個，裡面放那天的 List。 */
  | { date: string; title?: never }
)
export type NavProps = {
  /** 讀屏念的名稱，也顯示在側欄上方。 */
  label: string
  /** NavItem。 */
  children: ReactNode
}
export type NavItemProps = {
  /** 現在在這一頁。 */
  current?: boolean
  onClick: () => void
  children: ReactNode
}
export type InlineProps = ComponentProps<'div'> & {
  /** 靠右，對話框和表單的按鈕用。 */
  end?: boolean
}

export type AinaIconProps = Omit<ComponentProps<'svg'>, 'name' | 'children'> & {
  /** 和 Aina 專案圖示相同的名稱，例如 map-point。直接寫字串，寫錯時建置會列出相近的。 */
  name: string
  /** 圖示自己有意思、旁邊沒有字時，讀屏念的名稱。 */
  label?: string
}

/** 元件自己的字、日期和數字是台灣繁體中文。APP 是別的語言時，程式第一行寫 document.documentElement.lang = 'en'（或 'ja'、'zh-CN'）。 */
export interface Ui {
  /** 頁面的外框：標題、右邊的按鈕、側欄和內容。每個 APP 的最外層都用它。
   * @example <Page title="花費" actions={<Button variant="primary">新增</Button>}>…</Page> */
  Page(props: PageProps): ReactElement
  /** 頁面裡的一段，有小標題。有日期的紀錄給 date。
   * @example <Section date="2026-12-27">…</Section> */
  Section(props: SectionProps): ReactElement
  /** 主要內容旁邊的東西，直接放在 Page 裡，一頁一個。
   * @example <Aside><Section title="要買的">…</Section></Aside> */
  Aside(props: AsideProps): ReactElement
  /** 選中那一筆的明細，放在 Aside 裡。
   * @example <Detail title="午餐" onClose={() => {}}>…</Detail> */
  Detail(props: DetailProps): ReactElement
  /** 切換頁面的側欄，放進 Page 的 nav，裡面是 NavItem。
   * @example <Nav label="行程"><NavItem current onClick={() => {}}><CalendarDays />全部</NavItem></Nav> */
  Nav(props: NavProps): ReactElement
  NavItem(props: NavItemProps): ReactElement
  /** 橫排，放不下會換行。工具列和一排按鈕用，end 靠右。
   * @example <Inline><Input type="search" aria-label="搜尋" /><Button>匯出</Button></Inline> */
  Inline(props: InlineProps): ReactElement
  /** 直排，每項之間留空。
   * @example <Stack><Notice>…</Notice><Card title="總計">…</Card></Stack> */
  Stack(props: ComponentProps<'div'>): ReactElement
  /** 排成格子，手機上變一欄。放 Stat、Card 和圖表。短的數字卡給 phoneColumns，手機上才會並排。
   * @example <Grid phoneColumns={2}><Stat label="天數" value={4} /></Grid> */
  Grid(props: GridProps): ReactElement

  /** 實心圖示，代表一個東西：分類、地點、清單的一列。按鈕和動作用 lucide-react。
   * @example <AinaIcon name="map-point" /> */
  AinaIcon(props: AinaIconProps): ReactElement | null
  /** 按鈕。圖示直接放在字前面。
   * @example <Button variant="primary" onClick={() => {}}><Plus />新增</Button> */
  Button<V extends ButtonVariant = 'default'>(props: Fixed<ButtonProps, V>): ReactElement
  /** 像按鈕的連結，下載檔案或打開另一頁用。
   * @example <ButtonLink href={fileUrl(file, { download: true })}><Download />下載</ButtonLink> */
  ButtonLink<V extends ButtonVariant = 'default'>(props: Fixed<ButtonLinkProps, V>): ReactElement
  /** 只有圖示的按鈕，label 給讀屏念。
   * @example <IconButton label="刪除午餐" onClick={() => {}}><Trash2 /></IconButton> */
  IconButton(props: IconButtonProps): ReactElement

  /** 表單，直接拿到 FormData。送出的按鈕要寫 type="submit"。
   * @example <Form onSubmit={(data, form) => { console.log(data.get('name')); form.reset() }}>…</Form> */
  Form(props: FormProps): ReactElement
  /** 欄位的標籤、說明和錯誤，包住下面任何一種輸入。
   * @example <Field label="名稱" hint="給人看的名稱"><Input name="name" required /></Field> */
  Field(props: FieldProps): ReactElement
  /** 單行輸入，用法和原生 input 相同。
   * @example <Input type="number" name="amount" min={0} /> */
  Input(props: InputProps): ReactElement
  /** 多行輸入，會跟著內容變高。
   * @example <Textarea name="note" rows={3} /> */
  Textarea(props: TextareaProps): ReactElement
  /** 下拉選單，裡面放 option。
   * @example <Select name="kind"><option>餐飲</option><option>交通</option></Select> */
  Select(props: SelectProps): ReactElement
  /** 一天，值是 2026-04-01。time 連時間一起選。兩天的起訖用 DateRangeInput。
   * @example <DateInput name="date" defaultValue="2026-04-01" /> */
  DateInput(props: DateInputProps): ReactElement
  /** 核取，旁邊有字。
   * @example <Checkbox name="paid">已付款</Checkbox> */
  Checkbox(props: CheckboxProps): ReactElement
  /** 開關，「開啟」「允許」這類按了馬上生效的設定用，字在右邊。和表單一起送出的用 Checkbox。
   * @example <Switch defaultChecked onChange={(e) => console.log(e.currentTarget.checked)}>每天提醒</Switch> */
  Switch(props: CheckboxProps): ReactElement
  /** 二到五個選一個，全部看得到。更多用 Select。
   * @example <RadioGroup label="分法" name="split" defaultValue="even" options={[{ value: 'even', label: '平分' }, { value: 'one', label: '一個人付' }]} /> */
  RadioGroup<Value extends string>(props: RadioGroupProps<Value>): ReactElement
  /** 選檔案，也可以拖進來或貼上。
   * @example <FileDrop accept=".csv" onFiles={([file]) => console.log(file?.name)} /> */
  FileDrop(props: FileDropProps): ReactElement

  /** 對話框：新增、編輯這類要專心做的事。右上角已有關閉。
   * @example <Dialog trigger={<Button>新增</Button>} title="新增花費">…<Inline end><DialogClose>取消</DialogClose></Inline></Dialog> */
  Dialog(props: DialogProps): ReactElement
  DialogClose(props: ButtonProps): ReactElement
  /** 做之前再問一次。瀏覽器的 confirm() 在 APP 裡沒有作用，用這個。
   * @example <ConfirmDialog trigger={<Button danger>刪除</Button>} title="刪除「午餐」？" confirm="刪除" danger onConfirm={() => {}} /> */
  ConfirmDialog(props: ConfirmDialogProps): ReactElement
  /** 按鈕打開的選單，裡面是 MenuItem、MenuLabel、MenuSeparator。
   * @example <Menu trigger={<IconButton label="更多"><Ellipsis /></IconButton>}><MenuItem onSelect={() => {}}><Pencil />編輯</MenuItem></Menu> */
  Menu(props: MenuProps): ReactElement
  MenuItem(props: MenuItemProps): ReactElement
  MenuLabel(props: { children: ReactNode }): ReactElement
  MenuSeparator(): ReactElement
  /** 按鈕旁邊的小面板，篩選和補充資訊用。
   * @example <Popover trigger={<Button>篩選</Button>} title="篩選">…</Popover> */
  Popover(props: PopoverProps): ReactElement
  /** 做完一件事後的提示，幾秒後消失。哪裡都能呼叫，不用先放元件。
   * @example <Button onClick={() => toast('已新增', { type: 'success' })}>新增</Button> */
  toast(title: string, options?: ToastOptions): void

  /** 分頁，換內容不換頁。
   * @example <Tabs label="檢視" items={[{ value: 'list', label: '清單', content: <p>…</p> }, { value: 'map', label: '地圖', content: <p>…</p> }]} /> */
  Tabs<Value extends string>(props: TabsProps<Value>): ReactElement
  /** 篩選列，固定一行可左右滑。null（多選是空陣列）是「全部」，自己篩：rows.filter((r) => !kind || r.cells['類別'] === kind)。
   * @example <FilterBar label="類別" data={data} column="類別" value={null} onChange={() => {}} /> */
  FilterBar<Value extends string = string>(props: FilterBarProps<Value>): ReactElement
  /** 日期列：連續幾天選一天，星期在上、日期在下。
   * @example <DateBar label="日期" dates={data?.rows.map((r) => r.cells['日期']) ?? []} value="" onChange={() => {}} /> */
  DateBar(props: DateBarProps): ReactElement
  /** 表格，給要逐欄比對的資料。其他用 List。
   * @example <Table label="花費" columns={[{ label: '名稱', cell: (r) => r.cells['名稱'] }]} rows={data?.rows ?? []} rowKey={(r) => r.rowId} /> */
  Table<Item>(props: TableProps<Item>): ReactElement
  /** 清單，裡面是 ListItem。一列裡有好幾樣東西時改用 Card 加 DetailList。
   * @example <List label="花費"><ListItem icon={<Tile color="orange">麵</Tile>} title="烏龍麵" value="$860" /></List> */
  List(props: ListProps): ReactElement
  ListItem(props: ListItemProps): ReactElement
  /** 分類的色塊，給 ListItem 的 icon。
   * @example <Tile color="teal">超</Tile> */
  Tile(props: TileProps): ReactElement
  /** 時間軸：行程和紀錄，裡面是 TimelineItem。
   * @example <Timeline label="行程"><TimelineItem time="09:00" title="清水寺" meta="門票 500 日圓" /></Timeline> */
  Timeline(props: TimelineProps): ReactElement
  TimelineItem(props: TimelineItemProps): ReactElement
  /** 固定比例的圖片，讀不到時有替代的樣子。
   * @example <Image src={fileUrl(file)} alt="清水寺" /> */
  Image(props: ImageProps): ReactElement
  /** 圖片格：手機一排兩張以上，點了看大圖，可以左右換張。caption 是照片下面看得到的字。
   * @example <Gallery label="照片" images={[{ src: fileUrl(file), alt: '傍晚的清水寺', caption: '清水寺' }]} /> */
  Gallery(props: GalleryProps): ReactElement
  /** 卡片。好幾張放進 Grid。最重要的一件事給 main。
   * @example <Card title="京都" meta="4 天" onClick={() => {}} /> */
  Card(props: CardProps): ReactElement
  /** 小標籤，標狀態或分類。
   * @example <Badge tone="warning">待確認</Badge> */
  Badge(props: BadgeProps): ReactElement

  /** 數字卡，可以附上變化。好幾張放進 Grid，最重要的給 main。
   * @example <Stat label="總花費" value={48200} format="money" change={-3200} changeLabel="比預算" better="down" /> */
  Stat(props: StatProps): ReactElement
  /** 進度條，也能看預算用了多少。
   * @example <Progress label="住宿" value={82} detail="$8,200 / $10,000" /> */
  Progress(props: ProgressProps): ReactElement
  /** 長條圖，比大小。x 是日期就排成直條，是分類就一列一條。直接吃 useRows 或 sql 的結果，相同的 x 會加總。
   * @example <BarChart title="各類花費" data={data} x="類別" y="金額" format="money" /> */
  BarChart(props: BarChartProps): ReactElement
  /** 錢或時間分到哪裡：一個大數字、一條分段的長條和每一份的數字。各份加起來是全部時用，要比大小用 BarChart。
   * @example <Breakdown title="剩下" value="$400" parts={[{ label: '住宿', value: 600 }, { label: '剩下', value: 400 }]} main="剩下" format="money" /> */
  Breakdown(props: BreakdownProps): ReactElement
  /** 折線圖，看變化。資料的用法和 BarChart 相同。
   * @example <LineChart title="每天花費" data={data} x="日期" y="金額" format="money" /> */
  LineChart(props: ChartProps): ReactElement
  /** 和 Stat、圖表同樣寫法的數字，放在表格裡用。
   * @example <Badge>{formatNumber(12800, 'money')}</Badge> */
  formatNumber(value: number, format?: NumberFormat): string

  /** 留在畫面上的說明、警告或錯誤。
   * @example <Notice tone="danger">讀不到資料，請再試一次。</Notice> */
  Notice(props: NoticeProps): ReactElement
  /** 讀取中，照內容的形狀畫出灰塊。只用在第一次載入（data 還是 null 時），重新讀取時留著原本的內容。
   * @example <Loading of="cards" /> */
  Loading(props: LoadingProps): ReactElement
  /** 還沒有內容時，放在內容的位置：一句話，加上第一步的按鈕。
   * @example <EmptyState title="還沒有花費" action={<Button><Plus />記一筆</Button>} /> */
  EmptyState(props: EmptyStateProps): ReactElement

  /** 左右滑的照片或卡片。重要內容不要放。
   * @example <Carousel label="景點">…</Carousel> */
  Carousel(props: CarouselProps): ReactElement
  /** 名稱和值：一筆的明細和小計。一個人或一張單裡有好幾樣東西時，一樣一列，最後一列是合計，不要串成一行字。
   * @example <Card title="小美"><DetailList><DetailRow label="門票 × 2">$1,000</DetailRow><DetailRow label="合計" strong>$1,000</DetailRow></DetailList></Card> */
  DetailList(props: DetailListProps): ReactElement
  DetailRow(props: DetailRowProps): ReactElement
  /** 超過 50 筆的清單先列 50 筆，下面放它。有篩選時先篩再 slice，total 給篩完的筆數。
   * @example <LoadMore shown={50} total={120} onLoadMore={() => {}} /> */
  LoadMore(props: LoadMoreProps): ReactElement | null
  /** 人的頭貼，沒有照片也能用。畫面上列出人時，每個名字前面都放：ListItem 的 icon，或表格的第一欄。
   * @example <Table label="訂單" columns={[{ label: '誰', cell: (name) => <><Avatar small name={name} /> {name}</> }]} rows={['小美', '阿明']} rowKey={(name) => name} /> */
  Avatar(props: AvatarProps): ReactElement
  /** 二到四選一。大塊內容用 Tabs。
   * @example <SegmentedControl label="檢視" options={[{ value: 'a', label: '地圖' }]} /> */
  SegmentedControl<Value extends string>(props: SegmentedControlProps<Value>): ReactElement
  /** 從很多選項裡找，可以打字搜尋：超過十項，或要選好幾個（multiple）。不要把選項全部攤開成一排 Checkbox。
   * @example <SearchSelect multiple aria-label="標籤" options={['海邊', '爬山']} value={[]} onChange={() => {}} /> */
  SearchSelect(props: SearchSelectProps): ReactElement
  /** 從哪天到哪天，結束不會早於開始。不要放兩個 DateInput，兩格的名稱可以改。
   * @example <DateRangeInput startLabel="出發" endLabel="回來" value={{ start: '', end: '' }} onChange={({ start, end }) => console.log(start, end)} /> */
  DateRangeInput(props: DateRangeInputProps): ReactElement
  /** 數量和人數，兩邊有加減按鈕，也能直接打。放在清單的一列時用 onSave，改了就存。金額用 Input。
   * @example <NumberStepper aria-label="電池的數量" min={0} value={12} onSave={async (n) => console.log(n)} /> */
  NumberStepper(props: NumberStepperProps): ReactElement
  /** 星星評分。不在表單裡時用 onSave，按了就存。只顯示用 readOnly。
   * @example <Rating label="評分" value={4} onSave={async (n) => console.log(n)} /> */
  Rating(props: RatingProps): ReactElement
  /** 收合不常看的內容。
   * @example <Collapsible title="備註">…</Collapsible> */
  Collapsible(props: CollapsibleProps): ReactElement
  /** 第幾步，從 0 算。
   * @example <Steps label="進度" items={['選', '填']} current={1} /> */
  Steps(props: StepsProps): ReactElement
}

export type CarouselProps = {
  /** 讀屏念的名稱，例如「景點」。 */
  label: string
  /** 每個子元素是一張。 */
  children: ReactNode
}
export type DetailListProps = {
  /** DetailRow。 */
  children: ReactNode
}
export type DetailRowProps = {
  label: ReactNode
  /** 值。 */
  children: ReactNode
  /** 合計這類要看到的那一列。 */
  strong?: boolean
}
export type LoadMoreProps = {
  /** 現在列出幾筆。 */
  shown: number
  /** 全部有幾筆。useRows 的 limit 最多 500，超過時給 Math.min(data.total, 500)，其餘請人用篩選或搜尋找。 */
  total: number
  onLoadMore: () => void
}
export type AvatarProps = {
  /** 人的名稱，讀屏也念它。 */
  name: string
  /** 照片網址，例如 fileUrl(file)。讀不到時用名稱的字。 */
  src?: string
  small?: boolean
}
export type SegmentedControlProps<Value extends string> = {
  /** 這一組的名稱。放在 Field 裡時不用給。 */
  label?: string
  options: readonly { value: Value; label: ReactNode }[]
  /** 給了就由你控制，要接 onChange。 */
  value?: Value
  /** 沒給時是第一個。 */
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** 在 Form 裡取值用的名稱。 */
  name?: string
}
export type SearchSelectProps = {
  /** 字串，或值和顯示的字不同時給 { value, label }。 */
  options: readonly (string | { value: string; label: string })[]
  /** 在 Form 裡取值用的名稱。multiple 時用 data.getAll(name)。 */
  name?: string
  /** 還沒選時的字。 */
  placeholder?: string
  required?: boolean
  disabled?: boolean
  /** 不在 Field 裡時要給。 */
  'aria-label'?: string
} & ( // 重複和空的選項會略過。受控時沒選給空字串或空陣列，給 undefined 會留著上一個。
  | { multiple?: false; value?: string; defaultValue?: string; onChange?: (value: string) => void }
  | {
      multiple: true
      value?: readonly string[]
      defaultValue?: readonly string[]
      onChange?: (value: string[]) => void
    }
)
/**
 * 兩天都是 2026-04-01 這樣的字串，沒選是空字串。打年份的途中會經過很早的年份，
 * 要把中間每一天列出來時，先確認年份合理。
 */
export type DateRange = { start: string; end: string }
export type DateRangeInputProps = {
  /** 這一組的名稱。放在 Field 裡時不用給。 */
  label?: string
  /** 兩格各自的名稱，預設「開始」「結束」。照人的說法改，例如「出發」「回來」。 */
  startLabel?: string
  endLabel?: string
  /** 在 Form 裡取開始和結束用的名稱。 */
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
/** 就是原生的 type="number"：value、defaultValue、onChange、name、min、max、step 都一樣，兩邊多了加減按鈕。 */
export type NumberStepperProps = Omit<ComponentProps<'input'>, 'type'> & {
  /**
   * 清單上改了馬上存：value 給那一列現在的數字，這裡回傳寫入的 Promise，不用 onChange 和儲存的按鈕。
   * 連按或打字時，停下來才呼叫一次。失敗時數字會回去，並在下面顯示原因。
   */
  onSave?: (value: number) => Promise<unknown>
}
export type RatingProps = {
  /** 這一組的名稱。放在 Field 裡時不用給。 */
  label?: string
  /** 幾顆星，0 是還沒評（受控時沒有值也給 0）。readOnly 時可以有小數。 */
  value?: number
  defaultValue?: number
  onChange?: (value: number) => void
  /** 不在表單裡時用它，按了就存：value 給那一列現在的分數，這裡回傳寫入的 Promise。失敗時星星會回去，並顯示原因。 */
  onSave?: (value: number) => Promise<unknown>
  /** 在 Form 裡取值用的名稱。 */
  name?: string
  /** 預設 5。 */
  max?: number
  readOnly?: boolean
  required?: boolean
}
export type CollapsibleProps = {
  title: ReactNode
  /** 一開始就打開。 */
  defaultOpen?: boolean
  children: ReactNode
}
export type StepsProps = {
  /** 讀屏念的名稱，例如「訂位進度」。 */
  label: string
  /** 每一步的名稱，照順序。 */
  items: readonly ReactNode[]
  /** 現在是第幾步，第一步是 0。等於步驟數是全部完成。 */
  current: number
}
