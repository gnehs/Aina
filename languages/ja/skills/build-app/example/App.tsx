import { database, me, type QueryOptions, type Row, useRows } from '@aina/sdk'
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogClose,
  EmptyState,
  Field,
  FilterBar,
  Form,
  IconButton,
  Inline,
  Input,
  List,
  ListItem,
  Loading,
  LoadMore,
  Notice,
  NumberStepper,
  Page,
  Select,
  Stack,
  Stat,
  Tile,
  type TileProps,
  toast,
} from '@aina/ui'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

const library = 'nd_…'
const books = database(library).table('本')
const states = ['読みたい', '読書中', '読了']
// 左の色でステータスがわかるので、目で追うだけで見分けられます。
const colors: Record<string, TileProps['color']> = { 読みたい: 'gray', 読書中: 'orange', 読了: 'teal' }
const newestFirst: QueryOptions = { sort: [{ column: '読了日', direction: 'desc' }], limit: 500 }

const today = () => new Date().toLocaleDateString('sv')

/** 書き込みます。失敗したときは、そのまま人に見せられる理由を返します。 */
const tryTo = (write: Promise<unknown>): Promise<string | null> =>
  write.then(
    () => null,
    (e) => (e instanceof Error ? e.message : String(e)),
  )

function AddBook({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // 失敗してもダイアログは閉じず、入力した内容を残します。
  async function add(data: FormData) {
    const タイトル = String(data.get('title')).trim()
    const 著者 = String(data.get('author')).trim() || null
    const failed = await tryTo(books.insert({ タイトル, 著者, ステータス: '読みたい' }))
    setProblem(failed)
    if (failed) return
    setOpen(false)
    onAdded()
  }
  const button = (
    <Button variant="primary">
      <Plus />
      本を追加
    </Button>
  )
  return (
    <Dialog trigger={button} title="本を追加" open={open} onOpenChange={setOpen} onClosed={() => setProblem(null)}>
      <Form onSubmit={add}>
        <Field label="タイトル">
          <Input name="title" required />
        </Field>
        <Field label="著者（任意）">
          <Input name="author" />
        </Field>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <Inline end>
          <DialogClose>キャンセル</DialogClose>
          <Button type="submit" variant="primary">
            リストに追加
          </Button>
        </Inline>
      </Form>
    </Dialog>
  )
}

function Book({ row, canWrite, onChanged }: { row: Row; canWrite: boolean; onChanged: () => void }) {
  const { タイトル, 著者, ステータス, 読んだ章, 読了日 } = row.cells
  const name = String(タイトル ?? 'タイトルなし')
  const chapter = Number(読んだ章 ?? 0)
  const [busy, setBusy] = useState(false)
  async function save(write: Promise<unknown>) {
    setBusy(true)
    const failed = await tryTo(write)
    setBusy(false)
    if (failed) toast(failed, { type: 'error' })
    onChanged()
  }
  const move = (to: string) => save(books.update(row.rowId, { ステータス: to, 読了日: to === '読了' ? today() : null }))
  return (
    <ListItem
      icon={<Tile color={colors[String(ステータス)] ?? 'gray'}>{name.slice(0, 1)}</Tile>}
      title={name}
      meta={[著者, ステータス === '読書中' && `第${chapter}章まで`, 読了日 && `${読了日}に読了`]
        .filter(Boolean)
        .join('・')}
      actions={
        canWrite ? (
          <>
            {ステータス === '読書中' && (
              <NumberStepper
                aria-label={`${name}：読んだ章`}
                min={0}
                value={chapter}
                onSave={(n) => books.update(row.rowId, { 読んだ章: n })}
              />
            )}
            <Select
              aria-label={`${name}のステータス`}
              value={String(ステータス ?? '')}
              disabled={busy}
              onChange={(e) => void move(e.currentTarget.value)}
            >
              {!ステータス && <option value="">未設定</option>}
              {states.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <ConfirmDialog
              trigger={
                <IconButton label={`${name}を削除`} disabled={busy}>
                  <Trash2 />
                </IconButton>
              }
              title={`「${name}」を削除しますか？`}
              confirm="削除"
              danger
              onConfirm={() => void save(books.remove(row.rowId))}
            />
          </>
        ) : (
          ステータス
        )
      }
    />
  )
}

export function App() {
  const { data, error, refresh } = useRows({ database: library, table: '本' }, newestFirst)
  const [canWrite, setCanWrite] = useState(false)
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  useEffect(() => {
    void me().then((m) => setCanWrite(m.canWrite))
  }, [])
  // 先に絞り込んでから切り出します。逆にすると、まだ表示していない本が絞り込みから漏れます。
  const found = data?.rows.filter((row) => !state || row.cells['ステータス'] === state) ?? []
  return (
    <Page title="読書リスト" actions={canWrite && <AddBook onAdded={refresh} />}>
      <Stack>
        {error && <Notice tone="danger">{error.message}</Notice>}
        {!data && !error && <Loading />}
        {data?.total === 0 && (
          <EmptyState title="本はまだありません">{canWrite && '読みたい本を追加しましょう。'}</EmptyState>
        )}
        {data && data.total > 0 && (
          <>
            <Stat
              main
              label="今年読んだ本"
              value={
                data.rows.filter((row) => String(row.cells['読了日'] ?? '').startsWith(today().slice(0, 4))).length
              }
              format={(n) => `${n}冊`}
            />
            <FilterBar label="ステータス" data={data} column="ステータス" value={state} onChange={setState} />
            {found.length === 0 && <EmptyState title={`「${state}」の本はありません`} />}
            <List label="読書リスト">
              {found.slice(0, count).map((row) => (
                <Book key={row.rowId} row={row} canWrite={canWrite} onChanged={refresh} />
              ))}
            </List>
            <LoadMore
              shown={Math.min(count, found.length)}
              total={found.length}
              onLoadMore={() => setCount(count + 50)}
            />
            {data.total > data.rows.length && (
              <Notice>
                全{data.total}冊のうち、ここに表示できるのは最近の{data.rows.length}冊だけです。
              </Notice>
            )}
          </>
        )}
      </Stack>
    </Page>
  )
}
