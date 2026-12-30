/**
 * The spreadsheet editor: Univer in the page, kept in step with the server.
 *
 * - Edits show at once (Univer applies them locally). Each mutation is read back in its scope by the
 *   same capture() the server uses and handed to SheetSync, which owns everything about sending,
 *   retrying, conflicts and reloading (sync.ts, sync-state.ts). This class only knows Univer.
 * - Others' edits arrive with the clock of the sheet, which the page asks about every two seconds with
 *   everything else on it (state/workspace.ts). No connection to keep alive: simple and reliable for the
 *   few people and agents a project has. sheet.version is asked only where that clock is not known.
 */
// First: it must be in place before Univer's modules run.
import './csp-styles'
import './digits'
import {
  CalculationMode,
  UniverMobileUIPlugin,
  UniverSheetsCorePreset,
  UniverSheetsMobileUIPlugin,
  UniverSheetsUIPlugin,
  UniverUIPlugin,
  WorkbookCopyPermission,
  WorkbookViewPermission,
} from '@univerjs/preset-sheets-core'
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation'
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note'
import {
  AuthzIoLocalService,
  createUniver,
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
  IAuthzIoService,
  type IPresetPlugin,
  IResourceManagerService,
  LocaleType,
  UserManagerService,
} from '@univerjs/presets'
import '@univerjs/preset-sheets-core/lib/index.css'
import '@univerjs/preset-sheets-data-validation/lib/index.css'
import '@univerjs/preset-sheets-note/lib/index.css'
import { capture, portOf } from '../../../../../server/src/kinds/sheet/wire'
import { ApiError, api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { language } from '../../../language'
import { notify, reportFailure, whyOf } from '../../../state/feedback'
import { readScreen } from '../../../state/past'
import { getWorkspace, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { newId } from '../../new-id'
import { takeAhead } from './ahead'
import { pasteOverride } from './paste'
import { type Failure, SheetSync } from './sync'
import { theme } from './theme'
import { addLosses, earlierEditsSent, holdPage, type Place, placeOf, signedInAt } from './unsaved'
import { sheetWords } from './words'

const univerLanguage = ({ 'zh-TW': 'ZH_TW', en: 'EN_US', ja: 'JA_JP', 'zh-CN': 'ZH_CN' } as const)[language]

/** How often an open sheet looks whether someone else changed it, and tries again to read it. */
const POLL_MS = 2000
/** No answer after this long counts as none: the batch is sent again, and the server writes it once. */
const ANSWER_MS = 30_000
/** Edits on their way for longer than this are worth telling the person about. */
const SLOW_MS = 3000

/** The hidden element Univer takes typing from. */
const editorInput = () => document.getElementById(`__editor_${DOCS_NORMAL_EDITOR_UNIT_ID_KEY}`)

export type EditorStatus = 'loading' | 'ready' | 'failed'
/** `waiting`: edits have not reached the server and it is taking long, or nobody answers. */
/** `waiting`: not for want of trying, or for longer than it should take. */
export type Saving = 'idle' | 'saving' | 'saved' | 'waiting'

/** Menus of things a sheet in Aina does not have. The commands behind them are refused as well. */
const hiddenMenus = [
  'sheet.command.add-range-protection-from-toolbar',
  'sheet.contextMenu.permission',
  'sheet.command.add-range-protection-from-sheet-bar',
  'sheet.command.delete-worksheet-protection-from-sheet-bar',
  'sheet.command.change-sheet-protection-from-sheet-bar',
  'sheet.command.view-sheet-permission-from-sheet-bar',
]
const unsupported = /^sheet\.command\..*(protection|permission|range-theme|defined-name)|super-table|table-theme/

/** Commands that move cells, rows, columns or tabs: everything typed after one depends on it going through. */
const reordering =
  /^sheet\.command\.(insert-(row|col|multi|sheet|range)|append-row|remove-(row|col|sheet)|delete-range|move-(rows|cols|range)|copy-sheet|set-worksheet-(order|name|row-count|column-count))/

type Options = {
  readonly container: HTMLElement
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  /** The restore point to show it from, or null for the sheet as it is and becomes. */
  readonly at: RestorePointId | null
  readonly readOnly: boolean
  readonly mobile: boolean
  readonly onStatus: (s: EditorStatus) => void
  readonly onSaving: (s: Saving) => void
}

type Univer = ReturnType<typeof createUniver>

declare global {
  interface Window {
    /** The open sheet, for the browser checks in web/scripts. */
    ainaSheet?: SheetEditor
  }
}

/** For someone who can only read: no tools, no menus, no way to add a tab. A long cell is still read in the formula bar. */
const reading = {
  toolbar: false,
  contextMenu: false,
  footer: { menus: false, addSheetButtonConfig: { show: false } },
}

/**
 * What Univer asks before every edit. Its own answers yes to everything, and a moment after a workbook opens it is
 * asked again: a workbook only set to not editable takes typing from then on.
 */
class ReadingOnly extends AuthzIoLocalService {
  private readonly can = [new WorkbookViewPermission('').subType, new WorkbookCopyPermission('').subType]

  override async allowed({ actions }: Parameters<AuthzIoLocalService['allowed']>[0]) {
    return actions.map((action) => ({ action, allowed: this.can.includes(action) }))
  }
}

function boot({ container, mobile, readOnly }: Options): Univer {
  const core = UniverSheetsCorePreset({
    container,
    menu: Object.fromEntries(hiddenMenus.map((id) => [id, { hidden: true }])),
    formula: { initialFormulaComputing: CalculationMode.FORCED },
    ...(readOnly ? reading : {}),
  })
  if (mobile) {
    // The preset wires only the desktop workbench; Univer also ships a touch one.
    const swap = new Map<unknown, IPresetPlugin>([
      [UniverUIPlugin, UniverMobileUIPlugin],
      [UniverSheetsUIPlugin, UniverSheetsMobileUIPlugin],
    ])
    core.plugins = core.plugins.map((p) =>
      Array.isArray(p) ? ([swap.get(p[0]) ?? p[0], p[1]] as IPresetPlugin) : (swap.get(p) ?? p),
    )
  }
  // A phone's floating tools are the workbench's own footer, which the preset has no word for.
  if (readOnly)
    core.plugins = core.plugins.map((p) =>
      Array.isArray(p) && p[0] === UniverMobileUIPlugin ? ([p[0], { ...p[1], footer: false }] as IPresetPlugin) : p,
    )
  // The preset does not pass replacements on, and those given to createUniver only reach Univer's core.
  core.plugins = core.plugins.map((p) =>
    Array.isArray(p) && (p[0] === UniverSheetsUIPlugin || p[0] === UniverSheetsMobileUIPlugin)
      ? ([p[0], { ...p[1], override: pasteOverride }] as IPresetPlugin)
      : p,
  )
  return createUniver({
    locale: LocaleType[univerLanguage],
    theme,
    locales: { [LocaleType[univerLanguage]]: sheetWords.get() },
    presets: [core, UniverSheetsDataValidationPreset(), UniverSheetsNotePreset()],
    override: readOnly
      ? [
          [
            IAuthzIoService,
            {
              useFactory: (resources: IResourceManagerService, users: UserManagerService) =>
                new ReadingOnly(resources, users),
              deps: [IResourceManagerService, UserManagerService],
            },
          ],
        ]
      : [],
  })
}

export class SheetEditor {
  private readonly univer: Univer
  private readonly opts: Options
  private readonly sync: SheetSync<Output<'sheet.load'>['workbook']>
  private readonly hold: { release(): void }
  private readonly screen = newId()
  private readonly place: Place
  /** True while the page itself replaces the workbook, so nothing it does is sent back. */
  private quiet = false
  /** Shows what was read before it was opened, which someone may have changed since. */
  private early = false
  private poller: ReturnType<typeof setInterval> | null = null
  private slow: ReturnType<typeof setTimeout> | null = null
  private said: Saving = 'idle'
  private disposed = false
  private readonly dark = matchMedia('(prefers-color-scheme: dark)')
  private readonly onScheme = () => this.univer.univerAPI.toggleDarkMode(this.dark.matches)
  private readonly onVisible = () => {
    if (document.visibilityState !== 'visible') return this.sync.flush()
    this.sync.nudge()
    void this.poll()
  }

  constructor(opts: Options) {
    this.opts = opts
    this.place = placeOf(opts.nodeId)
    this.univer = boot(opts)
    const { univerAPI } = this.univer
    univerAPI.toggleDarkMode(this.dark.matches)
    // A key pressed on a cell does nothing; Univer would put up a dialog about it.
    if (opts.readOnly) univerAPI.setPermissionDialogVisible(false)
    this.dark.addEventListener('change', this.onScheme)
    if (!opts.mobile) opts.container.addEventListener('pointerup', this.onPointerUp)
    univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e) => {
      if (this.quiet || this.disposed || e.type !== 2) return
      const book = univerAPI.getActiveWorkbook()
      if (!book) return
      const m = capture(e.id, e.params, e.options?.onlyLocal === true, portOf(book.getWorkbook()))
      if (m) this.sync.record(m)
    })
    univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (e) => {
      if (this.quiet || this.disposed) return
      const why = unsupported.test(e.id)
        ? text.sheet.unsupported
        : this.sync.status === 'offline' && reordering.test(e.id)
          ? text.sheet.notWhileOffline
          : null
      if (!why) return
      e.cancel = true
      notify(why.title, { type: 'warning', description: why.body })
    })
    this.sync = this.connect()
    this.hold = holdPage(this.place, {
      unsaved: () => this.sync.unsaved,
      nudge: () => this.sync.nudge(),
      sendNow: () => this.sendNow(),
      drained: () => this.sync.drained(),
    })
    window.ainaSheet = this
  }

  get api() {
    return this.univer.univerAPI
  }

  /** Whether everything typed so far has reached the server. */
  get settled() {
    return !this.sync.unsaved && this.sync.state?.behind === false
  }

  private connect() {
    const target = { projectId: this.opts.projectId, nodeId: this.opts.nodeId }
    return new SheetSync<Output<'sheet.load'>['workbook']>({
      send: this.opts.readOnly
        ? null
        : async ({ basis, own, batch, mutations }) => {
            // Not under someone else's name: these wait until the person who made them is back.
            if (!signedInAt(this.place)) throw new ApiError({ code: 'unauthenticated', message: 'signed out' })
            const r = await answered(
              api.call('sheet.apply', {
                ...target,
                basis,
                own: [...own],
                screen: { id: this.screen, batch },
                mutations: [...mutations],
              }),
            )
            workspace.noteChanged()
            return r
          },
      load: async () => {
        const early = this.sync.state || this.opts.at ? null : await answered(takeAhead(this.place))
        this.early = early !== null
        // A workbook made before Univer has laid out its own frame is drawn later than one made after.
        if (early) await new Promise((done) => setTimeout(done, 0))
        const r = early ?? (await answered(readScreen(this.opts.at, 'sheet.load', target)))
        return { basis: r.basis, version: r.version, content: r.workbook }
      },
      version: async () => {
        const { clocks } = getWorkspace()
        const own = clocks[this.opts.nodeId]
        if (own !== undefined) return own
        // Through a view link only the clock of the project is known: nothing in it was written since the sheet was read.
        const all = clocks[this.opts.projectId]
        if (all !== undefined && all <= (this.sync.state?.basis ?? -1)) return all
        return (await answered(api.call('sheet.version', target))).version
      },
      failureOf: failureKind,
      show: (workbook) => {
        const first = this.sync.state === null
        this.show(workbook)
        if (!first) workspace.noteChanged()
      },
      typing: () => this.typing(),
      finishTyping: () => void this.finishTyping(),
      tab: () => this.api.getActiveWorkbook()?.getActiveSheet().getSheetName() ?? '',
      changed: () => this.onSync(),
      loadFailed: reportFailure,
      after: (ms, run) => {
        const t = setTimeout(run, ms)
        return () => clearTimeout(t)
      },
    })
  }

  private onSync() {
    const { state, status, unsaved } = this.sync
    if (state?.lost.length) {
      addLosses(this.place, state.lost)
      return this.sync.dismiss()
    }
    if (this.disposed) return
    // Rows on the screen are not where the server has them; the reload that is under way mends it.
    if (state?.stranded) this.api.getActiveWorkbook()?.setEditable(false)
    if (!unsaved && this.slow) {
      clearTimeout(this.slow)
      this.slow = null
    }
    if (unsaved && !this.slow) this.slow = setTimeout(() => this.say('waiting'), SLOW_MS)
    if (status === 'offline') this.say('waiting')
    else if (status === 'saved') this.saidSaved()
    else if (this.said !== 'waiting') this.say('saving')
  }

  private say(saving: Saving) {
    if (saving === this.said) return
    this.said = saving
    this.opts.onSaving(saving)
  }

  /** A sheet nothing was done to says nothing. */
  private saidSaved() {
    if (this.said !== 'idle') this.say('saved')
  }

  private typing() {
    return !this.disposed && this.api.getActiveWorkbook()?.isCellEditing() === true
  }

  /** Ends typing in a cell as Enter does; Univer applies it, and records it, before this returns. */
  private finishTyping(): Promise<unknown> | null {
    return this.typing() ? (this.api.getActiveWorkbook()?.endEditingAsync(true) ?? null) : null
  }

  private sendNow() {
    this.finishTyping()
    this.sync.nudge()
  }

  async start() {
    this.opts.onStatus('loading')
    try {
      // An earlier screen of this sheet may still be sending; loading first would show it without those.
      const late = setTimeout(() => !this.disposed && this.say('waiting'), SLOW_MS)
      if (!this.opts.at) await earlierEditsSent(this.place)
      clearTimeout(late)
      this.saidSaved()
      if (this.disposed) return
      await this.sync.open()
      if (this.disposed) return
      this.opts.onStatus('ready')
    } catch (error) {
      if (this.disposed) return
      this.opts.onStatus('failed')
      reportFailure(error)
      return
    }
    if (this.opts.at) return
    this.poller = setInterval(() => void this.poll(), POLL_MS)
    document.addEventListener('visibilitychange', this.onVisible)
    if (this.early) void this.poll()
  }

  /** Takes the screen away. Edits not sent yet are still sent, and the page asks before closing on them. */
  dispose() {
    const typed = this.finishTyping()
    this.sync.close()
    this.disposed = true
    this.hold.release()
    if (this.poller) clearInterval(this.poller)
    if (this.slow) clearTimeout(this.slow)
    document.removeEventListener('visibilitychange', this.onVisible)
    this.dark.removeEventListener('change', this.onScheme)
    this.opts.container.removeEventListener('pointerup', this.onPointerUp)
    if (window.ainaSheet === this) window.ainaSheet = undefined
    // Univer has recorded what was typed, and tidies up after its cell editor before this resolves.
    if (typed) void typed.finally(() => this.univer.univer.dispose())
    else this.univer.univer.dispose()
  }

  /**
   * Univer types into a hidden editor element that it focuses when the selection changes, but only
   * when it believes no editor has focus. After a load, or after focus went elsewhere on the page (a
   * button in the change list), it still believes so: a click selects a cell and the typing after it
   * goes nowhere. Focusing its editor element again restores what Univer expects.
   */
  private refocus() {
    if (this.disposed) return
    const input = editorInput()
    if (input && document.activeElement !== input && this.opts.container.contains(input))
      input.focus({ preventScroll: true })
  }

  /** After a click on the grid. Clicks on the toolbar keep their own focus. */
  private readonly onPointerUp = (e: PointerEvent) => {
    if (e.target instanceof HTMLCanvasElement) setTimeout(() => this.refocus(), 0)
  }

  /**
   * After a load, as soon as the grid is drawn: typing goes nowhere until then. Univer settles its own
   * idea of focus a moment later, hence the second time. Never takes focus from the rest of the page.
   */
  private warmFocus() {
    const focus = () => {
      const el = document.activeElement
      if (!el || el === document.body || this.opts.container.contains(el)) this.refocus()
    }
    let tries = 0
    const wait = () => {
      if (this.disposed || tries++ > 300) return
      const drawn = [...this.opts.container.querySelectorAll('canvas')].some(
        (c) => c.clientWidth > 200 && c.clientHeight > 200,
      )
      if (!drawn || !editorInput()) return void requestAnimationFrame(wait)
      this.nameSelection()
      focus()
      setTimeout(focus, 100)
    }
    wait()
  }

  /**
   * The name box and the formula bar are put in after the first cell is selected and only listen from then on, so a
   * sheet would open with a cell framed and neither saying which. Selecting it again tells them.
   */
  private nameSelection(tries = 0) {
    if (this.disposed || tries > 60) return
    const box = this.opts.container.querySelector<HTMLInputElement>('[data-u-comp="defined-name"] input')
    if (!box) return void requestAnimationFrame(() => this.nameSelection(tries + 1))
    if (!box.value && !this.typing()) this.api.getActiveWorkbook()?.getActiveRange()?.activate()
  }

  /** Shows the server's sheet, keeping the open tab, the selection and the scroll position. */
  private show(workbook: Output<'sheet.load'>['workbook']) {
    const { univerAPI } = this.univer
    const old = univerAPI.getActiveWorkbook()
    const sheet = old?.getActiveSheet()
    const keep = sheet
      ? { tab: sheet.getSheetId(), range: old?.getActiveRange()?.getRange() ?? null, scroll: sheet.getScrollState() }
      : null
    this.quiet = true
    try {
      if (old) univerAPI.disposeUnit(old.getId())
      // The server's id is the node id; Univer keys units by it.
      const book = univerAPI.createWorkbook(workbook as Parameters<typeof univerAPI.createWorkbook>[0])
      book.setEditable(!this.opts.readOnly)
      const ws = keep && book.getSheetBySheetId(keep.tab) ? book.setActiveSheet(keep.tab) : null
      if (ws && keep) {
        const r = keep.range
        const rows = ws.getMaxRows()
        const cols = ws.getMaxColumns()
        // Rebuilt from numbers: a range object still names the workbook that was just disposed.
        if (r && r.endRow < rows && r.endColumn < cols) {
          ws.getRange(r.startRow, r.startColumn, r.endRow - r.startRow + 1, r.endColumn - r.startColumn + 1).activate()
        }
        ws.scrollToCell(
          Math.min(keep.scroll.sheetViewStartRow, rows - 1),
          Math.min(keep.scroll.sheetViewStartColumn, cols - 1),
          0,
        )
      }
      if (!this.opts.mobile) this.warmFocus()
    } finally {
      this.quiet = false
    }
  }

  /** Looks whether someone else wrote, and loads the sheet again if so. */
  async poll() {
    if (this.disposed || document.visibilityState !== 'visible') return
    await this.sync.poll()
  }
}

/** The answer, or a failure like a lost connection when none comes. */
function answered<T>(call: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new ApiError({ code: 'network', message: 'no answer' })), ANSWER_MS)
    call.then(resolve, reject).finally(() => clearTimeout(t))
  })
}

function failureKind(error: unknown): Failure {
  if (!(error instanceof ApiError)) return { kind: 'internal', message: String(error) }
  const f = error.failure
  switch (f.code) {
    case 'network':
    case 'unauthenticated':
      return { kind: 'unanswered' }
    case 'internal':
      return { kind: 'internal', message: f.message }
    case 'conflict':
      return { kind: 'refused', why: { code: 'conflict' }, final: false }
    case 'invalid':
    case 'not_allowed':
      return { kind: 'refused', why: { code: 'refused', message: whyOf(f) }, final: false }
    default:
      // The sheet is gone, or this person may not write any more: nothing they send will be taken.
      return { kind: 'refused', why: { code: 'refused', message: f.message }, final: true }
  }
}
