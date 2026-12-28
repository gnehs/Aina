/**
 * What @aina/ui offers, as types with nothing but React imported: this file is also the declaration file
 * each repo gets, and its comments are the catalog agents read (read_skill's app-ui, server/src/apps/ui-guide.ts). index.ts
 * implements `Ui`, and compiles only while the components take what is written here.
 *
 * In `Ui`, the first sentence says what a component is for and `@example` is one line that works. The one line
 * above `Ui` is about all of them, and heads the catalog.
 */
import type { ComponentProps, ReactElement, ReactNode } from 'react'

/** 分類に使う色。aina.jsonのlook.colorと同じ名前。 */
export type ColorName =
  'red' | 'orange' | 'amber' | 'olive' | 'green' | 'teal' | 'sky' | 'blue' | 'indigo' | 'purple' | 'pink' | 'gray'

/** 色の意味。既定はneutral。 */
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
      : 'Buttonの見た目で、どれを選択中かを表さないでください。切り替えはSegmentedControl、絞り込みはFilterBar、日付の選択はDateBarを使います。見た目を変えたいだけなら、Buttonを2つに分けて書きます'
    : never
type Fixed<Props, V extends ButtonVariant> = Omit<Props, 'variant'> & { variant?: OneVariant<V> }

type ButtonLook = {
  /**
   * primaryは1画面に1つだけ。重要度の低い操作にはsubtleとghost。条件によって変えることはできない：
   * 切り替えはSegmentedControl、絞り込みはFilterBar、日付の選択はDateBarを使う。
   */
  variant?: ButtonVariant
  /** 削除などの操作。文字が赤になる。背景が赤になるのは、ConfirmDialogの最後のボタンだけ。 */
  danger?: boolean
  small?: boolean
  /** 外枠いっぱいの幅。スマホの主な操作によく使う。 */
  wide?: boolean
}
export type ButtonProps = ComponentProps<'button'> &
  ButtonLook & {
    /** 処理中：先頭にスピナーが出て、もう一度押しても反応しない。フォーカスは残り、幅は縮まない。文字も「保存中」などに変える。 */
    busy?: boolean
  }
export type ButtonLinkProps = ComponentProps<'a'> & ButtonLook
export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> & {
  /** 読み上げ用の名前。必ず指定する。例：「昼食を削除」。 */
  label: string
  small?: boolean
}

export type FormProps = Omit<ComponentProps<'form'>, 'onSubmit' | 'action'> & {
  /** preventDefaultは不要。Promiseを返すと、終わるまでは、もう一度送信しても反応しない。 */
  onSubmit: (data: FormData, form: HTMLFormElement) => unknown
}
export type FieldProps = {
  label: ReactNode
  /** 入力欄の下の説明。 */
  hint?: ReactNode
  /** 内容があると、エラーとして表示する。指定しなくても、requiredなどの条件を満たさないときは、送信時に自動で理由が出る。 */
  error?: ReactNode
  /** Input、Textarea、Select、DateInputのどれか1つ。ラベル、説明、エラーは自動で結び付く。 */
  children: ReactNode
}
/** 標準のinputそのもの。value、defaultValue、onChange、name、required、typeも同じ。日付はDateInputを使う。autoComplete="off"なら、たいていのパスワードマネージャーも入力しない。 */
export type InputProps = ComponentProps<'input'>
export type TextareaProps = ComponentProps<'textarea'>
/** 標準のselectそのもの。中に<option>を入れる。 */
export type SelectProps = ComponentProps<'select'>
/**
 * 値は2026-04-01、timeありなら2026-04-01T09:30。@aina/sdkで読み書きする日付と同じ形。未選択は空の文字列。
 * 直接入力もできる。マウスでは、欄の右のボタン（またはAlt+下矢印キー）でAinaのカレンダーが開く。タッチ端末では端末の日付選択が開く。
 * value、defaultValue、onChange、name、required、min、max、disabled、refは、どれも標準のinputと同じ。
 */
export type DateInputProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** 時刻も選ぶ。 */
  time?: boolean
}
/**
 * 標準のcheckboxそのもの。checked、defaultChecked、onChange（e.currentTarget.checked）も同じで、見た目だけがAinaのもの。
 * 一部だけ選択した状態はDOMのプロパティなので、refを使ってbox.indeterminate = trueにする。aria-invalid="true"でエラーの表示になる。
 */
export type CheckboxProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** 横に出す文字。 */
  children: ReactNode
  hint?: ReactNode
}
export type RadioGroupProps<Value extends string> = {
  label: ReactNode
  options: readonly { value: Value; label: ReactNode; hint?: ReactNode }[]
  /** 指定すると、値を自分で管理することになる。onChangeも必要。 */
  value?: Value
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** Formで値を取り出すときの名前。 */
  name?: string
}
export type FileDropProps = {
  /** 選択またはドロップのあとに1回呼ばれる。渡されるのは受け付けたファイルだけ。 */
  onFiles: (files: File[]) => void
  /** 例：'image/*'、['.csv', '.xlsx']。合わないファイルは受け付けず、下に理由を出す。 */
  accept?: string | string[]
  multiple?: boolean
  disabled?: boolean
  /** 既定は「ここにファイルをドラッグ」。 */
  children?: ReactNode
}

type Opening = {
  /** 押すと開くボタン。ButtonかIconButtonを1つ。 */
  trigger?: ReactElement
  /** 開閉を自分で管理するときは、triggerの代わりにopenとonOpenChangeを指定する。 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}
export type DialogProps = Opening & {
  title: ReactNode
  description?: ReactNode
  /** 幅760px。既定は560px。スマホでは、どちらも下から出るパネルになる。 */
  wide?: boolean
  /** 内容。最後に<Inline end>を1つ置き、DialogCloseと主なボタンを入れる。 */
  children: ReactNode
  /** 閉じるアニメーションのあとに呼ばれる。フォームを空に戻すときに使う。 */
  onClosed?: () => void
}
export type ConfirmDialogProps = Opening & {
  /** 質問の文。例：「『昼食』を削除しますか？」 */
  title: ReactNode
  /** 何が起こるか、元に戻せるか。 */
  description?: ReactNode
  /** ボタンには動作を書く。例：「削除」。「OK」とは書かない。 */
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
  /** アイコンは文字の前に置く：<MenuItem onSelect={…}><Pencil />名前を変更</MenuItem> */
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
  /** 例：{ label: '元に戻す', onAction: () => … } */
  action?: { label: string; onAction: () => void }
}

export type TabsProps<Value extends string> = {
  /** 読み上げ用の名前。例：「表示」。 */
  label: string
  items: readonly { value: Value; label: ReactNode; content: ReactNode }[]
  value?: Value
  /** 既定は先頭。 */
  defaultValue?: Value
  onChange?: (value: Value) => void
}
/** 絞り込みの選択肢1つ。文字列だけなら、値と表示が同じになる。colorは文字の前に色の点を付ける。リストの同じ分類のTileと同じ色にする。 */
export type FilterOption<Value extends string> =
  Value | { value: Value; label?: ReactNode; count?: number; color?: ColorName }
export type FilterBarProps<Value extends string> = {
  /** 読み上げ用の名前。例：「カテゴリ」。 */
  label: string
} & (
  | { options: readonly FilterOption<Value>[]; data?: never; column?: never }
  /** 選択肢と件数を、データのこの列から作る。dataに渡せるものはグラフと同じ。 */
  | { data: ChartData; column: string; options?: never }
) &
  (
    | { multiple?: false; value: Value | null; onChange: (value: Value | null) => void }
    | { multiple: true; value: readonly Value[]; onChange: (value: Value[]) => void }
  )
export type DateBarProps = {
  /** 読み上げ用の名前。例：「日付」。 */
  label: string
  /** 2026-04-01のような文字列。各行の日付の列をそのまま渡す。順番や重複は気にしなくてよく、空は無視する。最初の日から最後の日まで、毎日を並べる。 */
  dates: readonly unknown[]
  /** 選択中の日。空の文字列か一覧にない日なら、自動で今日（なければ最初の日）を選び、onChangeを呼ぶ。 */
  value: string
  onChange: (date: string) => void
}
export type Column<Item> = {
  /** 行ごとのボタンの列なら「操作」と書く。最後の列に置き、小さいButtonのaria-labelにどの行かを書く。 */
  label: string
  cell: (item: Item) => ReactNode
  /** 右寄せ。数字の桁がそろう。 */
  number?: boolean
}
export type TableProps<Item> = {
  /** 読み上げ用の名前。例：「支出」。 */
  label: string
  /** 最初の列は、その行の名前。1行が1人なら、名前の前にAvatarを置く。スマホでは、各行が2行で表示される。 */
  columns: readonly Column<Item>[]
  rows: readonly Item[]
  rowKey: (item: Item) => string
  /** 行が1つもないときに表示する。普通はEmptyState。 */
  empty?: ReactNode
  /** 行を押したときの処理。普通はDetailで詳細を開く。行全体が押せるので、最初の列にボタンは置かない。 */
  onRowClick?: (item: Item) => void
  /** 今見ている行のrowKey。 */
  current?: string | null
  /** グループの名前。例：日付。隣どうしで名前が同じ行が1つのグループになるので、先に並べ替えておく。 */
  group?: (item: Item) => string
  /** グループ名の右の文字。例：小計。 */
  groupTotal?: (items: readonly Item[]) => ReactNode
}
export type ListProps = {
  /** 読み上げ用の名前。 */
  label: string
  /** ListItem。 */
  children: ReactNode
}
export type ListItemProps = {
  title: ReactNode
  /** タイトルの下の小さい文字。短いものを1つか2つだけ。いくつもの品目（1件の注文の中身など）は、ここに並べて書かずDetailListを使う。 */
  meta?: ReactNode
  /** 目で追いやすいように、どの行にも付ける：Tile（分類）、Avatar（人）、Image（作品や商品）、AinaIcon。 */
  icon?: ReactNode
  /** 右端の大きく太い数値や短い文字。例：formatNumber(45, 'money')。比べたり探したりする数値はmetaに書かず、ここに渡す。 */
  value?: ReactNode
  /** 右側のボタン、Badge、Menu、または変更するとすぐ保存するNumberStepper。 */
  actions?: ReactNode
  /** 行を押したときの処理。ふつうはDetailで詳細を開く。 */
  onClick?: () => void
  /** 今開いている行。 */
  current?: boolean
}
export type TileProps = {
  /** 同じ分類にはいつも同じ色を使う。 */
  color: ColorName
  /** 1文字、またはAinaIcon。 */
  children: ReactNode
}
export type TimelineProps = {
  /** 読み上げ用の名前。 */
  label: string
  /** TimelineItemを直接入れる。渡した順番で並ぶ。 */
  children: ReactNode
  /** 今の時刻。例：'10:20'。過ぎたものは薄く、今のものには印が付く。1日の予定だけに使い、今日でなければ渡さない。 */
  now?: string
}
export type TimelineItemProps = {
  /** 09:30、2026-04-01、2026-04-01T09:30のどれか。日付の列の値をそのまま渡す。日付だけなら、日と曜日を大きく出す。ほかの文字はそのまま表示する。 */
  time?: ReactNode
  /**
   * 何時まで。例：'10:30'。日をまたぐなら翌日の時刻。「10:30まで」と小さく出るので、metaには書かない。
   * lookがstoryかposterなら、線が時間の長さになる。
   */
  until?: string
  title: ReactNode
  meta?: ReactNode
  /** AinaIcon、または作品のImage。 */
  icon?: ReactNode
  actions?: ReactNode
  /** タイトルを押したときの処理。 */
  onClick?: () => void
  children?: ReactNode
}
export type CardProps = {
  title?: ReactNode
  meta?: ReactNode
  /** メインカラーの面。この画面で一番大事なことに使い、1画面に1つまで。特に大事なものがなければ付けない。中の文字、線、ボタン、グラフの色は自動で変わる。 */
  main?: boolean
  icon?: ReactNode
  /** どの部品も入れられ、上から順に並ぶ。Stat、Divider、DetailList、Grid、グラフ、Buttonなど。Cardは入れない。 */
  children?: ReactNode
  /** カード全体が押せるようになる。中にボタンを置かない。 */
  onClick?: () => void
}
export type BadgeProps = { tone?: Tone; children: ReactNode }

export type ImageProps = Omit<ComponentProps<'img'>, 'src' | 'alt'> & {
  /** 画像のURL。ないときや読み込めないときは、代わりの表示が出る。 */
  src?: string | null
  /** 何の画像か。飾りだけなら空の文字列。 */
  alt: string
  /** 幅と高さの比。既定は4/3。はみ出した部分は切り取る。 */
  ratio?: string
}
export type GalleryImage = { src: string; alt?: string; caption?: ReactNode }
export type GalleryProps = {
  /** 読み上げ用の名前。例：「旅行の写真」。 */
  label: string
  /** URL、または説明付きの画像。 */
  images: readonly (string | GalleryImage)[]
  /** 画像が1枚もないときに表示する。 */
  empty?: ReactNode
}
export type LoadingProps = {
  /** 内容の形をした灰色のブロック：リスト（既定）、カード、数値カード、文章。spinnerはスピナーと文字で、押してから始まる処理に使う。 */
  of?: 'list' | 'cards' | 'stats' | 'text' | 'spinner'
  /** ブロックの数。既定は3。 */
  count?: number
  children?: ReactNode
}

/** numberは12,345、moneyはNT$12,345（常に台湾ドル）、percentは45%（値は45）。ほかの単位は関数で渡す：(n) => `${n.toLocaleString('ja')}円` */
export type NumberFormat = 'number' | 'money' | 'percent' | ((value: number) => string)
export type GridProps = {
  /**
   * small（既定）はStatや小さいカード用。largeはグラフ用で、Sectionを2つ左右に並べると見出しと面がそろう。
   * splitは左が狭く右が広い2つ用。左にStatで右にグラフ、左にImageで右にStackなど。
   * 幅が足りなければ自動で折り返す。スマホでは1列。
   */
  size?: 'small' | 'large' | 'split'
  /** スマホでの列数。既定は1列。2は短い数値（Stat）、小さいカード、画像と文字のsplit用。3はポスターや表紙など縦長の小さい画像か、とても短いStat3つ用。グラフや長い内容には使わない。 */
  phoneColumns?: 2 | 3
  children: ReactNode
}
export type StatProps = {
  label: string
  /** この画面で一番大事な数値。一番大きく出る。1画面に1つ。変わるのは大きさだけなので、メインカラーの背景にするならCardのmainに入れる。 */
  main?: boolean
  /**
   * 数値、または数えない短い文字。時刻の'18:00'や名前など。'18:00 夕食'と続けて書くと、数字が大きく、後ろの文字は一回り小さくなり、ひとまとまりに読める。
   * nullとundefinedは「—」と表示する。読み込み中や値がないときに使う。
   */
  value: number | string | null | undefined
  format?: NumberFormat
  /** 前と比べてどれだけ増えたか、減ったか。表示形式はvalueと同じ。 */
  change?: number
  /** 何と比べたか。例：「先月比」。 */
  changeLabel?: string
  /** 増えるのが良いことか悪いことか。これで色が決まる。支出はdown。 */
  better?: 'up' | 'down'
  /** 下の小さい文字。 */
  meta?: ReactNode
}
export type ProgressProps = {
  label: string
  /** 0から100。100を超えると、超過と表示する。nullは、どれだけかかるかまだわからないとき。 */
  value: number | null
  /** 右側の文字。例：「8,200円 / 10,000円」。既定はパーセント。 */
  detail?: ReactNode
}
/**
 * グラフのデータ。検索結果を変換せず、そのまま渡す：
 * useRowsのdata、query()やsql()の戻り値、または自分で作った[{ カテゴリ: '食費', 金額: 1200 }]。nullとundefinedは読み込み中を表す。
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
  /** グラフのタイトル。例：「カテゴリ別の支出」。 */
  title: string
  data: ChartData
  /** 分類または時間の列の名前。この列の値が同じ行は合計する。 */
  x: string
  /** 数値の列の名前。配列なら複数の系列になる。最大6つで、単位は同じにする。 */
  y: string | readonly string[]
  format?: NumberFormat
  /** データがないときの文字。 */
  empty?: ReactNode
}
export type BarChartProps = ChartProps & {
  /** 注目する棒のx。例：'2026-12'、'食費'。ほかの棒は薄くなる。系列が1つのときだけ使う。 */
  main?: string
  /**
   * 棒を押したときの処理。その棒のxを受け取る。ふつうは保存してmainに渡す。なければ押せない。
   * xが日付で1本ずつ並べきれないときは月ごとに合計し、'2026-12'を受け取る。
   */
  onPick?: (x: string) => void
}
export type BreakdownProps = {
  /** スクリーンリーダーが読む名前。例：「今年のお金」。目に見える大きな数値は、前にStatを置く。 */
  label: string
  /** 合わせて全体になる部分。並べたい順に渡す。valueは0以上の数値。colorがなければ濃淡で分け、渡せば同じ分類のTileと同じ色になる。 */
  parts: readonly { label: string; value: number; color?: ColorName }[]
  /** 注目する部分のlabel。例：「残り」。太字になり、colorがなければメインカラーになる。 */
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
  /** 1つの文。例：「支出はまだありません」。 */
  title: ReactNode
  /** 次に何ができるか。 */
  children?: ReactNode
  action?: ReactNode
}

export type PageProps = {
  title: ReactNode
  description?: ReactNode
  /** タイトルの右のボタン。 */
  actions?: ReactNode
  /** Navを1つ。広い画面では左側、スマホでは一番上の横1列になる。 */
  nav?: ReactNode
  /** 前のページ。2階層目の画面だけに渡す。 */
  back?: { label: string; onClick: () => void }
  /** メインの画像。Imageかsvgを1つ、飾りとして。lookがstoryかposterのときだけ表示する。posterで渡さなければAPPのアイコンになる。 */
  cover?: ReactNode
  /** narrowは760px（既定。文章やフォーム向け）、wideは1120px（表、カード、ダッシュボード向け）、fullは画面の幅いっぱい。 */
  width?: 'narrow' | 'wide' | 'full'
  children: ReactNode
}
export type AsideProps = {
  /** SectionとDetail。lookがtoolかstoryの広い画面では横に並び、ほかは書いた位置に出る。 */
  children: ReactNode
}
/** 1件を選んだときだけ置く。一覧の横に並び、入らないとき、lookがposterのときはダイアログになる。 */
export type DetailProps = {
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  children: ReactNode
}
export type SectionProps = { actions?: ReactNode; children: ReactNode } & (
  | { title: ReactNode; date?: never }
  /** 2026-12-27：左に日と曜日を大きく出す。今月でなければ月も付く。日付のある記録は1日に1つ使い、中にその日のListを入れる。 */
  | { date: string; title?: never }
)
export type NavProps = {
  /** 読み上げ用の名前。サイドバーの上にも表示する。 */
  label: string
  /** NavItem。 */
  children: ReactNode
}
export type NavItemProps = {
  /** 今いるページ。 */
  current?: boolean
  onClick: () => void
  children: ReactNode
}
export type InlineProps = ComponentProps<'div'> & {
  /** 右寄せ。ダイアログやフォームのボタンに使う。 */
  end?: boolean
}

export type AinaIconProps = Omit<ComponentProps<'svg'>, 'name' | 'children'> & {
  /** Ainaのプロジェクトのアイコンと同じ名前。例：map-point。文字列を直接書く。間違っていると、ビルドのときに似た名前が出る。 */
  name: string
  /** アイコンだけで意味を表し、横に文字がないときの、読み上げ用の名前。 */
  label?: string
}

/** コンポーネント自身の文字、日付、数字は、既定では繁体字中国語。日本語のアプリはコードの1行目に document.documentElement.lang = 'ja' と書く（ほかは'en'、'zh-CN'）。format="money"は常に台湾ドル。円はformat={(n) => `${n.toLocaleString('ja')}円`} */
export interface Ui {
  /** ページの外枠：タイトル、右のボタン、サイドバー、内容。どのアプリも一番外側はこれ。
   * @example <Page title="支出" actions={<Button variant="primary">追加</Button>}>…</Page> */
  Page(props: PageProps): ReactElement
  /** 小見出し付きの区切り。日付のある記録はdateを渡す。
   * @example <Section date="2026-12-27">…</Section> */
  Section(props: SectionProps): ReactElement
  /** メインの内容の横に置くもの。Pageに直接入れ、1ページに1つ。
   * @example <Aside><Section title="買うもの">…</Section></Aside> */
  Aside(props: AsideProps): ReactElement
  /** 選んだ1件の詳細。Asideに入れる。
   * @example <Detail title="昼食" onClose={() => {}}>…</Detail> */
  Detail(props: DetailProps): ReactElement
  /** ページを切り替えるサイドバー。Pageのnavに渡す。中はNavItem。
   * @example <Nav label="旅程"><NavItem current onClick={() => {}}><CalendarDays />全部</NavItem></Nav> */
  Nav(props: NavProps): ReactElement
  NavItem(props: NavItemProps): ReactElement
  /** 横並び。入らなければ折り返す。ツールバーやボタンの列に。endで右寄せ。
   * @example <Inline><Input type="search" aria-label="検索" /><Button>書き出す</Button></Inline> */
  Inline(props: InlineProps): ReactElement
  /** 縦並び。項目の間が空く。
   * @example <Stack><Notice>…</Notice><Card title="合計">…</Card></Stack> */
  Stack(props: ComponentProps<'div'>): ReactElement
  /** 格子状。スマホでは1列。Stat、Card、グラフ用。短い数値カードはphoneColumnsを指定すると、スマホでも横に並ぶ。
   * @example <Grid phoneColumns={2}><Stat label="日数" value={4} /></Grid> */
  Grid(props: GridProps): ReactElement

  /** 物を表す塗りつぶしアイコン：分類、場所、リストの行。ボタンや操作はlucide-react。
   * @example <AinaIcon name="map-point" /> */
  AinaIcon(props: AinaIconProps): ReactElement | null
  /** アイコンは文字の前に置く。
   * @example <Button variant="primary" onClick={() => {}}><Plus />追加</Button> */
  Button<V extends ButtonVariant = 'default'>(props: Fixed<ButtonProps, V>): ReactElement
  /** ボタンの形のリンク。ダウンロードや別ページ用。
   * @example <ButtonLink href={fileUrl(file, { download: true })}><Download />ダウンロード</ButtonLink> */
  ButtonLink<V extends ButtonVariant = 'default'>(props: Fixed<ButtonLinkProps, V>): ReactElement
  /** アイコンだけのボタン。labelは読み上げ用。
   * @example <IconButton label="昼食を削除" onClick={() => {}}><Trash2 /></IconButton> */
  IconButton(props: IconButtonProps): ReactElement

  /** FormDataが直接届く。送信ボタンにはtype="submit"が必要。
   * @example <Form onSubmit={(data, form) => { console.log(data.get('name')); form.reset() }}>…</Form> */
  Form(props: FormProps): ReactElement
  /** 入力欄のラベル、説明、エラー。下のどの入力も囲める。
   * @example <Field label="名前" hint="ほかの人にも表示"><Input name="name" required /></Field> */
  Field(props: FieldProps): ReactElement
  /** 1行の入力。標準のinputと同じ。
   * @example <Input type="number" name="amount" min={0} /> */
  Input(props: InputProps): ReactElement
  /** 複数行の入力。内容に合わせて伸びる。
   * @example <Textarea name="note" rows={3} /> */
  Textarea(props: TextareaProps): ReactElement
  /** 選択メニュー。中にoption。
   * @example <Select name="kind"><option>食費</option><option>交通費</option></Select> */
  Select(props: SelectProps): ReactElement
  /** 日付を1つ。値は2026-04-01。timeで時刻も選ぶ。開始日と終了日はDateRangeInput。
   * @example <DateInput name="date" defaultValue="2026-04-01" /> */
  DateInput(props: DateInputProps): ReactElement
  /** 横に文字が付く。
   * @example <Checkbox name="paid">支払済み</Checkbox> */
  Checkbox(props: CheckboxProps): ReactElement
  /** 「オン」「許可」など、押すとすぐ効く設定に。文字は右。フォームで送信するならCheckbox。
   * @example <Switch defaultChecked onChange={(e) => console.log(e.currentTarget.checked)}>毎日通知</Switch> */
  Switch(props: CheckboxProps): ReactElement
  /** 2〜5個から1つ。全部見える。それ以上はSelect。
   * @example <RadioGroup label="分け方" name="split" defaultValue="even" options={[{ value: 'even', label: '割り勘' }, { value: 'one', label: '1人が払う' }]} /> */
  RadioGroup<Value extends string>(props: RadioGroupProps<Value>): ReactElement
  /** ファイル選択。ドラッグと貼り付けもできる。
   * @example <FileDrop accept=".csv" onFiles={([file]) => console.log(file?.name)} /> */
  FileDrop(props: FileDropProps): ReactElement

  /** 追加や編集など、集中する作業に。右上に閉じるボタンあり。
   * @example <Dialog trigger={<Button>追加</Button>} title="支出を追加">…<Inline end><DialogClose>キャンセル</DialogClose></Inline></Dialog> */
  Dialog(props: DialogProps): ReactElement
  DialogClose(props: ButtonProps): ReactElement
  /** 実行前の再確認。アプリで動かないブラウザのconfirm()の代わり。
   * @example <ConfirmDialog trigger={<Button danger>削除</Button>} title="「昼食」を削除しますか？" confirm="削除" danger onConfirm={() => {}} /> */
  ConfirmDialog(props: ConfirmDialogProps): ReactElement
  /** ボタンで開くメニュー。中はMenuItem、MenuLabel、MenuSeparator。
   * @example <Menu trigger={<IconButton label="その他"><Ellipsis /></IconButton>}><MenuItem onSelect={() => {}}><Pencil />編集</MenuItem></Menu> */
  Menu(props: MenuProps): ReactElement
  MenuItem(props: MenuItemProps): ReactElement
  MenuLabel(props: { children: ReactNode }): ReactElement
  MenuSeparator(): ReactElement
  /** ボタンの横の小さいパネル。絞り込みや補足に。
   * @example <Popover trigger={<Button>絞り込み</Button>} title="絞り込み">…</Popover> */
  Popover(props: PopoverProps): ReactElement
  /** 完了の通知。数秒で消える。どこからでも呼べ、部品の配置は不要。
   * @example <Button onClick={() => toast('追加しました', { type: 'success' })}>追加</Button> */
  toast(title: string, options?: ToastOptions): void

  /** ページを移らずに内容を切り替える。
   * @example <Tabs label="表示" items={[{ value: 'list', label: '一覧', content: <p>…</p> }, { value: 'map', label: '地図', content: <p>…</p> }]} /> */
  Tabs<Value extends string>(props: TabsProps<Value>): ReactElement
  /** 絞り込み。1行のまま横スクロール。null（multipleは空の配列）は「すべて」。行は自分で絞る：rows.filter((r) => !kind || r.cells['カテゴリ'] === kind)。
   * @example <FilterBar label="カテゴリ" data={data} column="カテゴリ" value={null} onChange={() => {}} /> */
  FilterBar<Value extends string = string>(props: FilterBarProps<Value>): ReactElement
  /** 連続した日から1日を選ぶ。上が曜日、下が日付。
   * @example <DateBar label="日付" dates={data?.rows.map((r) => r.cells['日付']) ?? []} value="" onChange={() => {}} /> */
  DateBar(props: DateBarProps): ReactElement
  /** 列ごとに見比べる表。ほかはList。
   * @example <Table label="支出" columns={[{ label: '名前', cell: (r) => r.cells['名前'] }]} rows={data?.rows ?? []} rowKey={(r) => r.rowId} /> */
  Table<Item>(props: TableProps<Item>): ReactElement
  /** 中はListItem。1行に品目がいくつもあるなら、CardとDetailList。
   * @example <List label="支出"><ListItem icon={<Tile color="orange">麺</Tile>} title="うどん" value="860円" /></List> */
  List(props: ListProps): ReactElement
  ListItem(props: ListItemProps): ReactElement
  /** 分類を表す色の四角。ListItemのiconに使う。
   * @example <Tile color="teal">コ</Tile> */
  Tile(props: TileProps): ReactElement
  /** 旅程や記録を時間順に。中はTimelineItem。
   * @example <Timeline label="旅程"><TimelineItem time="09:00" title="清水寺" meta="拝観料500円" /></Timeline> */
  Timeline(props: TimelineProps): ReactElement
  TimelineItem(props: TimelineItemProps): ReactElement
  /** 比率を固定した画像。読めないときは代わりの表示。
   * @example <Image src={fileUrl(file)} alt="清水寺" /> */
  Image(props: ImageProps): ReactElement
  /** 画像の一覧。スマホでも横に2枚以上。押すと拡大し、左右に送れる。captionは写真の下に出る文字。
   * @example <Gallery label="写真" images={[{ src: fileUrl(file), alt: '夕方の清水寺', caption: '清水寺' }]} /> */
  Gallery(props: GalleryProps): ReactElement
  /** 中身を自由に組み合わせる面。複数ならGridに入れる。
   * @example <Card main><Stat main label="次の予定" value="18:00 夕食" /><Divider /></Card> */
  Card(props: CardProps): ReactElement
  /** Cardの中を2つに分ける線。 */
  Divider(): ReactElement
  /** 状態や分類を示す小さいラベル。
   * @example <Badge tone="warning">未確認</Badge> */
  Badge(props: BadgeProps): ReactElement

  /** 大きな数値。変化も出せる。CardかGridに入れる。
   * @example <Stat label="支出合計" value={48200} format="money" change={-3200} changeLabel="予算比" better="down" /> */
  Stat(props: StatProps): ReactElement
  /** 進み具合のバー。予算の使用率にも。
   * @example <Progress label="宿泊" value={82} detail="8,200円 / 10,000円" /> */
  Progress(props: ProgressProps): ReactElement
  /** 大小を比べる棒グラフ。xが日付なら縦棒、分類なら1行に1本。useRowsやsqlの結果をそのまま渡す。同じxは合計する。
   * @example <BarChart title="カテゴリ別の支出" data={data} x="カテゴリ" y="金額" format="money" /> */
  BarChart(props: BarChartProps): ReactElement
  /** 全体の内訳を、区切った1本の棒で見せる。
   * @example <Breakdown label="予算" parts={[{ label: '宿泊', value: 600 }, { label: '残り', value: 400 }]} main="残り" format="money" /> */
  Breakdown(props: BreakdownProps): ReactElement
  /** 変化を見る折れ線グラフ。データはBarChartと同じ。
   * @example <LineChart title="毎日の支出" data={data} x="日付" y="金額" format="money" /> */
  LineChart(props: ChartProps): ReactElement
  /** Statやグラフと同じ書式の数値。表の中で使う。
   * @example <Badge>{formatNumber(12800, 'money')}</Badge> */
  formatNumber(value: number, format?: NumberFormat): string

  /** 画面に残る説明、警告、エラー。
   * @example <Notice tone="danger">読み込めません。再試行してください。</Notice> */
  Notice(props: NoticeProps): ReactElement
  /** 読み込み中に、内容の形の灰色ブロックを出す。最初（dataがnullの間）だけ。再読み込みでは元の内容を残す。
   * @example <Loading of="cards" /> */
  Loading(props: LoadingProps): ReactElement
  /** 内容がまだない場所に置く：1文と、最初の操作のボタン。
   * @example <EmptyState title="支出はまだありません" action={<Button><Plus />記録</Button>} /> */
  EmptyState(props: EmptyStateProps): ReactElement

  /** 横に送る写真やカード。重要な内容は置かない。
   * @example <Carousel label="名所">…</Carousel> */
  Carousel(props: CarouselProps): ReactElement
  /** 名前と値：1件の明細と小計。品目がいくつもある人や注文は、1品目1行、最後の行は合計。1行の文にまとめない。
   * @example <Card title="美咲"><DetailList><DetailRow label="入場券 × 2">1,000円</DetailRow><DetailRow label="合計" strong>1,000円</DetailRow></DetailList></Card> */
  DetailList(props: DetailListProps): ReactElement
  DetailRow(props: DetailRowProps): ReactElement
  /** 50件を超えるリストは、50件だけ出して下にこれを置く。絞り込みがあれば先に絞ってからslice。totalは絞ったあとの件数。
   * @example <LoadMore shown={50} total={120} onLoadMore={() => {}} /> */
  LoadMore(props: LoadMoreProps): ReactElement | null
  /** 人の画像。写真がなくても使える。人を並べるときは、必ず名前の前に置く：ListItemのiconか、表の最初の列。
   * @example <Table label="注文" columns={[{ label: '注文者', cell: (name) => <><Avatar small name={name} /> {name}</> }]} rows={['美咲', '健太']} rowKey={(name) => name} /> */
  Avatar(props: AvatarProps): ReactElement
  /** 2〜4個から1つ。大きい内容はTabs。
   * @example <SegmentedControl label="表示" options={[{ value: 'a', label: '地図' }]} /> */
  SegmentedControl<Value extends string>(props: SegmentedControlProps<Value>): ReactElement
  /** 入力して選択肢を探す：10個を超えるか、いくつも選ぶとき（multiple）。全部をCheckboxで並べない。
   * @example <SearchSelect multiple aria-label="タグ" options={['海', '登山']} value={[]} onChange={() => {}} /> */
  SearchSelect(props: SearchSelectProps): ReactElement
  /** 開始日から終了日まで。終了が開始より前にならない。DateInputを2つ置かない。欄の名前は変えられる。
   * @example <DateRangeInput startLabel="出発" endLabel="帰着" value={{ start: '', end: '' }} onChange={({ start, end }) => console.log(start, end)} /> */
  DateRangeInput(props: DateRangeInputProps): ReactElement
  /** 数量と人数。増減ボタン付きで、直接入力もできる。リストの行ではonSaveですぐ保存。金額はInput。
   * @example <NumberStepper aria-label="電池の数" min={0} value={12} onSave={async (n) => console.log(n)} /> */
  NumberStepper(props: NumberStepperProps): ReactElement
  /** 星の評価。フォームの外ではonSaveですぐ保存。表示だけならreadOnly。
   * @example <Rating label="評価" value={4} onSave={async (n) => console.log(n)} /> */
  Rating(props: RatingProps): ReactElement
  /** あまり見ない内容を折り畳む。
   * @example <Collapsible title="備考">…</Collapsible> */
  Collapsible(props: CollapsibleProps): ReactElement
  /** 今どの手順か。0から数える。
   * @example <Steps label="手順" items={['選択', '入力']} current={1} /> */
  Steps(props: StepsProps): ReactElement
}

export type CarouselProps = {
  /** 読み上げ用の名前。例：「名所」。 */
  label: string
  /** 子要素1つが1枚になる。 */
  children: ReactNode
}
export type DetailListProps = {
  /** DetailRow。 */
  children: ReactNode
}
export type DetailRowProps = {
  label: ReactNode
  /** 値。 */
  children: ReactNode
  /** 合計など、目立たせたい行。 */
  strong?: boolean
}
export type LoadMoreProps = {
  /** 今、何件表示しているか。 */
  shown: number
  /** 全部で何件あるか。useRowsのlimitは最大500なので、それより多いときはMath.min(data.total, 500)を渡し、残りは絞り込みか検索で探してもらう。 */
  total: number
  onLoadMore: () => void
}
export type AvatarProps = {
  /** 人の名前。読み上げにも使う。 */
  name: string
  /** 写真のURL。例：fileUrl(file)。読み込めないときは、名前の文字を表示する。 */
  src?: string
  small?: boolean
}
export type SegmentedControlProps<Value extends string> = {
  /** この組の名前。Fieldの中では不要。 */
  label?: string
  options: readonly { value: Value; label: ReactNode }[]
  /** 指定すると、値を自分で管理することになる。onChangeも必要。 */
  value?: Value
  /** 既定は先頭。 */
  defaultValue?: Value
  onChange?: (value: Value) => void
  /** Formで値を取り出すときの名前。 */
  name?: string
}
export type SearchSelectProps = {
  /** 文字列。値と表示が違うときは{ value, label }。 */
  options: readonly (string | { value: string; label: string })[]
  /** Formで値を取り出すときの名前。multipleではdata.getAll(name)を使う。 */
  name?: string
  /** 未選択のときの文字。 */
  placeholder?: string
  required?: boolean
  disabled?: boolean
  /** Fieldの外では必要。 */
  'aria-label'?: string
} & ( // 重複と空の選択肢は無視する。値を自分で管理していて未選択のときは、空の文字列か空の配列を渡す。undefinedだと前の選択が残る。
  | { multiple?: false; value?: string; defaultValue?: string; onChange?: (value: string) => void }
  | {
      multiple: true
      value?: readonly string[]
      defaultValue?: readonly string[]
      onChange?: (value: string[]) => void
    }
)
/**
 * どちらの日も2026-04-01のような文字列で、未選択は空の文字列。年を入力している途中では、とても古い年になることがある。
 * 間の日をすべて並べるときは、先に年が妥当か確認する。
 */
export type DateRange = { start: string; end: string }
export type DateRangeInputProps = {
  /** この組の名前。Fieldの中では不要。 */
  label?: string
  /** 2つの欄の名前。既定は「開始」「終了」。人が普段使う言葉にする。例：「出発」「帰着」。 */
  startLabel?: string
  endLabel?: string
  /** Formで開始と終了を取り出すときの名前。 */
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
/** 標準のtype="number"そのもの。value、defaultValue、onChange、name、min、max、stepも同じで、両側に増減ボタンが付く。 */
export type NumberStepperProps = Omit<ComponentProps<'input'>, 'type'> & {
  /**
   * リストで変更をすぐ保存するとき：valueにその行の今の数値を渡し、ここで書き込みのPromiseを返す。onChangeと保存ボタンは不要。
   * 続けて押したり入力したりしている間は呼ばれず、止まってから1回だけ呼ばれる。失敗すると、数値が元に戻り、下に理由が出る。
   */
  onSave?: (value: number) => Promise<unknown>
}
export type RatingProps = {
  /** この組の名前。Fieldの中では不要。 */
  label?: string
  /** 星の数。0は未評価（値を自分で管理していて値がないときも0を渡す）。readOnlyなら小数も使える。 */
  value?: number
  defaultValue?: number
  onChange?: (value: number) => void
  /** フォームの外ではこれを使う。押すとすぐ保存する：valueにその行の今の評価を渡し、ここで書き込みのPromiseを返す。失敗すると、星が元に戻り、理由が出る。 */
  onSave?: (value: number) => Promise<unknown>
  /** Formで値を取り出すときの名前。 */
  name?: string
  /** 既定は5。 */
  max?: number
  readOnly?: boolean
  required?: boolean
}
export type CollapsibleProps = {
  title: ReactNode
  /** 最初から開いておく。 */
  defaultOpen?: boolean
  children: ReactNode
}
export type StepsProps = {
  /** 読み上げ用の名前。例：「予約の進み具合」。 */
  label: string
  /** 各手順の名前。順番どおりに。 */
  items: readonly ReactNode[]
  /** 今どの手順か。最初の手順が0。手順の数と同じなら、すべて完了。 */
  current: number
}
