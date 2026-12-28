/**
 * What @aina/ui offers, as types with nothing but React imported: this file is also the declaration file
 * each repo gets, and its comments are the catalog agents read (read_skill's app-ui, server/src/apps/ui-guide.ts). index.ts
 * implements `Ui`, and compiles only while the components take what is written here.
 *
 * In `Ui`, the first sentence says what a component is for and `@example` is one line that works. The one line
 * above `Ui` is about all of them, and heads the catalog.
 */
import type { ComponentProps, ReactElement, ReactNode } from 'react'

/** 分类用的颜色，和 aina.json 的 look.color 是同一份名单。 */
export type ColorName =
  'red' | 'orange' | 'amber' | 'olive' | 'green' | 'teal' | 'sky' | 'blue' | 'indigo' | 'purple' | 'pink' | 'gray'

/** 语气。默认是中性。 */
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
      : '不要用 Button 的样式表示哪个选中：切换用 SegmentedControl，筛选用 FilterBar，选日期用 DateBar。只是换样式就写成两个 Button'
    : never
type Fixed<Props, V extends ButtonVariant> = Omit<Props, 'variant'> & { variant?: OneVariant<V> }

type ButtonLook = {
  /**
   * primary 一个画面只放一个。subtle 和 ghost 给次要的动作。不能按条件换：
   * 切换用 SegmentedControl，筛选用 FilterBar，选日期用 DateBar。
   */
  variant?: ButtonVariant
  /** 删除这类动作，字用红色。红底只有 ConfirmDialog 最后那个按钮用。 */
  danger?: boolean
  small?: boolean
  /** 和外框同宽，手机的主要动作常用。 */
  wide?: boolean
}
export type ButtonProps = ComponentProps<'button'> &
  ButtonLook & {
    /** 正在做：前面转圈，再按没有反应，焦点还在，不会变窄。字也换掉，例如“保存中”。 */
    busy?: boolean
  }
export type ButtonLinkProps = ComponentProps<'a'> & ButtonLook
export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> & {
  /** 读屏念的名称，一定要给，例如“删除午餐”。 */
  label: string
  small?: boolean
}

export type FormProps = Omit<ComponentProps<'form'>, 'onSubmit' | 'action'> & {
  /** 不用自己 preventDefault。返回 Promise 时，做完之前再送出一次没有反应。 */
  onSubmit: (data: FormData, form: HTMLFormElement) => unknown
}
export type FieldProps = {
  label: ReactNode
  /** 字段下面的说明。 */
  hint?: ReactNode
  /** 有内容就标成错误并显示。没给时，required 这类条件没过，送出时会自己说明。 */
  error?: ReactNode
  /** 放一个 Input、Textarea、Select 或 DateInput。标签、说明和错误会自动接上。 */
  children: ReactNode
}
/** 就是原生的 input：value、defaultValue、onChange、name、required、type 都一样。日期用 DateInput。autoComplete="off" 时，大多数密码管理器也不会填。 */
export type InputProps = ComponentProps<'input'>
export type TextareaProps = ComponentProps<'textarea'>
/** 就是原生的 select，里面放 <option>。 */
export type SelectProps = ComponentProps<'select'>
/**
 * 值是 2026-04-01，time 时是 2026-04-01T09:30，和 @aina/sdk 读写的日期一样。没选是空字符串。
 * 可以直接打字。用鼠标时按字段右边的按钮（或 Alt+下键）开 Aina 的日历；触摸设备用系统自己的日期菜单。
 * value、defaultValue、onChange、name、required、min、max、disabled、ref 都和原生的 input 一样。
 */
export type DateInputProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** 连时间一起选。 */
  time?: boolean
}
/**
 * 就是原生的 checkbox：checked、defaultChecked、onChange（e.currentTarget.checked），外观是 Aina 的。
 * 部分选取是 DOM 属性，用 ref 设 box.indeterminate = true。aria-invalid="true" 会标成错误。
 */
export type CheckboxProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** 旁边的字。 */
  children: ReactNode
  hint?: ReactNode
}
export type RadioGroupProps<Value extends string> = {
  label: ReactNode
  options: readonly { value: Value; label: ReactNode; hint?: ReactNode }[]
  /** 给了就由你控制，要接 onChange。 */
  value?: Value
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** 在 Form 里取值用的名称。 */
  name?: string
}
export type FileDropProps = {
  /** 选好或放下后调用一次，只含收下的文件。 */
  onFiles: (files: File[]) => void
  /** 例如 'image/*' 或 ['.csv', '.xlsx']。不合的文件不收，并在下面说明。 */
  accept?: string | string[]
  multiple?: boolean
  disabled?: boolean
  /** 默认“把文件拖到这里”。 */
  children?: ReactNode
}

type Opening = {
  /** 按了会打开的按钮，放一个 Button 或 IconButton。 */
  trigger?: ReactElement
  /** 要自己控制开关时给 open 和 onOpenChange，不用 trigger。 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}
export type DialogProps = Opening & {
  title: ReactNode
  description?: ReactNode
  /** 760px，默认 560px。手机都是由下往上的面板。 */
  wide?: boolean
  /** 内容。最后放一个 <Inline end>，里面是 DialogClose 和主要的按钮。 */
  children: ReactNode
  /** 关闭的动画结束后，用来清掉表单。 */
  onClosed?: () => void
}
export type ConfirmDialogProps = Opening & {
  /** 问句，例如“删除‘午餐’？” */
  title: ReactNode
  /** 会发生什么、能不能恢复。 */
  description?: ReactNode
  /** 按钮写出动作，例如“删除”，不要写“确定”。 */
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
  /** 图标放在字前面：<MenuItem onSelect={…}><Pencil />改名</MenuItem> */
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
  /** 例如 { label: '恢复', onAction: () => … }。 */
  action?: { label: string; onAction: () => void }
}

export type TabsProps<Value extends string> = {
  /** 读屏念的名称，例如“查看”。 */
  label: string
  items: readonly { value: Value; label: ReactNode; content: ReactNode }[]
  value?: Value
  /** 没给时是第一个。 */
  defaultValue?: Value
  onChange?: (value: Value) => void
}
/** 一个筛选的选项。只给字符串时，值和显示的字相同。color 在字前面加一个色点，和列表上同一类的 Tile 同色。 */
export type FilterOption<Value extends string> =
  Value | { value: Value; label?: ReactNode; count?: number; color?: ColorName }
export type FilterBarProps<Value extends string> = {
  /** 读屏念的名称，例如“类别”。 */
  label: string
} & (
  | { options: readonly FilterOption<Value>[]; data?: never; column?: never }
  /** 选项和数量从数据的这一列算出来。data 和图表收的相同。 */
  | { data: ChartData; column: string; options?: never }
) &
  (
    | { multiple?: false; value: Value | null; onChange: (value: Value | null) => void }
    | { multiple: true; value: readonly Value[]; onChange: (value: Value[]) => void }
  )
export type DateBarProps = {
  /** 读屏念的名称，例如“日期”。 */
  label: string
  /** 2026-04-01 这种字符串，直接给每一行的日期列：顺序和重复不管，空的略过。列出最早到最晚的每一天。 */
  dates: readonly unknown[]
  /** 选中的那一天。空字符串或不在列表里时，自己选今天（没有今天就选第一天）并调用 onChange。 */
  value: string
  onChange: (date: string) => void
}
export type Column<Item> = {
  /** 放每一行的按钮时写“动作”。那一列放最后，用小的 Button，aria-label 写出是哪一条。 */
  label: string
  cell: (item: Item) => ReactNode
  /** 靠右，数字对齐。 */
  number?: boolean
}
export type TableProps<Item> = {
  /** 读屏念的名称，例如“花费”。 */
  label: string
  /** 第一列是每一行的名称，一行是一个人时名字前面放 Avatar。手机上每一行变成两行。 */
  columns: readonly Column<Item>[]
  rows: readonly Item[]
  rowKey: (item: Item) => string
  /** 没有任何一行时显示，通常放 EmptyState。 */
  empty?: ReactNode
  /** 按一行要做的事，通常是用 Detail 打开明细。整行都能按，第一列里就不要再放按钮。 */
  onRowClick?: (item: Item) => void
  /** 正在看的那一行的 rowKey。 */
  current?: string | null
  /** 组名，例如日期。相邻而且组名相同的行排成一组，所以先排好顺序。 */
  group?: (item: Item) => string
  /** 组名右边的字，例如小计。 */
  groupTotal?: (items: readonly Item[]) => ReactNode
}
export type ListProps = {
  /** 读屏念的名称。 */
  label: string
  /** ListItem。 */
  children: ReactNode
}
export type ListItemProps = {
  title: ReactNode
  /** 标题下面的小字，一两项短的。好几样东西（一张单的品项）不要串在这里，见 DetailList。 */
  meta?: ReactNode
  /** 每一行都给，才好往下扫：Tile（分类）、Avatar（人）、Image（作品、商品）或 AinaIcon。 */
  icon?: ReactNode
  /** 右边粗而大的数字或短字，例如金额 formatNumber(45, 'money')。要比大小或找数字的列表都给，不要写进 meta。 */
  value?: ReactNode
  /** 右边的按钮、Badge、Menu，或改了就存的 NumberStepper。 */
  actions?: ReactNode
  /** 按整行要做的事，通常是用 Detail 打开明细。 */
  onClick?: () => void
  /** 正在看的那一行。 */
  current?: boolean
}
export type TileProps = {
  /** 同一类一直用同一个颜色。 */
  color: ColorName
  /** 一个字，或一个 AinaIcon。 */
  children: ReactNode
}
export type TimelineProps = {
  /** 读屏念的名称。 */
  label: string
  /** TimelineItem，直接放，照给的顺序排。 */
  children: ReactNode
  /** 现在几点，例如 '10:20'：过去的变淡，正在做的标出来。只给同一天的行程，不是今天就不要给。 */
  now?: string
}
export type TimelineItemProps = {
  /** 09:30、2026-04-01 或 2026-04-01T09:30，直接给日期列的值。只有日期时，日和星期用大字。其他字照原样显示。 */
  time?: ReactNode
  /** 到几点，例如 '10:30'，跨夜就写隔天的时间。会写成小字“到 10:30”，不要在 meta 重写。look 是 story 和 poster 时，线会照长短画。 */
  until?: string
  title: ReactNode
  meta?: ReactNode
  /** AinaIcon，或作品的 Image。 */
  icon?: ReactNode
  actions?: ReactNode
  /** 按标题要做的事。 */
  onClick?: () => void
  children?: ReactNode
}
export type CardProps = {
  title?: ReactNode
  meta?: ReactNode
  /** 主色块，给这个画面最重要的一件事，一个画面最多一个。没有唯一重点就不要给。里面的字、线、按钮和图会自己换色。 */
  main?: boolean
  icon?: ReactNode
  /** 什么零件都能放，照顺序往下排：Stat、Divider、DetailList、Grid、图表、Button。不要再放 Card。 */
  children?: ReactNode
  /** 整张卡片可以按。里面就不要再放按钮。 */
  onClick?: () => void
}
export type BadgeProps = { tone?: Tone; children: ReactNode }

export type ImageProps = Omit<ComponentProps<'img'>, 'src' | 'alt'> & {
  /** 图片网址。没有或读不到时显示替代的样子。 */
  src?: string | null
  /** 图片里是什么。纯装饰给空字符串。 */
  alt: string
  /** 宽比高，默认 4/3，超出的部分裁掉。 */
  ratio?: string
}
export type GalleryImage = { src: string; alt?: string; caption?: ReactNode }
export type GalleryProps = {
  /** 读屏念的名称，例如“旅行照片”。 */
  label: string
  /** 网址，或附说明的图片。 */
  images: readonly (string | GalleryImage)[]
  /** 没有任何图片时显示。 */
  empty?: ReactNode
}
export type LoadingProps = {
  /** 画出内容形状的灰块：列表（默认）、卡片、数字卡或一段文字。spinner 是转圈和字，给按下去才开始的事。 */
  of?: 'list' | 'cards' | 'stats' | 'text' | 'spinner'
  /** 几块，默认 3。 */
  count?: number
  children?: ReactNode
}

/** number 是 12,345，money 是 NT$12,345（一律是台币），percent 是 45%（值就是 45）。其他单位给函数：(n) => `${n} 公里`。 */
export type NumberFormat = 'number' | 'money' | 'percent' | ((value: number) => string)
export type GridProps = {
  /**
   * small（默认）放 Stat 和小卡片，large 放图表，或让两个 Section 左右并排，标题和卡片会对齐。
   * split 是两样东西左窄右宽：左边 Stat 右边图表，左边 Image 右边 Stack。宽度不够会自己上下排，手机上是一列。
   */
  size?: 'small' | 'large' | 'split'
  /** 手机上排几列，没给是一列。2 给短的小数字卡（Stat）、小卡片和左图右字的 split，3 只给海报、封面这种直的小图。图表和长内容不要用。 */
  phoneColumns?: 2 | 3
  children: ReactNode
}
export type StatProps = {
  label: string
  /** 这个画面最重要的数字，最大的那一级，一个画面一个。只管大小，要主色底就放进 Card main。 */
  main?: boolean
  /**
   * 数字，或不能算的短字：时间 '18:00'、名字。'18:00 晚餐' 这样连着写，数字大、后面的字小一级，读起来是一件事。
   * null 或 undefined 显示“—”，读取中或没有值时用。
   */
  value: number | string | null | undefined
  format?: NumberFormat
  /** 和之前比多了或少了多少，用同一种格式。 */
  change?: number
  /** 和什么比，例如“比上个月”。 */
  changeLabel?: string
  /** 变多是好事还是坏事，决定颜色。花费写 down。 */
  better?: 'up' | 'down'
  /** 下面的小字。 */
  meta?: ReactNode
}
export type ProgressProps = {
  label: string
  /** 0 到 100。超过 100 会标成超过。null 是还不知道要多久。 */
  value: number | null
  /** 右边的字，例如“$8,200 / $10,000”。没给时是百分比。 */
  detail?: ReactNode
}
/**
 * 图表的数据，直接给查到的结果，不用转换：
 * useRows 的 data、query() 或 sql() 的返回值，或自己整理好的 [{ 类别: '餐饮', 金额: 1200 }]。null 或 undefined 是还在读取。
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
  /** 图的标题，例如“各类花费”。 */
  title: string
  data: ChartData
  /** 分类或时间的字段名称。这一列相同的行会合计。 */
  x: string
  /** 数字的字段名称。给数组就是好几组，最多 6 组，单位要相同。 */
  y: string | readonly string[]
  format?: NumberFormat
  /** 没有数据时的字。 */
  empty?: ReactNode
}
export type BarChartProps = ChartProps & {
  /** 要看的那一条的 x，例如 '2026-12' 或 '餐饮'。其他条变淡。只有一组数字时用。 */
  main?: string
  /**
   * 按一条要做的事，拿到它的 x，通常存起来再给 main。没给就不能按。
   * x 是日期而且一条一条放不下时会按月合计，拿到的是 '2026-12'。
   */
  onPick?: (x: string) => void
}
export type BreakdownProps = {
  /** 读屏念的名称，例如“今年的钱”。要看得到的大数字在前面放 Stat。 */
  label: string
  /** 合起来是全部的几份，照要排的顺序给。value 是 0 以上的数字，color 没给时用深浅分，给了就和同一类的 Tile 同色。 */
  parts: readonly { label: string; value: number; color?: ColorName }[]
  /** 要看的那一份的 label，用粗体，没给 color 时用主色，例如“剩下”。 */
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
  /** 一句话，例如“还没有花费”。 */
  title: ReactNode
  /** 接下来可以做什么。 */
  children?: ReactNode
  action?: ReactNode
}

export type PageProps = {
  title: ReactNode
  description?: ReactNode
  /** 标题右边的按钮。 */
  actions?: ReactNode
  /** 一个 Nav。宽的时候在左边，手机上变成最上面一行。 */
  nav?: ReactNode
  /** 上一页。第二层的画面才给。 */
  back?: { label: string; onClick: () => void }
  /** 主图，一个 Image 或 svg，纯装饰。look 是 story 和 poster 时才显示，poster 没给就用 APP 的图标。 */
  cover?: ReactNode
  /** narrow 760px（默认，适合文字和表单）、wide 1120px（表格、卡片和仪表盘）、full 整个宽度。 */
  width?: 'narrow' | 'wide' | 'full'
  children: ReactNode
}
export type AsideProps = {
  /** Section 和 Detail。look 是 tool 和 story 的宽屏幕上排在旁边，其他接在它写的位置。 */
  children: ReactNode
}
/** 选中一条才放。排在列表旁边，放不下或 look 是 poster 时是对话框。 */
export type DetailProps = {
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  children: ReactNode
}
export type SectionProps = { actions?: ReactNode; children: ReactNode } & (
  | { title: ReactNode; date?: never }
  /** 2026-12-27：左边用大字写日和星期，不是这个月时再加上月份。有日期的记录一天一个，里面放那天的 List。 */
  | { date: string; title?: never }
)
export type NavProps = {
  /** 读屏念的名称，也显示在侧栏上方。 */
  label: string
  /** NavItem。 */
  children: ReactNode
}
export type NavItemProps = {
  /** 现在在这一页。 */
  current?: boolean
  onClick: () => void
  children: ReactNode
}
export type InlineProps = ComponentProps<'div'> & {
  /** 靠右，对话框和表单的按钮用。 */
  end?: boolean
}

export type AinaIconProps = Omit<ComponentProps<'svg'>, 'name' | 'children'> & {
  /** 和 Aina 项目图标相同的名称，例如 map-point。直接写字符串，写错时构建会列出相近的。 */
  name: string
  /** 图标自己有意思、旁边没有字时，读屏念的名称。 */
  label?: string
}

/** 组件自己的字、日期和数字默认是台湾的繁体中文。APP 用简体中文写时，程序第一行写 document.documentElement.lang = 'zh-CN'（英文 'en'，日文 'ja'）。 */
export interface Ui {
  /** 页面的外框：标题、右边的按钮、侧栏和内容。每个 APP 的最外层都用它。
   * @example <Page title="花费" actions={<Button variant="primary">添加</Button>}>…</Page> */
  Page(props: PageProps): ReactElement
  /** 页面里的一段，有小标题。有日期的记录给 date。
   * @example <Section date="2026-12-27">…</Section> */
  Section(props: SectionProps): ReactElement
  /** 主要内容旁边的东西，直接放在 Page 里，一页一个。
   * @example <Aside><Section title="要买的">…</Section></Aside> */
  Aside(props: AsideProps): ReactElement
  /** 选中那一条的明细，放在 Aside 里。
   * @example <Detail title="午餐" onClose={() => {}}>…</Detail> */
  Detail(props: DetailProps): ReactElement
  /** 切换页面的侧栏，放进 Page 的 nav，里面是 NavItem。
   * @example <Nav label="行程"><NavItem current onClick={() => {}}><CalendarDays />全部</NavItem></Nav> */
  Nav(props: NavProps): ReactElement
  NavItem(props: NavItemProps): ReactElement
  /** 横排，放不下会换行。工具栏和一排按钮用，end 靠右。
   * @example <Inline><Input type="search" aria-label="搜索" /><Button>导出</Button></Inline> */
  Inline(props: InlineProps): ReactElement
  /** 直排，每项之间留空。
   * @example <Stack><Notice>…</Notice><Card title="总计">…</Card></Stack> */
  Stack(props: ComponentProps<'div'>): ReactElement
  /** 排成格子，手机上变一列。放 Stat、Card 和图表。短的数字卡给 phoneColumns，手机上才会并排。
   * @example <Grid phoneColumns={2}><Stat label="天数" value={4} /></Grid> */
  Grid(props: GridProps): ReactElement

  /** 实心图标，代表一个东西：分类、地点、列表的一行。按钮和动作用 lucide-react。
   * @example <AinaIcon name="map-point" /> */
  AinaIcon(props: AinaIconProps): ReactElement | null
  /** 按钮。图标直接放在字前面。
   * @example <Button variant="primary" onClick={() => {}}><Plus />添加</Button> */
  Button<V extends ButtonVariant = 'default'>(props: Fixed<ButtonProps, V>): ReactElement
  /** 像按钮的链接，下载文件或打开另一页用。
   * @example <ButtonLink href={fileUrl(file, { download: true })}><Download />下载</ButtonLink> */
  ButtonLink<V extends ButtonVariant = 'default'>(props: Fixed<ButtonLinkProps, V>): ReactElement
  /** 只有图标的按钮，label 给读屏念。
   * @example <IconButton label="删除午餐" onClick={() => {}}><Trash2 /></IconButton> */
  IconButton(props: IconButtonProps): ReactElement

  /** 表单，直接拿到 FormData。送出的按钮要写 type="submit"。
   * @example <Form onSubmit={(data, form) => { console.log(data.get('name')); form.reset() }}>…</Form> */
  Form(props: FormProps): ReactElement
  /** 字段的标签、说明和错误，包住下面任何一种输入。
   * @example <Field label="名称" hint="给人看的名称"><Input name="name" required /></Field> */
  Field(props: FieldProps): ReactElement
  /** 单行输入，用法和原生 input 相同。
   * @example <Input type="number" name="amount" min={0} /> */
  Input(props: InputProps): ReactElement
  /** 多行输入，会跟着内容变高。
   * @example <Textarea name="note" rows={3} /> */
  Textarea(props: TextareaProps): ReactElement
  /** 下拉菜单，里面放 option。
   * @example <Select name="kind"><option>餐饮</option><option>交通</option></Select> */
  Select(props: SelectProps): ReactElement
  /** 一天，值是 2026-04-01。time 连时间一起选。两天的起止用 DateRangeInput。
   * @example <DateInput name="date" defaultValue="2026-04-01" /> */
  DateInput(props: DateInputProps): ReactElement
  /** 核取，旁边有字。
   * @example <Checkbox name="paid">已付款</Checkbox> */
  Checkbox(props: CheckboxProps): ReactElement
  /** 开关，“打开”“允许”这类按了马上生效的设置用，字在右边。和表单一起送出的用 Checkbox。
   * @example <Switch defaultChecked onChange={(e) => console.log(e.currentTarget.checked)}>每天提醒</Switch> */
  Switch(props: CheckboxProps): ReactElement
  /** 二到五个选一个，全部看得到。更多用 Select。
   * @example <RadioGroup label="分法" name="split" defaultValue="even" options={[{ value: 'even', label: '平分' }, { value: 'one', label: '一个人付' }]} /> */
  RadioGroup<Value extends string>(props: RadioGroupProps<Value>): ReactElement
  /** 选文件，也可以拖进来或粘贴。
   * @example <FileDrop accept=".csv" onFiles={([file]) => console.log(file?.name)} /> */
  FileDrop(props: FileDropProps): ReactElement

  /** 对话框：添加、编辑这类要专心做的事。右上角已有关闭。
   * @example <Dialog trigger={<Button>添加</Button>} title="添加花费">…<Inline end><DialogClose>取消</DialogClose></Inline></Dialog> */
  Dialog(props: DialogProps): ReactElement
  DialogClose(props: ButtonProps): ReactElement
  /** 做之前再问一次。浏览器的 confirm() 在 APP 里没有作用，用这个。
   * @example <ConfirmDialog trigger={<Button danger>删除</Button>} title="删除“午餐”？" confirm="删除" danger onConfirm={() => {}} /> */
  ConfirmDialog(props: ConfirmDialogProps): ReactElement
  /** 按钮打开的菜单，里面是 MenuItem、MenuLabel、MenuSeparator。
   * @example <Menu trigger={<IconButton label="更多"><Ellipsis /></IconButton>}><MenuItem onSelect={() => {}}><Pencil />编辑</MenuItem></Menu> */
  Menu(props: MenuProps): ReactElement
  MenuItem(props: MenuItemProps): ReactElement
  MenuLabel(props: { children: ReactNode }): ReactElement
  MenuSeparator(): ReactElement
  /** 按钮旁边的小面板，筛选和补充信息用。
   * @example <Popover trigger={<Button>筛选</Button>} title="筛选">…</Popover> */
  Popover(props: PopoverProps): ReactElement
  /** 做完一件事后的提示，几秒后消失。哪里都能调用，不用先放组件。
   * @example <Button onClick={() => toast('已添加', { type: 'success' })}>添加</Button> */
  toast(title: string, options?: ToastOptions): void

  /** 标签页，换内容不换页。
   * @example <Tabs label="查看" items={[{ value: 'list', label: '列表', content: <p>…</p> }, { value: 'map', label: '地图', content: <p>…</p> }]} /> */
  Tabs<Value extends string>(props: TabsProps<Value>): ReactElement
  /** 筛选栏，固定一行可左右滑。null（多选是空数组）是“全部”，自己筛：rows.filter((r) => !kind || r.cells['类别'] === kind)。
   * @example <FilterBar label="类别" data={data} column="类别" value={null} onChange={() => {}} /> */
  FilterBar<Value extends string = string>(props: FilterBarProps<Value>): ReactElement
  /** 日期栏：连续几天选一天，星期在上、日期在下。
   * @example <DateBar label="日期" dates={data?.rows.map((r) => r.cells['日期']) ?? []} value="" onChange={() => {}} /> */
  DateBar(props: DateBarProps): ReactElement
  /** 表格，给要逐列比对的数据。其他用 List。
   * @example <Table label="花费" columns={[{ label: '名称', cell: (r) => r.cells['名称'] }]} rows={data?.rows ?? []} rowKey={(r) => r.rowId} /> */
  Table<Item>(props: TableProps<Item>): ReactElement
  /** 列表，里面是 ListItem。一行里有好几样东西时改用 Card 加 DetailList。
   * @example <List label="花费"><ListItem icon={<Tile color="orange">面</Tile>} title="乌龙面" value="$860" /></List> */
  List(props: ListProps): ReactElement
  ListItem(props: ListItemProps): ReactElement
  /** 分类的色块，给 ListItem 的 icon。
   * @example <Tile color="teal">超</Tile> */
  Tile(props: TileProps): ReactElement
  /** 时间轴：行程和记录，里面是 TimelineItem。
   * @example <Timeline label="行程"><TimelineItem time="09:00" title="清水寺" meta="门票 500 日元" /></Timeline> */
  Timeline(props: TimelineProps): ReactElement
  TimelineItem(props: TimelineItemProps): ReactElement
  /** 固定比例的图片，读不到时有替代的样子。
   * @example <Image src={fileUrl(file)} alt="清水寺" /> */
  Image(props: ImageProps): ReactElement
  /** 图片格：手机一排两张以上，点了看大图，可以左右换张。caption 是照片下面看得到的字。
   * @example <Gallery label="照片" images={[{ src: fileUrl(file), alt: '傍晚的清水寺', caption: '清水寺' }]} /> */
  Gallery(props: GalleryProps): ReactElement
  /** 一块面，里面自己组合。小卡片只给 title 和 meta，好几张放进 Grid。
   * @example <Card main><Stat main label="接下来" value="18:00 晚餐" /><Divider /><Button>地图</Button></Card> */
  Card(props: CardProps): ReactElement
  /** 一条线，分开同一块里的两段。 */
  Divider(): ReactElement
  /** 小标签，标状态或分类。
   * @example <Badge tone="warning">待确认</Badge> */
  Badge(props: BadgeProps): ReactElement

  /** 大数字，可以附上变化。好几个放进 Grid，也能放进 Card。
   * @example <Stat label="总花费" value={48200} format="money" change={-3200} changeLabel="比预算" better="down" /> */
  Stat(props: StatProps): ReactElement
  /** 进度条，也能看预算用了多少。
   * @example <Progress label="住宿" value={82} detail="$8,200 / $10,000" /> */
  Progress(props: ProgressProps): ReactElement
  /** 长条图，比大小。x 是日期就排成直条，是分类就一行一条。直接吃 useRows 或 sql 的结果，相同的 x 会合计。
   * @example <BarChart title="各类花费" data={data} x="类别" y="金额" format="money" /> */
  BarChart(props: BarChartProps): ReactElement
  /** 钱或时间分到哪里：一条分段的长条，字对着各段。各份加起来是全部时用，要比大小用 BarChart。
   * @example <Breakdown label="预算" parts={[{ label: '住宿', value: 600 }, { label: '剩下', value: 400 }]} main="剩下" format="money" /> */
  Breakdown(props: BreakdownProps): ReactElement
  /** 折线图，看变化。数据的用法和 BarChart 相同。
   * @example <LineChart title="每天花费" data={data} x="日期" y="金额" format="money" /> */
  LineChart(props: ChartProps): ReactElement
  /** 和 Stat、图表同样写法的数字，放在表格里用。
   * @example <Badge>{formatNumber(12800, 'money')}</Badge> */
  formatNumber(value: number, format?: NumberFormat): string

  /** 留在画面上的说明、警告或错误。
   * @example <Notice tone="danger">读不到数据，请再试一次。</Notice> */
  Notice(props: NoticeProps): ReactElement
  /** 读取中，照内容的形状画出灰块。只用在第一次加载（data 还是 null 时），重新读取时留着原本的内容。
   * @example <Loading of="cards" /> */
  Loading(props: LoadingProps): ReactElement
  /** 还没有内容时，放在内容的位置：一句话，加上第一步的按钮。
   * @example <EmptyState title="还没有花费" action={<Button><Plus />记一条</Button>} /> */
  EmptyState(props: EmptyStateProps): ReactElement

  /** 左右滑的照片或卡片。重要内容不要放。
   * @example <Carousel label="景点">…</Carousel> */
  Carousel(props: CarouselProps): ReactElement
  /** 名称和值：一条的明细和小计。一个人或一张单里有好几样东西时，一样一行，最后一行是合计，不要串成一行字。
   * @example <Card title="小美"><DetailList><DetailRow label="门票 × 2">$1,000</DetailRow><DetailRow label="合计" strong>$1,000</DetailRow></DetailList></Card> */
  DetailList(props: DetailListProps): ReactElement
  DetailRow(props: DetailRowProps): ReactElement
  /** 超过 50 条的列表先列 50 条，下面放它。有筛选时先筛再 slice，total 给筛完的条数。
   * @example <LoadMore shown={50} total={120} onLoadMore={() => {}} /> */
  LoadMore(props: LoadMoreProps): ReactElement | null
  /** 人的头像，没有照片也能用。画面上列出人时，每个名字前面都放：ListItem 的 icon，或表格的第一列。
   * @example <Table label="订单" columns={[{ label: '谁', cell: (name) => <><Avatar small name={name} /> {name}</> }]} rows={['小美', '阿明']} rowKey={(name) => name} /> */
  Avatar(props: AvatarProps): ReactElement
  /** 二到四选一。大块内容用 Tabs。
   * @example <SegmentedControl label="查看" options={[{ value: 'a', label: '地图' }]} /> */
  SegmentedControl<Value extends string>(props: SegmentedControlProps<Value>): ReactElement
  /** 从很多选项里找，可以打字搜索：超过十项，或要选好几个（multiple）。不要把选项全部摊开成一排 Checkbox。
   * @example <SearchSelect multiple aria-label="标签" options={['海边', '爬山']} value={[]} onChange={() => {}} /> */
  SearchSelect(props: SearchSelectProps): ReactElement
  /** 从哪天到哪天，结束不会早于开始。不要放两个 DateInput，两格的名称可以改。
   * @example <DateRangeInput startLabel="出发" endLabel="回来" value={{ start: '', end: '' }} onChange={({ start, end }) => console.log(start, end)} /> */
  DateRangeInput(props: DateRangeInputProps): ReactElement
  /** 数量和人数，两边有加减按钮，也能直接打。放在列表的一行时用 onSave，改了就存。金额用 Input。
   * @example <NumberStepper aria-label="电池的数量" min={0} value={12} onSave={async (n) => console.log(n)} /> */
  NumberStepper(props: NumberStepperProps): ReactElement
  /** 星星评分。不在表单里时用 onSave，按了就存。只显示用 readOnly。
   * @example <Rating label="评分" value={4} onSave={async (n) => console.log(n)} /> */
  Rating(props: RatingProps): ReactElement
  /** 收起不常看的内容。
   * @example <Collapsible title="备注">…</Collapsible> */
  Collapsible(props: CollapsibleProps): ReactElement
  /** 第几步，从 0 算。
   * @example <Steps label="进度" items={['选', '填']} current={1} /> */
  Steps(props: StepsProps): ReactElement
}

export type CarouselProps = {
  /** 读屏念的名称，例如“景点”。 */
  label: string
  /** 每个子元素是一张。 */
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
  /** 合计这类要看到的那一行。 */
  strong?: boolean
}
export type LoadMoreProps = {
  /** 现在列出几条。 */
  shown: number
  /** 全部有几条。useRows 的 limit 最多 500，超过时给 Math.min(data.total, 500)，其余请人用筛选或搜查找。 */
  total: number
  onLoadMore: () => void
}
export type AvatarProps = {
  /** 人的名称，读屏也念它。 */
  name: string
  /** 照片网址，例如 fileUrl(file)。读不到时用名称的字。 */
  src?: string
  small?: boolean
}
export type SegmentedControlProps<Value extends string> = {
  /** 这一组的名称。放在 Field 里时不用给。 */
  label?: string
  options: readonly { value: Value; label: ReactNode }[]
  /** 给了就由你控制，要接 onChange。 */
  value?: Value
  /** 没给时是第一个。 */
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** 在 Form 里取值用的名称。 */
  name?: string
}
export type SearchSelectProps = {
  /** 字符串，或值和显示的字不同时给 { value, label }。 */
  options: readonly (string | { value: string; label: string })[]
  /** 在 Form 里取值用的名称。multiple 时用 data.getAll(name)。 */
  name?: string
  /** 还没选时的字。 */
  placeholder?: string
  required?: boolean
  disabled?: boolean
  /** 不在 Field 里时要给。 */
  'aria-label'?: string
} & ( // 重复和空的选项会略过。受控时没选给空字符串或空数组，给 undefined 会留着上一个。
  | { multiple?: false; value?: string; defaultValue?: string; onChange?: (value: string) => void }
  | {
      multiple: true
      value?: readonly string[]
      defaultValue?: readonly string[]
      onChange?: (value: string[]) => void
    }
)
/**
 * 两天都是 2026-04-01 这样的字符串，没选是空字符串。打年份的途中会经过很早的年份，
 * 要把中间每一天列出来时，先确认年份合理。
 */
export type DateRange = { start: string; end: string }
export type DateRangeInputProps = {
  /** 这一组的名称。放在 Field 里时不用给。 */
  label?: string
  /** 两格各自的名称，默认“开始”“结束”。照人的说法改，例如“出发”“回来”。 */
  startLabel?: string
  endLabel?: string
  /** 在 Form 里取开始和结束用的名称。 */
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
/** 就是原生的 type="number"：value、defaultValue、onChange、name、min、max、step 都一样，两边多了加减按钮。 */
export type NumberStepperProps = Omit<ComponentProps<'input'>, 'type'> & {
  /**
   * 列表上改了马上存：value 给那一行现在的数字，这里返回写入的 Promise，不用 onChange 和保存的按钮。
   * 连按或打字时，停下来才调用一次。失败时数字会回去，并在下面显示原因。
   */
  onSave?: (value: number) => Promise<unknown>
}
export type RatingProps = {
  /** 这一组的名称。放在 Field 里时不用给。 */
  label?: string
  /** 几颗星，0 是还没评（受控时没有值也给 0）。readOnly 时可以有小数。 */
  value?: number
  defaultValue?: number
  onChange?: (value: number) => void
  /** 不在表单里时用它，按了就存：value 给那一行现在的分数，这里返回写入的 Promise。失败时星星会回去，并显示原因。 */
  onSave?: (value: number) => Promise<unknown>
  /** 在 Form 里取值用的名称。 */
  name?: string
  /** 默认 5。 */
  max?: number
  readOnly?: boolean
  required?: boolean
}
export type CollapsibleProps = {
  title: ReactNode
  /** 一开始就打开。 */
  defaultOpen?: boolean
  children: ReactNode
}
export type StepsProps = {
  /** 读屏念的名称，例如“预订进度”。 */
  label: string
  /** 每一步的名称，照顺序。 */
  items: readonly ReactNode[]
  /** 现在是第几步，第一步是 0。等于步骤数是全部完成。 */
  current: number
}
