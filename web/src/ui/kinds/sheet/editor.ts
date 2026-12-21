/**
 * The spreadsheet editor: Univer in the page, kept in step with the server.
 *
 * - Edits show at once (Univer applies them locally). Each mutation is read back in its scope by the
 *   same capture() the server uses, batched for a moment, and sent to sheet.apply one batch at a time.
 * - A refused batch (conflict or rule) drops the queue, reloads the server's state and says why.
 * - Others' edits arrive by polling sheet.version every two seconds while the page is visible: one
 *   small read, no connection to keep alive, and a reload on change. Simple and reliable for the few
 *   people and agents a project has; a push channel can replace the timer later without changing the
 *   rest. The reload waits while a cell is being edited or a batch is pending.
 */
// First: it must be in place before Univer's modules run.
import './csp-styles'
import {
  CalculationMode,
  UniverMobileUIPlugin,
  UniverSheetsCorePreset,
  UniverSheetsMobileUIPlugin,
  UniverSheetsUIPlugin,
  UniverUIPlugin,
} from '@univerjs/preset-sheets-core'
import coreZhTW from '@univerjs/preset-sheets-core/locales/zh-TW'
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation'
import dvZhTW from '@univerjs/preset-sheets-data-validation/locales/zh-TW'
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note'
import noteZhTW from '@univerjs/preset-sheets-note/locales/zh-TW'
import {
  createUniver,
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
  type IPresetPlugin,
  LocaleType,
  mergeLocales,
} from '@univerjs/presets'
import '@univerjs/preset-sheets-core/lib/index.css'
import '@univerjs/preset-sheets-data-validation/lib/index.css'
import '@univerjs/preset-sheets-note/lib/index.css'
import { capture, portOf, type WireMutation } from '../../../../../server/src/kinds/sheet/wire'
import { ApiError, api } from '../../../api/client'
import type { NodeId, ProjectId } from '../../../domain'
import { failureOf, notify, reportFailure } from '../../../state/feedback'
import { workspace } from '../../../state/workspace'
import { text } from '../../../text'

/** How long edits gather before they are sent as one batch (one change in the log). */
const BATCH_MS = 60
/** How often an open sheet asks whether someone else changed it. */
const POLL_MS = 2000

export type EditorStatus = 'loading' | 'ready' | 'failed'

type Options = {
  readonly container: HTMLElement
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly readOnly: boolean
  readonly mobile: boolean
  readonly onStatus: (s: EditorStatus) => void
}

type Univer = ReturnType<typeof createUniver>

declare global {
  interface Window {
    /** The open sheet, for the browser checks in web/scripts. */
    ainaSheet?: SheetEditor
  }
}

function boot(container: HTMLElement, mobile: boolean): Univer {
  const core = UniverSheetsCorePreset({
    container,
    formula: { initialFormulaComputing: CalculationMode.FORCED },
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
  return createUniver({
    locale: LocaleType.ZH_TW,
    locales: { [LocaleType.ZH_TW]: mergeLocales(coreZhTW, dvZhTW, noteZhTW) },
    presets: [core, UniverSheetsDataValidationPreset(), UniverSheetsNotePreset()],
  })
}

export class SheetEditor {
  private readonly univer: Univer
  private readonly opts: Options
  private basis = 0
  /** The newest version of this sheet this page has seen, its own writes included. */
  private version = 0
  private pending: WireMutation[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private sending: Promise<void> | null = null
  /** True while the page itself replaces the workbook, so nothing it does is sent back. */
  private quiet = false
  private poller: ReturnType<typeof setInterval> | null = null
  private disposed = false
  private readonly dark = matchMedia('(prefers-color-scheme: dark)')
  private readonly onScheme = () => this.univer.univerAPI.toggleDarkMode(this.dark.matches)
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') void this.poll()
  }

  constructor(opts: Options) {
    this.opts = opts
    this.univer = boot(opts.container, opts.mobile)
    const { univerAPI } = this.univer
    univerAPI.toggleDarkMode(this.dark.matches)
    this.dark.addEventListener('change', this.onScheme)
    if (!opts.mobile) opts.container.addEventListener('pointerup', this.onPointerUp)
    univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e) => {
      if (this.quiet || this.disposed || e.type !== 2) return
      const book = univerAPI.getActiveWorkbook()
      if (!book) return
      const m = capture(e.id, e.params, e.options?.onlyLocal === true, portOf(book.getWorkbook()))
      if (m) this.enqueue(m)
    })
    window.ainaSheet = this
  }

  get api() {
    return this.univer.univerAPI
  }

  /** Whether everything typed so far has reached the server. */
  get settled() {
    return this.pending.length === 0 && this.sending === null && this.timer === null
  }

  async start() {
    this.opts.onStatus('loading')
    try {
      await this.load()
      this.opts.onStatus('ready')
    } catch (error) {
      if (this.disposed) return
      this.opts.onStatus('failed')
      reportFailure(error)
      return
    }
    this.poller = setInterval(() => void this.poll(), POLL_MS)
    document.addEventListener('visibilitychange', this.onVisible)
  }

  dispose() {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    if (this.poller) clearInterval(this.poller)
    document.removeEventListener('visibilitychange', this.onVisible)
    this.dark.removeEventListener('change', this.onScheme)
    this.opts.container.removeEventListener('pointerup', this.onPointerUp)
    if (window.ainaSheet === this) window.ainaSheet = undefined
    this.univer.univer.dispose()
  }

  /**
   * Univer types into a hidden editor element that it focuses when the selection changes, but only
   * when it believes no editor has focus. After a load, or after focus went elsewhere on the page (a
   * button in the change list), it still believes so: a click selects a cell and the typing after it
   * goes nowhere. Focusing its editor element again restores what Univer expects.
   */
  private refocus() {
    if (this.disposed) return
    const input = document.getElementById(`__editor_${DOCS_NORMAL_EDITOR_UNIT_ID_KEY}`)
    if (input && document.activeElement !== input && this.opts.container.contains(input))
      input.focus({ preventScroll: true })
  }

  /** After a click on the grid. Clicks on the toolbar keep their own focus. */
  private readonly onPointerUp = (e: PointerEvent) => {
    if (e.target instanceof HTMLCanvasElement) setTimeout(() => this.refocus(), 0)
  }

  /** After a load, once the grid is drawn, unless something else on the page has focus. */
  private warmFocus() {
    let tries = 0
    const wait = () => {
      if (this.disposed || tries++ > 300) return
      const drawn = [...this.opts.container.querySelectorAll('canvas')].some(
        (c) => c.clientWidth > 200 && c.clientHeight > 200,
      )
      if (!drawn) return void requestAnimationFrame(wait)
      setTimeout(() => {
        const el = document.activeElement
        if (!el || el === document.body || this.opts.container.contains(el)) this.refocus()
      }, 100)
    }
    wait()
  }

  /** Loads the server's sheet, keeping the open tab, the selection and the scroll position. */
  private async load() {
    const loaded = await api.call('sheet.load', { projectId: this.opts.projectId, nodeId: this.opts.nodeId })
    if (this.disposed) return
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
      const book = univerAPI.createWorkbook(loaded.workbook as Parameters<typeof univerAPI.createWorkbook>[0])
      book.setEditable(!this.opts.readOnly)
      this.basis = loaded.basis
      this.version = Math.max(loaded.version, this.version)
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

  private enqueue(m: WireMutation) {
    if (this.opts.readOnly) return
    this.pending.push(m)
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, BATCH_MS)
  }

  private async flush() {
    const inFlight = this.sending
    if (inFlight) {
      // The batch in flight sends the rest when it finishes.
      await inFlight
      return
    }
    if (!this.pending.length || this.disposed) return
    const mutations = this.pending
    this.pending = []
    this.sending = this.send(mutations).finally(() => {
      this.sending = null
      if (this.pending.length && !this.timer) void this.flush()
    })
    await this.sending
  }

  private async send(mutations: WireMutation[]) {
    try {
      const r = await api.call('sheet.apply', {
        projectId: this.opts.projectId,
        nodeId: this.opts.nodeId,
        basis: this.basis,
        mutations,
      })
      this.version = Math.max(this.version, r.rev)
      workspace.noteChanged()
      if (r.current) this.basis = r.rev
      // Someone else wrote in between: this page has not seen their edit yet.
      else if (this.pending.length === 0) await this.reloadQuietly()
    } catch (error) {
      this.pending = []
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
      this.explain(error)
      await this.reloadQuietly()
    }
  }

  private explain(error: unknown) {
    const f = failureOf(error)
    if (f.code === 'conflict') {
      notify(text.sheet.conflict, { type: 'warning', description: text.sheet.conflictBody, duration: 9000 })
    } else if (f.code === 'invalid') {
      const why = f.issues.map((i) => i.message).join('；') || f.message
      notify(text.sheet.refused, { type: 'error', description: text.sheet.refusedBody(why), duration: 9000 })
    } else reportFailure(error)
  }

  private async reloadQuietly() {
    try {
      await this.load()
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'network') reportFailure(error)
    }
  }

  private async poll() {
    if (this.disposed || document.visibilityState !== 'visible' || !this.settled) return
    try {
      const { version } = await api.call('sheet.version', { projectId: this.opts.projectId, nodeId: this.opts.nodeId })
      if (version <= this.version || !this.settled) return
      if (this.univer.univerAPI.getActiveWorkbook()?.isCellEditing()) return
      await this.load()
      workspace.noteChanged()
    } catch {
      // The next tick tries again; a lasting failure shows up on the next write.
    }
  }
}
