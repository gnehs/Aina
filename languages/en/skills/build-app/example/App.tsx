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
const books = database(library).table('Books')
const states = ['Want to read', 'Reading', 'Finished']
// The color of the tile says the status, so people see it as they scan.
const colors: Record<string, TileProps['color']> = { 'Want to read': 'gray', Reading: 'orange', Finished: 'teal' }
const newestFirst: QueryOptions = { sort: [{ column: 'Date finished', direction: 'desc' }], limit: 500 }

const today = () => new Date().toLocaleDateString('sv')

/** Writes, and if that fails, returns a reason you can show to people as it is. */
const tryTo = (write: Promise<unknown>): Promise<string | null> =>
  write.then(
    () => null,
    (e) => (e instanceof Error ? e.message : String(e)),
  )

function AddBook({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // When it fails, the dialog stays open and keeps what was typed.
  async function add(data: FormData) {
    const title = String(data.get('title')).trim()
    const author = String(data.get('author')).trim() || null
    const failed = await tryTo(books.insert({ Title: title, Author: author, Status: 'Want to read' }))
    setProblem(failed)
    if (failed) return
    setOpen(false)
    onAdded()
  }
  const button = (
    <Button variant="primary">
      <Plus />
      Add book
    </Button>
  )
  return (
    <Dialog trigger={button} title="Add a book" open={open} onOpenChange={setOpen} onClosed={() => setProblem(null)}>
      <Form onSubmit={add}>
        <Field label="Title">
          <Input name="title" required />
        </Field>
        <Field label="Author (optional)">
          <Input name="author" />
        </Field>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <Inline end>
          <DialogClose>Cancel</DialogClose>
          <Button type="submit" variant="primary">
            Add to list
          </Button>
        </Inline>
      </Form>
    </Dialog>
  )
}

function Book({ row, canWrite, onChanged }: { row: Row; canWrite: boolean; onChanged: () => void }) {
  const { Title, Author, Status, 'Current chapter': reached, 'Date finished': finished } = row.cells
  const name = String(Title ?? 'Untitled')
  const chapter = Number(reached ?? 0)
  const [busy, setBusy] = useState(false)
  async function save(write: Promise<unknown>) {
    setBusy(true)
    const failed = await tryTo(write)
    setBusy(false)
    if (failed) toast(failed, { type: 'error' })
    onChanged()
  }
  const move = (to: string) =>
    save(books.update(row.rowId, { Status: to, 'Date finished': to === 'Finished' ? today() : null }))
  return (
    <ListItem
      icon={<Tile color={colors[String(Status)] ?? 'gray'}>{name.slice(0, 1)}</Tile>}
      title={name}
      meta={[Author, Status === 'Reading' && `Chapter ${chapter}`, finished && `Finished ${finished}`]
        .filter(Boolean)
        .join(' · ')}
      actions={
        canWrite ? (
          <>
            {Status === 'Reading' && (
              <NumberStepper
                aria-label={`Current chapter of ${name}`}
                min={0}
                value={chapter}
                onSave={(n) => books.update(row.rowId, { 'Current chapter': n })}
              />
            )}
            <Select
              aria-label={`Status of ${name}`}
              value={String(Status ?? '')}
              disabled={busy}
              onChange={(e) => void move(e.currentTarget.value)}
            >
              {!Status && <option value="">Not set</option>}
              {states.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <ConfirmDialog
              trigger={
                <IconButton label={`Delete ${name}`} disabled={busy}>
                  <Trash2 />
                </IconButton>
              }
              title={`Delete “${name}”?`}
              confirm="Delete"
              danger
              onConfirm={() => void save(books.remove(row.rowId))}
            />
          </>
        ) : (
          Status
        )
      }
    />
  )
}

export function App() {
  const { data, error, refresh } = useRows({ database: library, table: 'Books' }, newestFirst)
  const [canWrite, setCanWrite] = useState(false)
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  useEffect(() => {
    void me().then((m) => setCanWrite(m.canWrite))
  }, [])
  // Filter first, then slice. Otherwise the filter misses books that aren't listed yet.
  const found = data?.rows.filter((row) => !state || row.cells.Status === state) ?? []
  return (
    <Page title="My reading list" actions={canWrite && <AddBook onAdded={refresh} />}>
      <Stack>
        {error && <Notice tone="danger">{error.message}</Notice>}
        {!data && !error && <Loading />}
        {data?.total === 0 && (
          <EmptyState title="No books yet">{canWrite && 'Add the first book you want to read'}</EmptyState>
        )}
        {data && data.total > 0 && (
          <>
            <Stat
              main
              label="Finished this year"
              value={
                data.rows.filter((row) => String(row.cells['Date finished'] ?? '').startsWith(today().slice(0, 4)))
                  .length
              }
            />
            <FilterBar label="Status" data={data} column="Status" value={state} onChange={setState} />
            {found.length === 0 && <EmptyState title={`No books marked “${state}”`} />}
            <List label="Reading list">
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
                You have {data.total} books. You can only find the latest {data.rows.length} here.
              </Notice>
            )}
          </>
        )}
      </Stack>
    </Page>
  )
}
