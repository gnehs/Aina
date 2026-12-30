import { link } from '../../../server/src/core/languages/link.en'
import type { AgentAccess, NodeKind, SecurityActor, SecurityEventKind } from '../domain'
import type { WebWords, WrittenData } from '../text'

const kindName: Record<NodeKind, string> = {
  doc: 'Document',
  sheet: 'Spreadsheet',
  database: 'Database',
  app: 'App',
}

/** 1 file, 2 files, 1,200 files. */
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
/** A, B and C. */
const list = (names: readonly string[]) => new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(names)
const quoted = (names: readonly string[]) => list(names.map((n) => `“${n}”`))
/** With a period after each that has no end of its own, except the last. */
const sentences = (said: readonly string[]) =>
  said.map((s, i) => (i < said.length - 1 && !/[.!?:]$/.test(s) ? `${s}.` : s)).join(' ')
const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)
const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1)
/** `day` is 2026-04-01. */
const monthOf = (day: string) =>
  new Date(`${day.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en', {
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })

const causeName = {
  manual: 'Created by hand',
  hourly: 'Hourly, automatic',
  before_rewind: 'Automatic, before a rollback',
  before_retire: 'Automatic, before archiving',
  before_migration: 'Automatic, before an update',
  before_schema_change: 'Automatic, before a column change',
  before_publish: 'Automatic, before a publish',
} as const

/** Rows by name: “Fushimi Inari”, “Arashiyama” and 3 more rows. Rows without a name only count. */
const someRows = (names: readonly string[], total: number) => {
  const known = names.filter(Boolean).slice(0, 3)
  if (!known.length) return count(total, 'row')
  const rest = total - known.length
  return rest > 0 ? `${known.map((n) => `“${n}”`).join(', ')} and ${count(rest, 'more row')}` : quoted(known)
}

/** 3.2 sec, 2 min 5 sec, 1 hr 3 min */
function span(from: string, to: string | null): string {
  const s = Math.max(0, (Date.parse(to ?? new Date().toISOString()) - Date.parse(from)) / 1000)
  if (s < 10 && to) return `${s.toFixed(1)} sec`
  if (s < 60) return `${Math.floor(s)} sec`
  if (s < 3600) return `${Math.floor(s / 60)} min ${Math.floor(s % 60)} sec`
  return `${Math.floor(s / 3600)} hr ${Math.floor((s % 3600) / 60)} min`
}
const megabytes = (mb: number) => (mb >= 1024 ? `${Number((mb / 1024).toFixed(1))} GB` : `${mb} MB`)
const commandEnded = {
  stopped: 'Stopped',
  timeout: 'Stopped, out of time',
  memory: 'Stopped, over the memory limit',
  disk: 'Stopped, out of space',
  idle: 'Stopped, unused for too long',
  lost: 'Stopped, the service went down',
} as const
type CommandEnd = {
  readonly at: string
  readonly code: number | null
  readonly why: keyof typeof commandEnded | 'exited'
}
/** What draws the pages of the agents' browser, and why it is not what was asked for. */
type DrawnBy = {
  readonly using: 'unknown' | 'cpu' | 'gpu'
  readonly device: string | null
  readonly note: 'none' | 'no_device' | 'not_used' | 'not_sandboxed' | 'gpu_crashed'
}
const firstLine = (command: string) => command.trim().split('\n')[0] ?? ''

export const text: WebWords = {
  appName: 'Aina',

  /** For code that puts words together: what stands between them is the language's. */
  joins: {
    list: (items: readonly string[]) => list(items),
    /** Things that are each a sentence, or could be, such as what is wrong with several fields. */
    clauses: (said: readonly string[]) => sentences(said),
    /** Whole sentences, one after another. */
    passage: (said: readonly string[]) => sentences(said),
    /** What there is to say of one thing. */
    details: (said: readonly string[]) => said.join(', '),
    /** The same, before something that is an element of its own, such as a time. */
    leading: (said: readonly string[]) => said.map((s) => `${s}, `).join(''),
    labelled: (label: string, value: string) => `${label}: ${value}`,
    aside: (words: string, more: string) => `${words} (${more})`,
    quoted: (words: string) => `“${words}”`,
  },

  kindName,
  newNodeName: (kind: NodeKind) => `New ${lower(kindName[kind])}`,
  unknownKind: 'This kind of content isn’t supported yet',

  boot: {
    loading: 'Loading…',
    offlineTitle: 'Can’t reach Aina',
    offlineBody: 'The server isn’t responding. Check that it’s running and that your network works, then try again.',
    retry: 'Try again',
  },

  /** A screen whose code did not come. */
  trouble: {
    title: 'Can’t open this right now',
    unreachable: 'Can’t reach the server. This opens by itself once it’s back.',
    gone: 'Aina has been updated. Reload to open this.',
    unsaved: 'Some content hasn’t been saved to the server, and reloading would lose it. Go back to that page first.',
    retry: 'Try again',
    reload: 'Reload',
  },

  /** A dialog with a form, and what is asked before something filled in and not saved goes off the screen. */
  discard: {
    close: 'Close',
    title: 'Discard what you filled in?',
    body: 'It isn’t saved. Leaving loses it.',
    confirm: 'Discard',
  },

  sidebar: {
    label: 'Sidebar',
    open: 'Open sidebar',
    openWithNew: 'Open sidebar, new draft',
    hide: 'Hide sidebar',
    show: 'Show sidebar',
    switcher: (name: string) => `${name}, switch project or page`,
    switcherWithNew: (name: string) => `${name}, switch project or page, new draft`,
    switch: 'Switch project',
    close: 'Close sidebar',
    resize: 'Resize sidebar',
    search: 'Search',
    mine: 'My projects',
    shared: 'Shared with me',
    drafts: 'Drafts',
    retired: 'Archived',
    newProject: 'New project',
    emptyMine: 'No projects yet.',
    privateBadge: (name: string) => `${name}, hidden from agents`,
    newDraft: (name: string) => `${name}, new draft`,
    madeBy: (who: string) => `Created by ${who}`,
    ownedBy: (name: string) => `${name}’s`,
    doing: (who: string, what: string) => `${who}: ${what}`,
    treeHelp:
      'Up and down arrows move, left and right arrows collapse or expand. Enter opens, F2 renames, Delete deletes a page (not a project), ⌘Z or Ctrl+Z undoes a deletion, and Shift+F10 opens the menu. Space picks up a page or a project: move it with the arrow keys, press Space again to drop it, or Esc to cancel.',
    more: (name: string) => `More actions for “${name}”`,
    addChild: (name: string) => `Add inside “${name}”`,
    treeLoading: 'Loading…',
    treeFailed: 'Couldn’t load',
    treeEmpty: 'Nothing here yet',
  },

  sections: {
    add: 'New section',
    addInMenu: 'New section…',
    unnamed: 'New section',
    move: 'Move to section',
    none: 'No section',
    empty: 'Drag projects here',
    moveUp: 'Move up',
    moveDown: 'Move down',
    delete: 'Delete section',
    deleted: (name: string) => `Deleted the section “${name}”. Its projects are all still there`,
    moved: (project: string, section: string) => `Moved “${project}” to “${section}”.`,
  },

  account: {
    menu: 'Account menu',
    signOut: 'Sign out',
    devicesDescription: 'These browsers are signed in to your account. Sign out any you don’t recognize.',
    current: 'This browser',
    lastUsed: (when: string) => `Last used: ${when}`,
    since: (when: string) => `Signed in: ${when}`,
    unknownIp: 'Unknown location',
    end: 'Sign out',
    endLogin: (device: string) => `Sign out “${device}”`,
    endedLogin: (device: string) => `Signed out “${device}”`,
    logoutOthers: 'Sign out other devices',
    loggedOutOthers: (n: number) => (n ? `Signed out ${count(n, 'other device')}` : 'No other devices were signed in'),
    install: 'Install Aina…',
    reload: 'Reload',
  },

  install: {
    title: 'Install Aina',
    description: 'Open it from your home screen or desktop, in its own window.',
    now: 'Install on this device',
    devices: 'Device',
    device: { iphone: 'iPhone, iPad', android: 'Android', computer: 'Computer' },
    steps: {
      iphone: [
        'Open the address below in Safari.',
        'Tap Share. If you don’t see it, tap the menu next to the address first.',
        'Choose “Add to Home Screen”. If you don’t see it, tap “View More” first.',
        'Tap “Add”.',
      ],
      android: [
        'Open the address below in Chrome.',
        'Tap “⋮” at the top right.',
        'Choose “Add to Home screen”, then follow the steps on screen.',
      ],
      computer: [
        'Chrome or Edge: click the install icon at the right of the address bar.',
        'Safari on a Mac: choose File in the menu bar, then “Add to Dock”.',
      ],
    },
    loginAgain: 'You’ll need to sign in again the first time you open it from the home screen.',
    androidPlain:
      'Aina is open over HTTP, so you can only add a shortcut that opens in the browser. Use HTTPS to give it its own window.',
    computerPlain: 'Aina is open over HTTP, so Chrome and Edge won’t show the install icon. Use HTTPS to get it.',
    address: 'Aina’s address',
    copy: 'Copy',
  },

  nodeMenu: {
    open: 'Open',
    rename: 'Rename',
    changeIcon: 'Change icon',
    changeIconOf: (name: string) => `Change the icon of “${name}”`,
    addChild: 'Add',
    export: 'Export…',
    delete: 'Delete',
    actions: (name: string) => `Actions for “${name}”`,
  },

  exporting: {
    title: (name: string) => `Export “${name}”`,
    format: 'Format',
    typedHint: 'Dates, numbers and checkboxes keep their types',
    formats: {
      xlsx: { name: 'Excel (.xlsx)', hint: 'Keeps formatting and formulas' },
      csv: { name: 'CSV (.csv)', hint: 'Values only, one table at a time' },
      docx: { name: 'Word (.docx)', hint: 'Images are inside the file' },
      md: { name: 'Markdown (.md)', hint: 'A .zip if there are images' },
    },
    tab: 'Tab',
    firstTab: 'The first visible tab',
    table: 'Table',
    allTables: (n: number) => `All ${count(n, 'table')}, one tab each`,
    rows: 'Contents',
    everything: 'All data',
    currentView: 'As in the current view (filters, sorting, hidden columns)',
    download: 'Download',
    making: 'Preparing…',
    cancel: 'Cancel',
    close: 'Close',
    again: 'Download again',
    started: (name: string) => `“${name}” is downloading.`,
    leftOut: 'These were left out:',
    where: (places: readonly string[]) => ` (${places.join(', ')})`,
    offline: 'Can’t reach the server. Check your network and try again.',
  },

  projectMenu: {
    retire: 'Archive project',
    activate: 'Unarchive',
    keepDraft: 'Keep',
    retired: (name: string) => `Archived “${name}”. It’s now read-only`,
    activated: (name: string) => `“${name}” is active again`,
    draftKept: (name: string) => `Kept “${name}”`,
    settings: 'Project settings…',
  },

  projectSettings: {
    title: (name: string) => `Settings of “${name}”`,
    palette: 'Project settings',
    members: 'Members and agents',
    name: 'Name',
    lifecycle: 'Archive and delete',
    retireHint: 'Everything becomes read-only. You can unarchive it at any time.',
    activateHint: 'This project is archived. Its content is read-only.',
    draftHint: 'This is a draft. Keep it and it is a project like any other.',
    delete: 'Delete project',
    deleteHint: 'Everything in it is deleted for good.',
  },

  icons: {
    label: 'Choose an icon',
    search: 'Search icons, such as plane',
    common: 'Common',
    found: 'Results',
    none: 'No icons found. Try another word.',
    reset: 'Use default icon',
    /** Every category of the set, in the order the picker shows them. */
    categories: {
      notes: 'Notes',
      files: 'Files',
      folders: 'Folders',
      school: 'School',
      business: 'Business',
      money: 'Money',
      shopping: 'Shopping',
      time: 'Time',
      map: 'Maps and transport',
      building: 'Buildings',
      home: 'Home',
      food: 'Food',
      nature: 'Nature',
      weather: 'Weather',
      astronomy: 'Astronomy',
      sports: 'Sports',
      medicine: 'Health',
      like: 'Likes',
      faces: 'Faces',
      hands: 'Hands',
      users: 'People',
      messages: 'Messages',
      call: 'Calls',
      notifications: 'Notifications',
      list: 'Lists',
      search: 'Search',
      tools: 'Tools',
      it: 'Technology',
      devices: 'Devices',
      security: 'Security',
      settings: 'Settings',
      parts: 'Car parts',
      video: 'Audio and video',
      'text-formatting': 'Text formatting',
      ui: 'Interface',
      arrows: 'Arrows',
      'arrows-action': 'Action arrows',
    } as Record<string, string>,
  },

  rename: {
    label: 'Name',
  },

  reorder: {
    grab: (label: string, level: number, position: number, total: number, parent?: string) =>
      `Picked up “${label}”, level ${level}${parent ? `, under “${parent}”` : ''}, position ${position} of ${total}.`,
    move: (label: string, level: number, position: number, total: number, parent?: string) =>
      `“${label}” moved to level ${level}${parent ? `, under “${parent}”` : ''}, position ${position} of ${total}.`,
    drop: (label: string, position: number, total: number, parent?: string) =>
      `“${label}” dropped ${parent ? `under “${parent}”` : 'at the top level'}, position ${position} of ${total}.`,
    cancel: (label: string) => `“${label}” is back where it was.`,
    crossProject: 'Pages can’t be moved to another project yet.',
    topLevel: 'Pages have to be inside a project.',
  },

  main: {
    breadcrumb: 'Location',
    viewOnly: 'You can only view this',
    topNodes: 'Pages',
    more: 'Other pages',
    pages: (n: number) => count(n, 'page'),
    emptyProject: 'Nothing here yet.',
    addFirst: 'Add the first page',
    save: {
      idle: '',
      editing: 'Unsaved',
      saving: 'Saving…',
      saved: 'Saved',
      offline: 'Not saved',
      failed: 'Not saved',
      conflict: 'Conflict',
    },
    said: (words: string) => `“${words}”`,
    loading: 'Loading…',
    loadFailed: 'Couldn’t load the project.',
    retry: 'Try again',
    noProjects: 'No projects yet',
    noProjectsBody: 'When someone adds you to a project, it opens by itself. You can also create your own first.',
    createFirst: 'Create your first project',
    noneActive: 'No active projects',
    noneActiveBody: 'Archived projects are at the bottom of the sidebar.',
    notFound: 'Page not found',
    notFoundBody: 'It may have been deleted, or you may not have access.',
    backTo: (project: string) => `Back to “${project}”`,
    backHome: 'Go home',
    draftNotice: 'This is a draft. Keep it to make it a regular project.',
    alreadyActive: 'This project has already been kept. There’s nothing left to do.',
    retiredNotice: 'This project is archived and read-only.',
  },

  imports: {
    add: 'Import a file…',
    fromLibrary: 'Import as a page…',
    intoDatabase: 'Import data…',
    /** The server's own sentence for it (server/src/core/text.ts), which tells a busy server from a file it cannot read. */
    serverBusy: 'The server is busy with a lot of other work, so nothing was imported. Try again later',
    onlyStored: 'Not imported. The file is in Files',
    onlyStoredRows: 'Databases can only import Excel or CSV. The file is in Files',
    onlyStoredBody: 'Import one Excel, CSV, Word, Markdown, HTML or plain text file at a time.',
    openLibrary: 'Open Files',
    dropOnDatabase: 'Drop to import into this database',
    dropOnDatabaseHint: 'You’ll match up the columns next',

    title: 'Import a file',
    rowsTitle: (name: string) => (name ? `Import data into “${name}”` : 'Import data'),
    fileName: (name: string) => `File: ${name}`,
    pageTitle: 'Title',
    as: 'Import as',
    reading: 'Reading the file… Large files can take ten seconds or more.',
    updating: 'Updating the preview…',
    importing: 'Importing. This can take a moment.',
    cancel: 'Cancel',
    keepOnly: 'Just keep in Files',
    submit: 'Import',
    retry: 'Try again',
    cancelled: (name: string) => `Not imported. “${name}” is now in Deleted files`,
    cancelledNewVersion: (name: string) => `Not imported. “${name}” is saved as a new version in Files`,
    kept: (name: string) => `“${name}” is in Files`,
    done: (title: string) => `Imported “${title}”`,
    tablesDone: (names: readonly string[]) =>
      names.length === 1 ? `Imported as table “${names[0]}”` : `Imported ${count(names.length, 'table')}`,
    destination: 'Import into',
    newTables: 'New tables',
    tabsAsTables: 'Tabs to import, each as its own table',
    includeTab: (name: string) => `Import tab “${name}”`,
    noTabs: 'Import at least one tab.',
    fixTab: (name: string) => `Fix the column names in tab “${name}” first.`,
    doneLost: 'Some things didn’t come along. See Details for the list.',
    see: 'View',

    encoding: 'Text encoding',
    encodings: {
      'utf-8': 'UTF-8',
      big5: 'Big5 (Traditional Chinese)',
      gb18030: 'GB18030 (Simplified Chinese)',
      shift_jis: 'Shift_JIS (Japanese)',
      'utf-16le': 'UTF-16 LE',
      'utf-16be': 'UTF-16 BE',
    },
    tab: 'Tab',
    headerRow: 'Header row',
    headerNone: 'No header row',
    headerAt: (row: number) => `Row ${row}`,
    tabs: 'Tabs',
    tabSize: (rows: number, columns: number) => `${count(rows, 'row')} × ${count(columns, 'column')}`,
    emptyTab: 'This tab is empty.',
    sheetPreview: (name: string) => `First cells of “${name}”`,
    tablePreview: 'Data preview',
    rowCount: (total: number, shown: number) =>
      total > shown ? `${count(total, 'row')}, showing the first ${shown}` : count(total, 'row'),
    include: (column: string) => `Import column “${column}”`,
    columnName: (column: string) => `Column name for “${column}”`,
    columnType: (column: string) => `Type of “${column}”`,
    nameNeeded: 'Every column needs a name.',
    nameTwice: (name: string) => `Two columns are named “${name}”. Give them different names.`,
    noColumns: 'Import at least one column.',
    docSummary: (blocks: number, pictures: number) => `${count(blocks, 'block')}, ${count(pictures, 'image')}`,
    docPreview: 'First few blocks',
    picture: '[Image]',

    lost: (n: number) => `${count(n, 'thing')} won’t come along`,
    lostKept: (n: number) => `Left out (${n})`,
    lostCount: (n: number) => count(n, 'place'),
    lostWhere: (where: readonly string[], more: boolean) => `${where.join(', ')}${more ? '…' : ''}`,

    fileColumn: (name: string) => `Put “${name}” from the file into`,
    columns: 'Match columns',
    noColumn: 'Don’t import',
    mode: 'How to add the rows',
    append: 'Add them all at the end',
    match: 'Match on a column and update',
    matchColumn: 'Column to match on',
    matchHint:
      'Rows with the same value in this column are updated, the rest are added. A restore point is created before importing.',
    matchNone: 'No column to match on. First match a file column to a text, number or date column.',
    counts: (added: number, updated: number, unchanged: number) =>
      `${count(added, 'row')} added, ${updated.toLocaleString('en')} updated, ${unchanged.toLocaleString('en')} unchanged`,
    noMapping: 'No columns are matched yet.',
    changed: 'Someone just changed the data. The numbers above are updated, so check them again.',
    rowsDone: 'Import finished',

    source: 'Original file',
    openSource: (name: string) => `Show “${name}” in Files`,
    sourceGone: 'The original file has been deleted',
  },

  details: {
    title: 'Details',
    hint: 'Type, icon and more actions',
    ownHint: 'Versions, access and more actions',
    terminalHint: 'Sites, workspace folder and more actions',
    browserHint: 'Agents that can use it, activity and clearing',
    back: 'Back to details',
    filesHint: 'The selected file, its versions and tags',
    close: 'Close details',
    kind: 'Type',
    icon: 'Icon',
  },

  history: {
    title: 'History',
    close: 'Close',
    toPoints: 'Restore points',
    back: 'Back to history',
    loadFailed: 'Couldn’t load the history.',
    retry: 'Try again',
    empty: 'No changes yet',
    latest: (n: number) => `Only the latest ${count(n, 'change')}`,
    today: 'Today',
    yesterday: 'Yesterday',
    undo: 'Undo',
    undoGroup: 'Undo this group…',
    undone: 'Undone',
    undoneToast: 'Undone',
    defaultIcon: 'Default icon',
    groupTitle: 'Undo this group of changes?',
    groupBody: (n: number, atLeast: boolean) =>
      `This group has ${atLeast ? 'at least ' : ''}${count(n, 'change')}, and all of them will be undone. Undoing is a change too, so you can undo it later.`,
    groupWide: (n: number, nodes: number, from: string, to: string) =>
      `This is a large group: ${count(n, 'change')} to ${count(nodes, 'page')}, from ${from} to ${to}. Changes in one group aren’t always related, so read the list below before you decide.`,
    groupListLabel: 'Changes in this group',
    groupLoading: 'Loading…',
    cancel: 'Cancel',
    confirm: 'Undo',
    confirmGroup: (n: number) => `Undo ${count(n, 'change')}`,
    conflictTitle: 'Some of this has changed since',
    conflictBody:
      'Undoing would overwrite these later changes. For each one, choose whether to go back to before the change or keep what’s there now.',
    conflictRule: (message: string) => `Going back would break a rule: ${message}`,
    conflictNow: (title: string) => `Now “${title}”`,
    conflictGone: 'No longer exists',
    choiceRevert: 'Go back',
    choiceKeep: 'Keep current',
    conflictSubmit: 'Undo with these choices',
    untitledRow: '(untitled)',
    agentOf: (agent: string, owner: string | null) => `${agent}, ${owner === null ? 'your' : `${owner}’s`} agent`,
    /** What opens the changes that one line stands for. */
    steps: (n: number) => count(n, 'change'),
    uploads: 'See which files',
    describe: {
      /** Where something was changed: a page, a table of it, or both. What was done follows it. */
      where: (page: string | null, table: string | null) =>
        page && table ? `In “${page}”, table “${table}”: ` : page || table ? `In “${page || table}”: ` : '',
      /** Several of the lines below, for one change. */
      several: (said: readonly string[]) => said.map((s, i) => (i ? lower(s) : s)).join('; '),
      create: (title: string) => `Created “${title}”`,
      imported: (name: string, amount: number, kind: NodeKind) =>
        `Imported from “${name}” (${count(amount, kind === 'sheet' ? 'cell' : kind === 'database' ? 'row' : 'block')})`,
      rename: (from: string, to: string) => `Renamed “${from}” to “${to}”`,
      addDoc: (title: string) => `Added a document to the row “${title}”`,
      move: (title: string) => `Moved “${title}”`,
      delete: (title: string) => `Deleted “${title}”`,
      hiddenAlong: (n: number) => `, along with ${count(n, 'page')} hidden from agents (undo brings them back too)`,
      restore: (title: string) => `Restored “${title}”`,
      restoredFrom: (title: string, name: string | null, at: string) =>
        `Restored “${title}” to ${name ? `restore point “${name}” (${at})` : `how it was on ${at}`}`,
      icon: (title: string) => `Changed the icon of “${title}”`,
      projectRenamed: (from: string, to: string) => `Renamed the project from “${from}” to “${to}”`,
      projectIcon: 'Changed the project icon',
      undo: (n: number) => `Undid ${count(n, 'change')}`,
      undoOf: (what: string) => `Undid “${what.replaceAll('“', '‘').replaceAll('”', '’')}”`,
      rows: (n: number) => `Changed ${count(n, 'place')}`,
      sheetCells: (tab: string, ranges: readonly string[], all: boolean) =>
        `Changed ${ranges.join(', ')}${all ? '' : ' and more'}${tab ? ` in “${tab}”` : ''}`,
      sheetMany: (n: number) => `, ${count(n, 'cell')} in all`,
      sheetOther: 'Changed formatting or settings',
      fileAdded: (name: string) => `Uploaded “${name}”`,
      filesAdded: (n: number, folder: string | null) =>
        `Uploaded ${count(n, 'file')}${folder ? ` to “${folder}”` : ''}`,
      appFolderMade: (folder: string) => `Created folder “${folder}” for an app’s first file`,
      fileVersion: (name: string, version: number) => `Uploaded version ${version} of “${name}”`,
      fileVersionRestored: (name: string) => `Restored an old version of “${name}”`,
      filesMoved: (what: string, folder: string) => `Moved ${what} to ${folder ? `“${folder}”` : 'the top level'}`,
      folderMoved: (n: number) => `Moved or renamed a folder with ${count(n, 'file')} in it`,
      filesTagged: (what: string) => `Changed the tags of ${what}`,
      filesDeleted: (what: string) => `Deleted ${what}`,
      filesRestored: (what: string) => `Restored ${what}`,
      fileOne: (name: string) => `“${name}”`,
      fileMany: (n: number) => count(n, 'file'),
      docBlocks: (added: number, changed: number, removed: number) =>
        upper(
          list([
            ...(added ? [`added ${count(added, 'block')}`] : []),
            ...(changed ? [`changed ${count(changed, 'block')}`] : []),
            ...(removed ? [`deleted ${count(removed, 'block')}`] : []),
          ]) || 'reordered blocks',
        ),
      rowsAdded: (names: readonly string[], total: number) => `Added ${someRows(names, total)}`,
      rowsRemoved: (names: readonly string[], total: number) => `Deleted ${someRows(names, total)}`,
      cells: (rows: readonly string[], total: number) =>
        `Changed ${count(total, 'cell')} in ${someRows(rows, rows.length)}`,
      rowsMoved: 'Reordered rows',
      moreTables: (n: number) => `${count(n, 'more table')}`,
      appPushed: (message: string) => `Pushed app code: ${message.split('\n')[0]}`,
      appPublished: (name: string, d: { number: number | null; before: number | null; opened: readonly string[] }) =>
        (d.number === null
          ? `Unpublished “${name}”`
          : d.before !== null && d.number < d.before
            ? `Went back to version ${d.number} of “${name}”`
            : `Published version ${d.number} of “${name}”`) +
        (d.opened.length ? `, which now connects to ${list(d.opened)}` : ''),
      appReach: (d: {
        title: string
        opened: readonly string[]
        closed: readonly string[]
        how: 'chosen' | 'deleted'
      }) => {
        if (d.how === 'deleted') return `“${d.title}” was deleted and can no longer connect to ${list(d.closed)}`
        if (d.opened.length) return `Let “${d.title}” connect to ${list(d.opened)}`
        return `Stopped “${d.title}” from connecting to ${list(d.closed)}`
      },
      appsAutoPublish: (on: boolean) => `Turned ${on ? 'on' : 'off'} “Publish agents’ new versions automatically”`,
      agentTool: (tool: 'terminal' | 'browser', on: boolean) =>
        `Turned ${on ? 'on' : 'off'} “Agents can use the ${tool}”`,
      appSites: (d: {
        title: string
        agreed: readonly string[]
        withdrawn: readonly string[]
        how: 'chosen' | 'deleted'
      }) => {
        if (d.how === 'deleted') return `“${d.title}” was deleted and can no longer connect to ${list(d.withdrawn)}`
        if (d.agreed.length) return `Allowed “${d.title}” to connect to ${list(d.agreed)}`
        return `Stopped allowing “${d.title}” to connect to ${list(d.withdrawn)}`
      },
      appConnections: (d: {
        title: string
        agreed: readonly { name: string; host: string }[]
        withdrawn: readonly { name: string; host: string }[]
        how: 'chosen' | 'deleted'
      }) => {
        // The address first: the agent chose the name.
        const to = list([...d.agreed, ...d.withdrawn].map((c) => `${c.host} (${c.name})`))
        if (d.how === 'deleted') return `“${d.title}” was deleted and its backend can no longer connect to ${to}`
        return d.agreed.length
          ? `Allowed the backend of “${d.title}” to connect to ${to}`
          : `Stopped allowing the backend of “${d.title}” to connect to ${to}`
      },
      appAccess: (d: {
        title: string
        from: string
        to: 'private' | 'members' | 'link'
        how: 'chosen' | 'renewed' | 'deleted'
      }) => {
        if (d.how === 'deleted') return `“${d.title}” was deleted and is no longer shared`
        if (d.how === 'renewed') return `Replaced the public link to “${d.title}”`
        if (d.from === 'link' && d.to === 'link')
          return `Let people with the link see the data “${d.title}” started using`
        const to = { private: 'the owner and developers', members: 'project members', link: 'anyone with the link' }[
          d.to
        ]
        return `Set “${d.title}” to be open to ${to}`
      },
      terminal: {
        command: (d: { text: string; code: number | null; why: string; seconds: number }) => {
          const how =
            d.code !== null
              ? d.code === 0
                ? 'done'
                : `failed, code ${d.code}`
              : d.why in commandEnded
                ? lower(commandEnded[d.why as keyof typeof commandEnded])
                : 'ended'
          return `Ran ${firstLine(d.text)} (${how}, ${d.seconds} sec)`
        },
        shell: (open: boolean) => (open ? 'Opened a shell' : 'Closed a shell'),
        paused: (name: string, paused: boolean) =>
          paused ? `Paused ${name} in the terminal` : `Let ${name} use the terminal again`,
        reach: (what: string, allowed: boolean) =>
          allowed ? `Allowed commands to connect to ${what}` : `Stopped allowing commands to connect to ${what}`,
      },
      automation: {
        trigger: (name: string, did: 'created' | 'changed' | 'deleted' | 'paused' | 'resumed' | 'address') =>
          ({
            created: `Added automation “${name}”`,
            changed: `Changed automation “${name}”`,
            deleted: `Deleted automation “${name}”`,
            paused: `Paused automation “${name}”`,
            resumed: `Turned on automation “${name}”`,
            address: `Changed the URL or signing of “${name}”`,
          })[did],
        paused: (paused: boolean) => (paused ? 'Paused all automations' : 'Resumed all automations'),
        site: (site: string, allowed: boolean) =>
          allowed ? `Allowed sending to ${site}` : `Stopped allowing sending to ${site}`,
        consent: (name: string, agent: string, allowed: boolean) =>
          allowed ? `Allowed “${name}” to wake ${agent}` : `Didn’t allow “${name}” to wake ${agent}`,
        secret: (
          name: string,
          did: 'created' | 'changed' | 'deleted',
          kind: 'login' | 'identity' | 'custom' | 'key',
        ) => {
          const what = `${{ login: 'login', identity: 'identity', custom: 'item', key: 'key' }[kind]} “${name}”`
          return { created: `Added ${what}`, changed: `Changed ${what}`, deleted: `Deleted ${what}` }[did]
        },
      },
    },
    cellIn: (row: string, column: string) => `${row || 'Unnamed row'}: ${column}`,
    cellEmpty: '(empty)',
    /** What happened to one block of a doc or one cell, before its words. */
    blockAdded: 'Added',
    blockRemoved: 'Deleted',
    blockBefore: 'Before',
    blockAfter: 'After',
    blockStyled: 'Formatting',
    blockEmpty: '(empty block)',
    blockEmbed: (title: string | null) => `Embed: ${title ?? '(page not found)'}`,
    moreBlocks: (n: number) => count(n, 'more block'),
    moreCells: (n: number) => count(n, 'more cell'),
  },

  timeMachine: {
    title: 'Restore points',
    description:
      'A restore point remembers the whole project as it was. Rolling back creates another one first, so you can undo that too.',
    ofNode:
      'Pick a time to see what this looked like then, and decide whether to restore it. To roll back the whole project, open the project’s history.',
    viewContent: 'View',
    createLabel: 'Restore point name (optional)',
    createPlaceholder: 'Such as: Before showing friends',
    create: 'Create restore point',
    created: (name: string) => `Created restore point “${name}”`,
    createdUnnamed: 'Restore point created',
    list: 'Restore points',
    cause: causeName,
    rewind: 'Roll back to here',
    view: 'View pages',
    viewTitle: (point: string) => `Pages at ${point}`,
    viewReadOnly: 'Read-only. Open a document, spreadsheet or database to see what it held then.',
    viewEmpty: 'The project was empty then.',
    back: 'Back to restore points',
    empty: 'No restore points yet',
    loadFailed: 'Couldn’t load the restore points.',
    retry: 'Try again',
    confirmTitle: (point: string) => `Roll the whole project back to ${point}?`,
    pointLabel: (name: string | null, at: string) => (name ? `“${name}” (${at})` : at),
    confirmBody: 'Every page in the project goes back to that time. The history stays and isn’t rolled back.',
    confirmUndo: 'A restore point is created first. If you change your mind, roll back to that one.',
    confirmCancel: 'Cancel',
    confirmOk: 'Roll back',
    rewound: (point: string) => `Rolled back to ${point}`,
    undoRewind: 'Undo',
    undone: 'Back to how it was before',
  },

  past: {
    label: 'Contents at the restore point',
    loadFailed: 'Couldn’t load the contents from then.',
    retry: 'Try again',
    notThen: 'Not found. This didn’t exist yet, or the restore point has been deleted.',
    contentOf: (at: string) => `As of ${at}`,
    readOnly: 'Read-only',
    goneNow: (title: string) => `“${title}” has been deleted since`,
    namedThen: (title: string) => `Called “${title}” then`,
    back: 'Back to now',
    backToProject: 'Back to project',
    restore: 'Restore this',
    restored: (title: string, at: string) => `Restored “${title}” to how it was on ${at}`,
    placedBack: 'It’s back in its original place.',
    placedTop: 'The page it was under is gone, so it’s at the top level.',
    same: (title: string, at: string) => `“${title}” hasn’t changed since ${at}. There’s nothing to restore`,
    changedSince: 'Someone just changed this, so it hasn’t been restored',
    changedSinceBody: 'You can go back to now and look first. Choosing “Restore this” again replaces that change too.',
    undoElsewhere: 'This has changed since it was restored. Undo it from the history',
  },

  palette: {
    title: 'Search',
    input: 'Search pages, files and projects',
    empty: (query: string) => `Nothing found for “${query}”.`,
    tooShort: 'Type one more character to search contents and files too.',
    recent: 'Recent',
    go: 'Go to',
    settings: (section: string) => `Settings: ${section}`,
    searching: 'Searching…',
    unreachable: 'Can’t reach the server, so search isn’t available.',
    again: 'Try again',
    nodes: 'Pages',
    content: 'Contents',
    files: 'Files',
    projects: 'Projects',
    create: 'New',
    newProject: 'New project',
    newNode: (kind: string, project: string) => `New ${lower(kind)} in “${project}”`,
  },

  newProject: {
    title: 'New project',
    description: 'A project is a separate space with its own data and permissions.',
    name: 'Project name',
    namePlaceholder: 'Such as: Moving house',
    cancel: 'Cancel',
    create: 'Create',
    creating: 'Creating…',
    nameRequired: 'Enter a project name.',
    samples: 'Or start from a sample',
    sample: {
      welcome: { name: 'Welcome', hint: 'How to connect an AI agent, and what you can do' },
      travel: { name: 'Travel', hint: 'A made-up trip to Hokkaido: an app, a database, a cost sheet and documents' },
      food: { name: 'Food map', hint: 'A map of made-up award winners. The first open downloads about 130 MB' },
    },
    addingSample: 'Creating…',
  },

  sheet: {
    label: 'Spreadsheet',
    loading: 'Loading…',
    loadFailed: 'Couldn’t open the spreadsheet.',
    retry: 'Try again',
    waiting: 'Not saved yet, retrying',
    waitingBody: 'The server isn’t responding. You can keep editing cells. They’ll be saved once it’s back.',
    unsupported: {
      title: 'Not available here',
      body: 'Spreadsheets in Aina don’t have protected ranges, table themes or named ranges.',
    },
    notWhileOffline: {
      title: 'Not connected yet. Don’t move rows, columns or tabs',
      body: 'Your earlier changes aren’t saved yet. If you move things now, cells you change later may not line up with other people’s. Try again once you’re connected.',
    },
    lost: {
      title: 'Some changes weren’t saved',
      elsewhere: 'Some changes were rejected after you left the spreadsheet. Go back to it to see them.',
      why: {
        conflict:
          'Someone changed the same place first, or a row or column used in a formula was just moved. You’re now seeing the latest contents.',
        moved:
          'An earlier insert, delete or move of rows or columns failed. The positions you changed after it no longer match, so they weren’t saved.',
        refused: (message: string) => `The server didn’t accept it: ${message}`,
      },
      retype: 'If you still need them, make these changes again.',
      more: (n: number) => `${n.toLocaleString('en')} more. Copy to get all of them`,
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Couldn’t copy. Select the text instead',
      dismiss: 'OK',
      cleared: '(cleared)',
      note: (value: string) => `Note: ${value}`,
      kinds: {
        structure: 'Inserting, deleting or moving rows or columns',
        merges: 'Merging or unmerging cells',
        dims: 'Row height, column width or hiding',
        settings: 'Tab name, freezing or appearance',
        tabs: 'Adding, deleting or reordering tabs',
        note: 'Deleting or moving a note',
        validation: 'Dropdowns or checkboxes',
      },
    },
  },

  files: {
    title: 'Files',
    openFor: (project: string) => `Open the files of “${project}”`,
    menu: 'Files',
    howMany: (n: number) => (n ? count(n, 'file') : 'No files yet'),
    trash: 'Deleted files',
    list: 'File list',
    cut: (shown: number, total: number) =>
      `This project has ${count(total, 'file')}. Only the first ${shown.toLocaleString('en')} are listed. Use ⌘K to search all file names.`,

    upload: {
      files: 'Upload files',
      here: 'Upload',
      folder: 'Upload folder',
      dropHere: (folder: string) => (folder ? `Drop to upload to “${folder}”` : 'Drop to upload here'),
      nothing: 'There are no files in it to upload',
      noAccess: 'The destination wasn’t found, or you don’t have permission to upload',
      signedOut: 'You’ve been signed out. Sign in and try again',
      serverError: 'Something went wrong on the server. Try again in a moment',
      unreadable: 'Couldn’t read this file. It may have been moved or deleted. Select it again',
      tray: 'Uploads',
      waiting: 'Waiting',
      sending: (percent: number) => `${percent}%`,
      offline: 'Connection lost. It will continue once you’re back online',
      done: 'Done',
      newVersion: (version: number) => `Done, now version ${version}`,
      cancel: (name: string) => `Cancel upload of “${name}”`,
      dismiss: (name: string) => `Remove “${name}” from the list`,
      retry: 'Try again',
      retryName: (name: string) => `Try uploading “${name}” again`,
      retryAll: (n: number) => `Retry ${count(n, 'failed file')}`,
      cancelAll: 'Cancel all',
      close: 'Close uploads',
      collapse: 'Collapse uploads',
      expand: 'Expand uploads',
      running: (done: number, total: number) => `Uploading, ${done} of ${total} done`,
      finished: (done: number) => `${count(done, 'file')} uploaded`,
      finishedWithFailures: (done: number, failed: number) => `${done} uploaded, ${failed} failed`,
      more: (n: number) => count(n, 'more file'),
      progressOf: (name: string) => `Upload progress of “${name}”`,
      total: 'Upload progress of all files',
      openFolder: (name: string) => `Show “${name}” in its folder`,
    },

    search: 'Search names and tags',
    clearSearch: 'Clear search',
    filter: 'Filter',
    filterActive: (n: number) => `Filter, ${n} selected`,
    filterType: 'Type',
    filterTags: 'Tags',
    noTags: 'No tags yet',
    clearFilter: 'Clear filter',
    sort: 'Sort',
    sortBy: { name: 'Name', updatedAt: 'Modified', size: 'Size', type: 'Type' },
    ascending: 'Ascending',
    descending: 'Descending',
    more: 'More actions',
    newFolder: 'New folder',
    newFolderName: 'New folder',
    typed: (name: string) => `You typed “${name}”.`,
    renameAgain: 'Rename again',
    mergeTitle: (path: string) => `“${path}” already exists. Merge?`,
    mergeBody: (from: string, path: string) =>
      `The files in “${from}” move into “${path}”, alongside the files already there. To separate them later, you’d have to move them back yourself.`,
    mergeConfirm: 'Merge',
    mergeCancel: 'Cancel',
    back: 'Back to Files',

    columns: { name: 'Name', size: 'Size', updatedBy: 'Updated by', updatedAt: 'Modified', actions: 'Actions' },
    select: (name: string) => `Select “${name}”`,
    selectAll: 'Select all',
    selected: (n: number) => `${n.toLocaleString('en')} selected`,
    clearSelection: 'Clear selection',
    count: (n: number) => count(n, 'file'),
    actionsOf: (name: string) => `Actions for “${name}”`,
    found: (n: number) => (n ? `${count(n, 'file')} found` : 'No matching files'),

    empty: 'No files yet',
    emptyFolder: 'This folder is empty',
    emptyTrash: 'No deleted files',

    open: 'Open',
    openApp: 'Open app',
    ofApp: (title: string) => `Folder of the app “${title}”`,
    ofAppHint: 'The app can add, rename and delete files in here, including files you put in it.',
    preview: 'Preview',
    download: 'Download',
    rename: 'Rename',
    move: 'Move…',
    moveShort: 'Move',
    tags: 'Tags…',
    delete: 'Delete',
    restore: 'Restore',
    details: 'Details',
    deletedMany: (n: number) => `Deleted ${count(n, 'file')}`,
    restoredMany: (n: number) => `Restored ${count(n, 'file')}`,
    versionRestored: (from: number, to: number) => `Restored version ${from}. It’s now version ${to}`,

    top: 'Top level',
    moveTitle: (what: string) => `Move ${what}`,
    moveInput: 'Search folders, or name a new one',
    moveCreate: (path: string) => `Create “${path}” and move there`,
    moveNone: 'No matching folders',
    whatOne: (name: string) => `“${name}”`,
    whatMany: (n: number) => count(n, 'item'),

    tagTitle: (what: string) => `Tags for ${what}`,
    tagHint: 'Tags you add here are added to every selected file.',
    tagAdd: 'Add tag',
    tagRemove: (tag: string) => `Remove tag “${tag}”`,
    tagNone: 'No tags',
    tagPartial: 'Only some of the files have this tag',
    done: 'Done',

    field: {
      type: 'Type',
      size: 'Size',
      folder: 'Location',
      app: 'App',
      updated: 'Modified',
      deleted: 'Deleted',
      tags: 'Tags',
      contents: 'Contents',
      usage: 'Usage',
      limit: 'Limit',
    },
    usageOf: (used: string, max: string) => `${used} used of ${max} for the project`,
    limitOf: (max: string) => `${max} per file`,
    versions: 'Versions',
    versionCount: (n: number) => count(n, 'version'),
    versionName: (n: number) => `Version ${n}`,
    versionCurrent: 'Current',
    versionDownload: (n: number) => `Download version ${n}`,
    versionRestore: 'Restore',
    versionRestoreOf: (n: number) => `Restore version ${n}`,
    versionsFailed: 'Couldn’t load the versions. Try again later.',
    nothingSelected: 'Select a file to see its versions and tags here.',

    family: {
      image: 'Images',
      video: 'Videos',
      audio: 'Audio',
      pdf: 'PDF',
      office: 'Office documents',
      text: 'Text and code',
      archive: 'Archives',
      other: 'Other',
    },

    previewClose: 'Close preview',
    previewNext: 'Next file',
    previewPrevious: 'Previous file',
    previewNewTab: 'Open in new tab',
    previewNone: 'This kind of file can’t be previewed here',
    previewNoneBody: 'Download it and open it with an app on your computer.',
    previewFailed: 'The browser can’t open this file',
    previewFailedBody: 'The file itself hasn’t changed. Try downloading it.',
    previewCut: (size: string) => `Only the first ${size} is shown. Download the file to see all of it.`,
    previewGone: 'File not found. It may have been deleted.',
    pdfFrame: (name: string) => `PDF preview: ${name}`,
  },

  toast: {
    region: 'Notifications',
    close: 'Close notification',
    restore: 'Undo',
    deleted: (name: string) => `Deleted “${name}”`,
    deletedWithChildren: (name: string, n: number) => `Deleted “${name}” and ${count(n, 'page')} in it`,
    deletedLater: 'You can bring it back later from the history.',
    restored: (name: string) => `Restored “${name}”`,
    failed: 'Not saved, and put back as it was',
    failedBody: 'The connection is unstable or the server isn’t responding. Your last change was undone. Try again.',
    internal: 'Something went wrong on the server',
    conflict: 'Someone just changed this',
    conflictBody: (who: string | null) =>
      `${who ? `${who} just changed this.` : 'This was just changed.'} You’re now seeing the latest contents. Your change wasn’t applied, so make it again.`,
    notFound: 'Not found',
    notFoundBody: 'It may have just been deleted, or you don’t have access. The contents have been reloaded.',
    forbidden: 'No permission',
    forbiddenBody: 'Your role in this project doesn’t allow this.',
    readOnly: 'This project is read-only',
    invalid: 'This can’t be done',
    retry: 'Try again',
  },

  stranded: {
    title: (name: string) => `Some text in “${name}” wasn’t saved`,
    why: {
      gone: 'When what you just typed was sent, this had been deleted or you were no longer in the project, so it couldn’t be saved. The text is still here. Copy it if you need it.',
      readOnly:
        'Your access changed to view only, so what you just typed couldn’t be saved. The text is still here. Copy it if you need it.',
    },
    label: 'Unsaved text',
    copy: 'Copy text',
    discard: 'Discard',
  },

  notices: {
    title: 'Notifications',
    markWaiting: (n: number) => `Notifications, ${n} ${n === 1 ? 'thing is' : 'things are'} waiting for you`,
    markErrors: 'Notifications, there are new errors',
    openSidebar: {
      waiting: 'Open sidebar, something is waiting for you',
      errors: 'Open sidebar, there are new errors',
    },
    switcher: {
      waiting: (project: string) => `${project}, switch projects and pages, something is waiting for you`,
      errors: (project: string) => `${project}, switch projects and pages, there are new errors`,
    },
    waiting: 'Waiting for you',
    errors: 'Errors',
    changes: 'Changes',
    noWaiting: 'Nothing is waiting for you.',
    noErrors: 'No new errors.',
    noChanges: 'No changes yet.',
    loadFailed: 'Couldn’t load notifications.',
    gotIt: 'Dismiss',
    gotAll: 'Dismiss all',
    automationFailed: (name: string) => `Automation “${name}” failed`,
    buildFailed: (app: string) => `“${app}” couldn’t be built`,
    appError: (app: string) => `A screen of “${app}” has an error`,
    backendFailed: (app: string) => `The backend of “${app}” failed`,
    times: (n: number) => (n === 1 ? 'once' : `${n} times`),
    mine: 'Include my own changes',
    seenLine: 'You last read up to here',
    history: 'History',
    historyOf: (change: string) => `See history: ${change}`,
    more: 'Load more',
  },

  calendar: {
    title: 'Calendar',
    openFor: (project: string) => `Open the calendar of “${project}”`,
    soon: (n: number) => `${count(n, 'item')} in 7 days`,
    mode: 'Show as',
    month: 'Month',
    list: 'List',
    add: 'New',
    addTo: 'Which database should it go in?',
    addOn: (date: string) => `Add on ${date}`,
    day: (date: string, n: number) => (n ? `${date}, ${count(n, 'item')}` : date),
    moreOn: (n: number) => `${n} more`,
    nothingDay: 'Nothing on this day.',
    listCut: (n: number) => `${count(n, 'more item')} not listed.`,
    agenda: 'Coming up',
    today: 'Today',
    allDay: 'All day',
    until: (date: string) => `Until ${date}`,
    earlier: 'Earlier',
    later: 'Show more',
    since: (date: string) => `From ${date}`,
    through: (date: string) => `Shown up to ${date}`,
    widest: (days: number) => `You can see up to ${days} days at once.`,
    nothingAhead: (days: number) => `Nothing in the next ${days} days.`,
    nothingMonth: 'Nothing this month.',
    legend: 'What each color stands for',
    legendProjects: 'The project each color stands for',
    allProjects: 'All projects',
    shown: 'Show',
    shownOff: (n: number) => `${n} not shown`,
    allOff: 'Everything on this calendar is turned off.',
    showFailed: 'That wasn’t saved. It’s back the way it was.',
    emptyAll: 'Dates in the calendar and timeline layouts of your projects show up here.',
    emptyAllOwn: 'Open the calendar of one of your projects and put a table on it:',
    failed: 'Couldn’t load the calendar.',
    retry: 'Try again',
    openFailed: 'Couldn’t open this database.',
    opening: 'Opening the database',
    open: (database: string) => `Open “${database}”`,
    unsaved: (database: string) => `“${database}” has changes that are not saved.`,
    waiting: (n: number) => `${count(n, 'date change')} not saved yet. It saves by itself once the database opens.`,
    changed: (name: string) => `Someone else just changed “${name}”, so its date was not changed`,
    gone: (name: string) => `“${name}” has been deleted`,
    tableGone: (name: string) => `The table of “${name}” is gone, so its date was not changed`,
    columnGone: (name: string) => `The date column of “${name}” is gone, so its date was not changed`,
    readOnly: (name: string) => `Changes are not allowed now, so the date of “${name}” was not changed`,
    movedOut: (name: string, date: string) => `“${name}” is on ${date}`,
    filteredOut: 'The view’s filter leaves the new row out, so it is not on the calendar',
    putOn: 'Add to calendar',
    put: (table: string) => `Added “${table}” to the calendar`,
    takenOff: (table: string) => `Removed “${table}” again`,
    addable: 'Tables with a date column that are not on the calendar',
    emptyAddable: 'Add a table to the calendar to see its dates here.',
    emptyNone: 'This project has no table to put on the calendar yet. Start with a database that has a date column.',
    emptyReadOnly: 'No database of this project is on the calendar yet.',
  },
  database: {
    label: 'Table',
    keys: 'Arrow keys move, Enter edits, Esc cancels and Tab goes to the next cell. Hold Shift to select several cells, then copy or paste. To leave the table, press Esc and then Tab.',
    picked: (rows: number, columns: number) => `${count(rows, 'row')} and ${count(columns, 'column')} selected`,
    loading: 'Loading…',
    loadFailed: 'Couldn’t load the database.',
    retry: 'Try again',
    gone: 'This database no longer exists, or you don’t have access.',
    readOnly: 'View only',
    strandedCell: (row: string, column: string, value: string) => `${row || 'New row'} · ${column}: ${value}`,
    types: {
      text: 'Text',
      number: 'Number',
      date: 'Date',
      bool: 'Checkbox',
      select: 'Select',
      multi: 'Multi-select',
      url: 'URL',
      file: 'File',
      relation: 'Relation',
    },
    save: {
      offline: 'Not saved: can’t reach the server. It will be saved once you’re back online',
      failed: (why: string) => `Not saved: ${why}`,
      retry: 'Save again',
    },
    checked: 'Checked',
    unchecked: 'Unchecked',
    empty: 'Empty',
    untitled: 'Untitled',
    openUrl: (url: string) => `Open ${url} in a new tab`,
    addRow: 'New row',
    addColumn: 'New column',
    rowMenu: (n: number) => `Menu for row ${n}`,
    column: (name: string, type: string) => `${name}, ${lower(type)} column`,
    resizeHint: 'Press Shift with the left or right arrow key to resize the column',
    noRows: 'No data yet. Start with the first row.',
    noRowsReadOnly: 'This table has no data yet.',
    noMatches: 'No rows match the filter.',
    clearFilters: 'Clear filter',
    count: (shown: number, total: number) =>
      shown === total ? count(total, 'row') : `${shown.toLocaleString('en')} of ${count(total, 'row')}`,
    tables: {
      label: 'Tables',
      add: 'New table',
      full: (n: number) => `A database can have up to ${count(n, 'table')}`,
      newName: (n: number) => `Table ${n}`,
      menu: (name: string) => `Menu for “${name}”`,
      rename: 'Rename',
      duplicate: 'Copy columns and views',
      left: 'Move left',
      right: 'Move right',
      delete: 'Delete',
      copied: (name: string) => `Added “${name}” with the columns and views, but no rows`,
      deleted: (name: string) => `Deleted table “${name}”`,
      restored: (name: string) => `Restored table “${name}”`,
      goneHere: (name: string) => `Table “${name}” has been deleted`,
    },
    views: {
      label: 'Views',
      current: (name: string) => `View: ${name}`,
      settingsItem: 'View settings…',
      types: { table: 'Table', calendar: 'Calendar', timeline: 'Timeline', gallery: 'Gallery' },
      add: 'New view',
      addHint: 'Another way to look at the same data',
      newName: (type: string) => type,
      settings: (name: string) => `Settings for “${name}”`,
      name: 'Name',
      slots: { date: 'Date column', end: 'End date column', cover: 'Column with the cover file' },
      start: 'Start date column',
      noEnd: 'No end date',
      noColumn: { date: 'No date columns yet', end: 'No date columns yet', cover: 'No file columns yet' },
      moveOf: (name: string) => `Move view “${name}”: drag, or press the up and down arrow keys`,
      delete: 'Delete view',
      deleted: (name: string) => `Deleted view “${name}”. The data is still there`,
      needsDate: 'This view is arranged by a date column, and this table doesn’t have one yet.',
      addDate: 'Add a date column',
      month: monthOf,
      weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      nearest: (day: string) => `Go to ${monthOf(day)}`,
      day: (day: string, n: number) => (n ? `${day}, ${count(n, 'row')}` : day),
      addOn: (day: string) => `Add a row on ${day}`,
      moreOn: (n: number) => `${n.toLocaleString('en')} more`,
      nothing: 'Nothing on this day.',
      undated: (n: number) => `${count(n, 'row')} without a date`,
      listCut: (n: number) => `${count(n, 'more row')} not listed. Filter to narrow them down.`,
      moved: (name: string, day: string) => `Moved “${name}” to ${day}`,
      monthKeys: 'Press Shift with an arrow key to change the date',
      timelineKeys: (end: boolean) =>
        end
          ? 'Press Shift with the left or right arrow key to change the dates. Add Alt to change only the end date'
          : 'Press Shift with the left or right arrow key to change the date',
      scale: 'Scale',
      scales: { day: 'Day', week: 'Week', month: 'Month' },
      span: (from: string, to: string) => `${from} to ${to}`,
      endsFirst: (from: string, to: string) => `${from} (not drawn, because it ends on ${to}, before it starts)`,
      goToDate: (name: string, span: string) => `Scroll to the date of “${name}” (${span})`,
      cards: (n: number) => count(n, 'card'),
      close: 'Close',
    },
    /** Rows an agent added or changed since this person last left the table. */
    fresh: {
      said: (who: string, others: number, added: number, changed: number) =>
        `${who}${others ? ` and ${count(others, 'other agent')}` : ''} just ${list([
          ...(added ? [`added ${count(added, 'row')}`] : []),
          ...(changed ? [`changed ${count(changed, 'row')}`] : []),
        ])}`,
      see: 'See changes',
      row: (who: string) => `Just changed by ${who}`,
      /** `number` is what the row is called without it. */
      rowOf: (number: string, who: string) => `${number}, just changed by ${who}`,
    },
    form: {
      open: 'Add a row',
      title: 'Add a row',
      choose: 'Choose…',
      required: 'Required',
      missing: 'This one is required',
      uploading: (n: number) =>
        `Uploading ${count(n, 'file')}. You can add the row now; they’ll go in when they’re ready.`,
      submit: 'Add',
      submitKeys: 'Ctrl or ⌘ + Enter',
      again: 'Add and fill in another',
      againKeys: 'Ctrl or ⌘ + Shift + Enter',
      added: (name: string, n: number) =>
        `${name ? `Added “${name}”` : 'Added a row'}${n > 1 ? `, ${n} rows so far` : ''}`,
      nothing: 'Fill in at least one field first',
      see: 'Open',
    },
    row: {
      above: 'Add row above',
      below: 'Add row below',
      up: 'Move up',
      down: 'Move down',
      copy: 'Copy row',
      paste: 'Paste from this row…',
      delete: 'Delete row',
      deleted: (name: string) => (name ? `Deleted “${name}”` : 'Deleted a row'),
      undo: 'Undo',
      open: 'Open row',
      addBody: 'Write notes',
      openBody: 'Open notes',
      hasBody: 'Has notes',
      fields: 'Properties',
      sorted: 'Rows can’t be moved by hand while sorted',
    },
    paste: {
      title: 'Paste',
      hint: 'Paste what you copied from a spreadsheet or another database into the box below.',
      box: 'Paste here',
      cancel: 'Cancel',
      submit: 'Paste',
      done: (n: number, added: number) =>
        added ? `Pasted ${count(n, 'cell')} and added ${count(added, 'row')}` : `Pasted ${count(n, 'cell')}`,
      copied: 'Row copied',
      copyFailed: 'Couldn’t copy. Use the keyboard to copy instead.',
      nothing: 'There’s no text on the clipboard to paste.',
      nowhere: 'The row to paste into is no longer here, so nothing was pasted.',
      tooMany: (n: number) =>
        `You can paste up to ${count(n, 'row')} at a time. For more, drag in a file to import it.`,
      tooLong: 'That’s too much to paste at once. Dragging in a file to import it is quicker.',
      full: (n: number) => `Pasting this would go over the limit of ${count(n, 'row')} per table.`,
      lookupFailed: 'Couldn’t load the related rows or files, so nothing was pasted yet. Try again later.',
      missedTitle: (n: number) => `${count(n, 'cell')} not pasted`,
      missedHint: (n: number) => `The other ${count(n, 'cell')} went in. The ones below are unchanged.`,
      missedAll: 'These cells are unchanged.',
      where: (row: number, column: string) => `Row ${row}, ${column}`,
      why: {
        readOnly: 'This column can’t be changed here',
        option: 'No such option',
        none: 'Name not found',
        many: 'Several have this name. Pick one in the cell',
        unseen: 'You can’t see the related table',
        tooLong: 'Too long or too many',
      },
      more: (n: number) => count(n, 'more cell'),
      cut: (n: number, words: string) => `${count(n, 'column')} on the right didn’t fit: ${words}`,
      addOptions: (n: number) => `Add ${count(n, 'option')} and fill in`,
      close: 'Close',
    },
    undo: {
      button: 'Undo',
      keys: 'Undo (Ctrl or ⌘ + Z)',
      again: 'Redo',
      deeds: {
        edit: 'edit',
        clear: 'clearing',
        cut: 'cut',
        paste: 'paste',
        dates: 'date change',
        add: 'row addition',
        move: 'row move',
        delete: 'row deletion',
        column: 'column change',
        view: 'view change',
      },
      undone: (deed: string) => `Undid the ${deed}`,
      redone: (deed: string) => `Redid the ${deed}`,
      nothing: 'Nothing to undo.',
      viewOnly: 'Filters and sorting can’t be undone',
      viewOnlyHint: 'Choose Clear to remove the filter, or remove the sort under Sort.',
      nothingAgain: 'Nothing to redo.',
      waiting: 'Some changes aren’t saved yet, so you can’t undo right now.',
      waitingHint: 'Try again once they’re saved.',
      dropped: (deed: string) => `Discarded the unsaved ${deed}`,
      refused: (deed: string, which: 'undo' | 'redo') => `Can’t ${which} the ${deed}`,
      refusedPartly: (deed: string, which: 'undo' | 'redo') => `Could only partly ${which} the ${deed}`,
      refusedWhy: (who: string) =>
        `${who || 'Someone'} changed the same row or setting afterwards, so it was left alone.`,
      partly: (who: string) => `${who || 'Someone'} changed some of it afterwards, so that part was left alone.`,
      unsure: (deed: string) =>
        `The server didn’t confirm the ${deed}, so it may or may not have happened, and it can’t be undone here. Check the history.`,
    },
    columnMenu: {
      rename: 'Rename',
      retype: 'Change type',
      options: 'Edit options…',
      required: 'Required when adding a row',
      filter: 'Filter by this column',
      ascending: 'Sort ascending',
      descending: 'Sort descending',
      hide: 'Hide',
      delete: 'Delete column',
      deleted: (name: string) => `Deleted column “${name}”`,
      retyped: (name: string, type: string) => `Changed “${name}” to ${lower(type)}`,
      nameTaken: (name: string) => `There’s already a column named “${name}”`,
    },
    newColumn: {
      title: 'New column',
      name: 'Name',
      newName: (n: number) => `Column ${n}`,
      type: 'Type',
      submit: 'Add',
      cancel: 'Cancel',
      table: 'Related table',
    },
    links: {
      unseen: 'Hidden',
      noAccess: 'No access',
      unseenWhy:
        'You can’t see the table this column links to. It may have been deleted, or you don’t have access. The linked rows come back when it’s restored.',
      none: 'Not linked to any rows.',
      changeThere: (table: string, column: string) =>
        `These links come from “${table}”. Change them there, in “${column}”.`,
      from: (table: string) => `This column comes from “${table}” and can’t be changed here.`,
      goTo: (table: string) => `Go to this row in “${table}”`,
      searchIn: (table: string) => `Search rows in “${table}”`,
      noRow: 'No matching rows',
      noRows: (table: string) => `“${table}” has no rows yet.`,
      more: (n: number) => `${n.toLocaleString('en')} more. Type to narrow them down.`,
      searchFailed: 'Couldn’t load the list. Try again later.',
      upload: 'Upload file',
      searchFiles: 'Search Files',
      noFile: 'No matching files',
      noFiles: 'There’s nothing in Files yet.',
      preview: 'Preview',
      deleted: 'Deleted',
      fileGone: 'Missing file',
      drop: 'Drop into this cell',
      full: 'A cell can hold up to 200',
      fullRow: 'Remove some before adding more.',
      fullUpload: (has: number, more: number) =>
        has
          ? `This cell already has ${has}, and ${more} more would be too many, so nothing was uploaded.`
          : `${more} at once is too many, so nothing was uploaded.`,
      uploadedFull: (name: string) => `“${name}” was uploaded, but that cell already has 200. You’ll find it in Files.`,
      count: (n: number) => count(n, 'row'),
      showing: (n: number, total: number) => `${count(total, 'row')}, showing ${n.toLocaleString('en')}`,
      showMore: 'Show more',
      uploadedLate: (name: string) => `“${name}” was uploaded, but that cell is gone. You’ll find it in Files.`,
      relateTitle: (column: string) => `Which table should “${column}” link to?`,
      relateHint:
        'The text you have now is matched against the first column of that table, and equal names are linked.',
      relate: 'Link',
      cancel: 'Cancel',
    },
    confirm: {
      retypeTitle: (name: string, type: string) => `Change “${name}” to ${lower(type)}?`,
      deleteTitle: (name: string) => `Delete column “${name}”?`,
      optionsTitle: (name: string) => `Update the options of “${name}”?`,
      lost: (n: number) => `${count(n, 'cell')} won’t fit the new type and will be cleared.`,
      lostDelete: (n: number) =>
        `${count(n, 'cell')} in this column ${n === 1 ? 'has' : 'have'} contents that will be deleted too.`,
      lostOptions: (n: number) =>
        `${count(n, 'cell')} ${n === 1 ? 'uses' : 'use'} an option you removed and will lose it.`,
      rewritten: (n: number) => `${count(n, 'cell')} will be written differently, such as “1,200” becoming “1200”.`,
      kept: (n: number) => `The other ${count(n, 'cell')} will be kept.`,
      again: 'Someone just changed this column. The numbers are updated, so check them again.',
      samples: 'What will be cleared:',
      restorePoint: 'A restore point is created first. You can also undo this later from the history.',
      cancel: 'Cancel',
      retype: 'Change type',
      delete: 'Delete',
      options: 'Update options',
    },
    options: {
      title: (name: string) => `Options of “${name}”`,
      description: 'Rename, recolor or reorder. Sorting a select column follows this order.',
      name: (n: number) => `Name of option ${n}`,
      color: (name: string) => `Color of “${name}”`,
      moveOf: (name: string) => `Move option “${name}”: drag, or press the up and down arrow keys`,
      remove: (name: string) => `Remove “${name}”`,
      add: 'Add option',
      empty: 'No options yet.',
      save: 'Save',
      cancel: 'Cancel',
      duplicate: 'Two options have the same name, or an option has no name',
    },
    colors: {
      gray: 'Gray',
      blue: 'Blue',
      green: 'Green',
      orange: 'Orange',
      purple: 'Purple',
      pink: 'Pink',
      yellow: 'Yellow',
      red: 'Red',
      teal: 'Teal',
      brown: 'Brown',
    },
    filter: {
      button: 'Filter',
      title: 'Filter',
      add: 'Add condition',
      column: 'Column',
      op: 'Condition',
      value: 'Value',
      remove: 'Remove this condition',
      all: 'Match all conditions',
      any: 'Match any condition',
      match: 'With several conditions',
      none: 'Show only the rows that match your conditions.',
      mine: 'You can only view this. Changes you make here are visible only to you.',
      shared: 'Everyone sees this filter. No data is removed.',
      clear: 'Clear',
      ops: {
        eq: 'is',
        neq: 'is not',
        contains: 'contains',
        not_contains: 'doesn’t contain',
        gt: 'greater than',
        gte: 'at least',
        lt: 'less than',
        lte: 'at most',
        empty: 'is empty',
        not_empty: 'isn’t empty',
      },
      dateOps: {
        eq: 'is',
        neq: 'is not',
        gt: 'after',
        gte: 'on or after',
        lt: 'before',
        lte: 'on or before',
      },
      boolOps: { empty: 'unchecked', not_empty: 'checked' },
    },
    sort: {
      button: 'Sort',
      title: 'Sort',
      add: 'Add sort',
      column: 'Column to sort by',
      direction: 'Order',
      asc: 'Ascending',
      desc: 'Descending',
      remove: 'Remove this sort',
      none: 'Order rows by the columns you choose. Empty ones come last.',
      shared: 'Everyone sees this order.',
    },
    fields: {
      button: 'Columns',
      title: 'Visible columns',
      hidden: (n: number) => `${n} hidden`,
      moveOf: (name: string) => `Move column “${name}”: drag, or press the up and down arrow keys`,
    },
    moved: (name: string, at: number, of: number) => `“${name}” moved to position ${at} of ${of}`,
    summary: {
      menu: (name: string) => `Summary of “${name}”`,
      add: 'Calculate',
      off: 'None',
      none: 'No numbers',
      count: 'Count',
      sum: 'Sum',
      avg: 'Average',
    },
    edit: {
      title: (column: string) => `Edit “${column}”`,
      view: (column: string) => `Contents of “${column}”`,
      done: 'Done',
      open: 'Open in new tab',
      clear: 'Clear',
      today: 'Today',
      withTime: 'Include time',
      time: 'Time',
      date: 'Date',
      previousMonth: 'Previous month',
      nextMonth: 'Next month',
      search: 'Search or add an option',
      noOptions: 'No options yet. Type a name to add one.',
      noMatch: 'No matching options',
      create: (name: string) => `Add “${name}”`,
      removeOption: (name: string) => `Remove “${name}”`,
      bad: {
        text: 'This text is too long',
        number: 'Enter only a number, such as 1200 or 3.5',
        date: 'Enter a date, such as 2026-04-01 or 4/1',
        bool: 'This can only be checked or unchecked',
        select: 'Choose an option',
        multi: 'Choose from the options',
        url: 'Enter a URL, such as https://example.com',
        file: 'Choose from Files, or upload a file',
        relation: 'Choose a row from the list',
      },
      notKept: (typed: string) => `“${typed}” wasn’t saved`,
    },
    clash: {
      title: (row: string, column: string) => `You and someone else both changed “${column}” of “${row}”`,
      changed: (who: string | null) =>
        `${who ?? 'Someone else'} changed this cell before yours was saved. Choose one to keep.`,
      rowGone: (who: string | null) =>
        `${who ?? 'Someone else'} deleted this row, so there’s nowhere to put what you changed.`,
      columnGone: 'This column has been deleted, so there’s nowhere to put what you changed.',
      retyped: (type: string) =>
        `This column is now ${lower(type)}, and what you typed doesn’t fit. Copy it if you need it.`,
      optionGone: 'The option you chose has been removed, so it can’t be saved.',
      mine: 'Your version',
      theirs: 'Their version',
      keepMine: 'Keep mine',
      keepTheirs: 'Use theirs',
      dismiss: 'OK',
      copy: 'Copy',
      rowTitle: (row: string) => `“${row}” hasn’t been deleted yet`,
      rowChanged: (who: string | null) =>
        `${who ?? 'Someone else'} changed this row while you were deleting it. Look before you decide.`,
      nowIs: (column: string) => `${column} is now`,
      keepRow: 'Keep',
      deleteRow: 'Delete anyway',
    },
    refused: {
      title: (deed: string, where: string) => `${upper(deed)} not saved: ${where}`,
      cells: (n: number) => count(n, 'cell'),
      rows: (n: number) => count(n, 'row'),
      partly: 'Part of it has been saved, and the rest below hasn’t.',
      rest: 'This is only on your screen, and refreshing the page would lose it. Your other changes are being saved as usual.',
      copy: 'Copy what wasn’t saved',
      copied: 'Copied',
      copyFailed: 'Couldn’t copy. Select the text in the cells instead',
      retry: 'Save again',
      drop: 'Discard these',
    },
    jump: {
      gone: 'That row can’t be found. It may have been deleted.',
    },
  },
  doc: {
    label: 'Document contents',
    leave: 'Press Esc and then Tab to leave the editor',
    copyCode: 'Copy',
    copied: 'Copied',
    copyFailed: 'Select the text to copy it',
    loadFailed: 'Couldn’t load the document.',
    retry: 'Try again',
    gone: 'This document no longer exists, or you don’t have access.',
    readOnly: 'You can only view this document.',
    save: {
      offline:
        'Not saved: can’t reach the server. It will be saved once you’re back online, so don’t close this page yet.',
      failed: (why: string) => `Not saved: ${why}`,
      retry: 'Save again',
      conflicts: (n: number) =>
        `Not saved: ${count(n, 'block')} ${n === 1 ? 'conflicts' : 'conflict'} with someone else’s changes`,
    },
    conflict: {
      title: 'You and someone else changed this block at the same time',
      body: (who: string | null) =>
        `${who ?? 'Someone else'} changed this block before yours was saved. Both versions are still here. Choose one to keep. Until you do, this block isn’t saved.`,
      bodyDeletedTheirs: (who: string | null) =>
        `${who ?? 'Someone else'} deleted the block you’re editing. Keep your version, or delete it too?`,
      bodyDeletedMine: (who: string | null) =>
        `${who ?? 'Someone else'} changed the block you just deleted. Delete it, or keep their version?`,
      mine: 'Your version',
      theirs: 'Their version',
      deleted: '(deleted)',
      keepMine: 'Keep mine',
      keepTheirs: 'Use theirs',
      jump: 'Go to block',
    },
    /** What agents changed since the doc was last left. */
    marks: {
      label: 'What agents changed',
      news: (who: string, others: number, places: number) =>
        `${who}${others ? ` and ${count(others, 'other agent')}` : ''} just changed ${count(places, 'place')} below`,
      of: (owner: string) => `, ${owner}’s agent, `,
      added: (blocks: number) => (blocks === 1 ? 'Added this' : `Added ${count(blocks, 'block')}`),
      changed: (blocks: number) => (blocks === 1 ? 'Changed this' : `Changed ${count(blocks, 'block')}`),
      sameChange: (what: string) => `${what}, same change`,
      /** In quotes: these are the agent's own words. */
      reason: (reason: string) => `“${reason}”`,
      undo: (places: number) => (places === 1 ? 'Undo' : `Undo all ${places}`),
      show: 'See changes',
      dismiss: 'OK',
      notUndone: 'Not undone: this has changed since',
      notUndoneBody: 'Choose Undo in the history to decide block by block what to put back and what to keep.',
    },
    markdown: {
      toggle: 'Markdown',
      write: 'Write',
      preview: 'Preview',
      source: 'Markdown source',
      toolbar: 'Formatting',
      /** Selected in a new link, for the address to be pasted over. */
      url: 'https://address',
      column: (n: number) => `Column ${n}`,
      /** `codeInLink`: the first has code in the words of a link, which is why. */
      literal: (places: number, first: string, codeInLink: boolean) =>
        `${count(places, 'block')} can’t be stored as written and will be saved as plain text: ${first.length > 60 ? `${first.slice(0, 60)}…` : first}${codeInLink ? '. Link text can’t be inline code' : ''}`,
    },
    image: {
      label: 'Image',
      insert: 'Insert image',
      /** The folder in Files that pasted and dropped pictures go to. */
      folder: 'Document images',
      pasted: 'Image',
      untitled: 'Image',
      external: 'External image',
      hint: 'This image is on another website and isn’t loaded here. Click to open it in a new tab.',
      unsafe: 'This image address can’t be opened',
      gone: 'This image isn’t available right now',
      again: 'The image hasn’t loaded yet. Trying again shortly',
      newer: 'New version',
      elsewhere: 'This image is in another project. Upload it again',
      purged: 'This image is no longer in Files. Upload it again',
      useNew: 'Use new version',
      settings: 'Image settings',
      upload: 'Upload image',
      library: 'Images in Files',
      empty: 'There are no images in Files yet.',
      loading: 'Loading…',
      choose: (name: string) => `Insert ${name}`,
      alt: 'Alt text',
      altHint: 'Read by agents and by people who can’t see the image.',
      width: 'Width',
      widths: { small: 'Small', medium: 'Medium', large: 'Large', fit: 'Original size (up to the page width)' },
      custom: (px: number) => `Current (${px} pixels)`,
      save: 'Save',
      cancel: 'Cancel',
      onlyPictures: 'Documents can only hold PNG, JPEG, GIF, WebP, AVIF and BMP images.',
      failedUpload: (name: string, why: string) => `${name} didn’t upload: ${why}`,
      retry: 'Try again',
      remove: 'Remove',
    },
    embed: {
      kind: { sheet: 'Spreadsheet', database: 'Database', dashboard: 'Dashboard', app: 'App' } as Record<
        string,
        string
      >,
      open: 'Open',
      missing: 'Page not found. It may have been deleted, or you may not have access',
      untitled: '(unnamed)',
      database: {
        name: 'Database',
        insert: 'Insert database',
        search: 'Search databases and views',
        none: 'This project has no database yet. Add one in the sidebar first.',
        noMatch: 'No matching view',
        views: 'Views',
        change: (view: string) => `View: ${view}, choose another`,
        another: 'Choose another view',
        label: (name: string) => `Database: ${name}`,
        add: 'New',
        more: 'Show more',
        viewGone: 'This view has been deleted',
        needsDate: 'This view has no date column set',
        unsaved: 'Some changes are not saved yet',
      },
    },
    /** Wording over BlockNote's own dictionary, in the words the rest of Aina uses. */
    editor: {
      placeholder: 'Write something, or type “/” to insert a heading, list, image…',
      heading: 'Heading',
      list: 'List',
      items: {
        heading: 'Heading 1',
        heading_2: 'Heading 2',
        heading_3: 'Heading 3',
        quote: 'Quote',
        numbered_list: 'Numbered list',
        bullet_list: 'Bulleted list',
        check_list: 'Checklist',
        paragraph: 'Paragraph',
        code_block: 'Code block',
        table: 'Table',
        image: 'Image',
        emoji: 'Emoji',
        divider: 'Divider',
      } as Record<string, string>,
    },
    toolbar: {
      bold: 'Bold',
      italic: 'Italic',
      strike: 'Strikethrough',
      code: 'Inline code',
      link: 'Link',
    },
  },

  time: {
    justNow: 'just now',
    minutesAgo: (n: number) => `${n} min ago`,
    hoursAgo: (n: number) => `${n} hr ago`,
    yesterday: 'yesterday',
    tomorrow: 'Tomorrow',
    daysAgo: (n: number) => `${count(n, 'day')} ago`,
  },

  avatar: {
    agent: (agent: string, owner: string) => `${agent}, ${owner}’s agent`,
    guest: 'Agent',
    tag: 'AI',
  },

  actor: {
    agentFor: (agent: string, owner: string) => `${agent} (for ${owner})`,
    automation: (source: string) =>
      source === 'cron'
        ? 'Automation (schedule)'
        : source === 'webhook'
          ? 'Automation (webhook)'
          : 'Automatic restore point',
  },

  signIn: {
    title: 'Sign in to Aina',
    expired: 'You’ve been signed out. Sign in again.',
    username: 'Username',
    password: 'Password',
    submit: 'Sign in',
    working: 'Signing in…',
    passkey: 'Sign in with a passkey',
    or: 'or',
    invalid: 'Wrong username or password',
    throttled: (seconds: number) => `Too many attempts. Try again in ${count(seconds, 'second')}`,
    failed: 'Couldn’t sign in. Try again',
    network: 'Can’t reach the server. Check your network and try again',
    passwordOff:
      'An admin has turned off password sign-in. Use a passkey, or ask an admin for a one-time sign-in link.',
    passwordOffSso: 'An admin has turned off password sign-in. Use one of the options below.',
    sso: (name: string) => `Sign in with ${name}`,
    ssoLeaving: (name: string) => `Going to ${name}…`,
    ssoOnly: (name: string) => `This Aina only allows signing in with ${name}.`,
    passkeyInsecure:
      'This address uses HTTP, where browsers don’t allow passkeys. Sign in with your username and password, or use an HTTPS address.',
    passkeyUnsupported:
      'This version of your browser doesn’t support passkeys. Update it, or sign in with your username and password.',
    passkeyUnknown: 'Aina no longer has this passkey. It may have been removed. Sign in another way.',
    passkeyFailed: 'Couldn’t sign in with the passkey. Try again',
    help: {
      title: 'Forgot your password, or can’t get in?',
      ask: 'Ask an admin to create a reset link for you, under Settings → Accounts and invites.',
      run: 'If you’re the admin, run this command on the computer that runs Aina, in the folder with compose.yaml. Replace ann with your username:',
      docker: 'docker compose exec aina bun server/src/cli.ts login-link ann',
      noDocker: 'If you didn’t install with Docker, run this in the project folder:',
      source: 'bun run --cwd server login-link ann',
      open: 'Open the link it prints and press “Sign in”. The link works once, within 15 minutes.',
      firstRun:
        'If you just installed Aina and have no account yet, the startup log has a link to create the first admin.',
      copy: 'Copy command',
      copied: 'Copied',
    },
  },

  /** Why an SSO trip failed, by the code the server puts in the address. */
  sso: {
    failures: {
      unavailable: 'Can’t reach the identity provider right now. Try again later, or sign in another way.',
      cancelled: 'You cancelled at the identity provider.',
      expired: 'This SSO attempt has expired or was already used. Try again.',
      rejected:
        'The identity provider’s response couldn’t be verified. Try again, and if it still fails, ask an admin to check the server logs.',
      throttled: 'Too many attempts. Try again later.',
      not_allowed: 'This identity can’t sign in to this Aina. If you need access, ask an admin for an invite.',
      linked_elsewhere: 'This identity is already linked to another Aina account and can’t be linked again.',
      already_linked: 'Your account is already linked to another identity. Unlink that one first.',
    },
  },

  push: {
    lead: 'When you are away and an AI agent is waiting for you, your phone or computer shows a notification. Press it to go to that screen. It says only what kind of thing it is, never the project or what is in it.',
    thisDevice: 'Notify me on this device',
    thisDeviceHint: 'Each device is turned on by itself. It gets nothing more once it is logged out.',
    kinds: 'What to notify me about',
    kind: {
      approval: 'Something waits for my approval',
      help: 'An AI agent needs my help',
      app_live: 'My AI agent put an app live',
      automation: 'An automation failed',
    },
    devices: 'Devices that are notified',
    noDevices: 'No device has notifications on yet.',
    current: 'This one',
    lastSent: (when: string) => `Last delivered: ${when}`,
    neverSent: 'Nothing sent yet',
    problem: {
      unreachable:
        'The last one did not arrive: the push service could not be reached. Check that the computer running Aina can reach the internet.',
      refused:
        'The last one did not arrive: the push service would not take it. Remove this device and turn it on again.',
    },
    gone: 'Notifications on that device no longer work, so it was removed. Turn them on again there.',
    test: 'Send a test',
    testOn: (device: string) => `Send a test to ${device}`,
    tested: 'Sent. If nothing shows in a few seconds, check that your system settings let the browser notify you.',
    remove: 'Remove',
    removeNamed: (device: string) => `Remove ${device}`,
    removed: (device: string) => `${device} will not be notified any more`,
    cannot: {
      noHttps:
        'This Aina has no HTTPS address, so notifications can’t be turned on. Ask an admin to add one under “Settings → Address and proxy”.',
      insecure: 'This address is HTTP, and browsers give no notifications there. Open Aina at an HTTPS address.',
      homeScreen:
        'On an iPhone or iPad, add Aina to the home screen first: press the share button in Safari, choose “Add to Home Screen”, then open Aina from there and come back to this page.',
      unsupported: 'This browser has no notifications. Use a recent Safari, Chrome, Edge or Firefox.',
      denied:
        'Notifications are blocked. Allow them for this site in the browser’s site settings (the icon beside the address), or on an iPhone or iPad under Settings, Notifications, Aina. Then reload this page.',
    },
    failed: 'It could not be turned on: the browser gave no address for notifications. Try again later.',
    privacy:
      'Notifications pass through the servers of Apple, Google, Mozilla or Microsoft, depending on your browser. They are encrypted. What those servers can see is when one is sent, to which device, and the address of this Aina.',
  },

  settings: {
    title: 'Settings',
    close: 'Close settings',
    back: 'Back to all settings',
    sections: 'Settings sections',
    /** Where a part of a page could not be read. */
    unread: 'Couldn’t load this. The connection is unstable, or the server isn’t responding.',
    readAgain: 'Try again',
    groups: { account: 'Personal', admin: 'Server' },
    section: {
      profile: 'Profile',
      login: 'Sign-in methods',
      devices: 'Devices',
      notifications: 'Notifications',
      agents: 'Agents',
      secrets: 'Password manager',
      usage: 'Storage',
      about: 'About',
      people: 'Accounts and invites',
      site: 'Sign-in and SSO',
      address: 'Address and proxy',
      storage: 'Files',
      browser: 'Browser',
      terminal: 'Terminal',
      general: 'General',
      network: 'Internal network and DNS',
      other: 'Logs and other',
    },
    displayName: 'Display name',
    username: 'Username',
    usernameFixed: 'Used to sign in. It can’t be changed.',
    language: 'Language',
    languageOfBrowser: 'Same as browser',
    timezone: 'Time zone',
    zones: {
      open: 'See all time zones',
      here: 'This browser’s time zone',
      all: 'All',
      utc: 'Coordinated Universal Time',
      none: 'Time zone not found. Try a city name or GMT+8.',
      found: (count: number) => (count ? `${count} time ${count === 1 ? 'zone' : 'zones'}` : 'Time zone not found'),
    },
    profileSaved: 'Profile saved',
    avatar: {
      title: 'Avatar',
      hint: 'Visible to admins and people who share a project with you',
      choose: 'Choose image',
      change: 'Change image',
      remove: 'Remove',
      saved: 'Avatar updated',
      removed: 'Avatar removed',
      undo: 'Undo',
      kinds: 'Avatars can be PNG, JPEG or WebP',
      unreadable: 'Couldn’t open this image. The file may be damaged. Choose another',
      empty: 'Everything inside the circle is transparent, so there’s nothing to show',
      adjust: 'Adjust avatar',
      how: 'Drag or use the arrow keys to move the image, or click a spot to center it. Zoom with the slider, + and -, or two fingers.',
      stage: 'Move the image. You can use the arrow keys',
      moved: { left: 'Moved left', right: 'Moved right', up: 'Moved up', down: 'Moved down' },
      zoom: 'Zoom',
      zoomed: (times: number) => `${times.toFixed(1)}×`,
      result: 'How it will look',
      size: (px: number) => `${px} pixels`,
      cancel: 'Cancel',
      use: 'Use',
      using: 'Saving…',
    },
    passwordTitle: 'Password',
    noWayInTitle: 'You have no way to sign in next time',
    noWayIn: 'Once you sign out or switch devices, you won’t be able to get back in. Set a password or add a passkey.',
    setWayIn: 'Set up',
    leaveTitle: 'You won’t be able to get back in',
    leaveBody: 'Set a password or add a passkey first, so you can sign in next time.',
    leaveAnyway: 'Sign out anyway',
    passwordSet: 'Set.',
    passwordNotSet: 'Not set.',
    passwordOffSite: 'An admin has turned off password sign-in, so this can’t be used for now.',
    morePassword: 'More password actions',
    currentPassword: 'Current password',
    newPassword: 'New password',
    newPasswordHint:
      'At least 10 characters. Capitals and symbols aren’t required. Changing it signs out your other devices.',
    savePassword: 'Set password',
    changePassword: 'Change password',
    passwordSaved: (ended: number) =>
      ended ? `Password updated, and ${count(ended, 'other device')} signed out` : 'Password updated',
    removePassword: 'Remove password',
    passwordRemoved: 'Password removed',
    passkeyTitle: 'Passkeys',
    passkeyLead:
      'Sign in with your fingerprint, face or screen lock, with no password to remember. You can have several.',
    passkeyEmpty: 'No passkeys yet.',
    addPasskey: 'Add passkey',
    passkeyAdded: 'Passkey added',
    passkeyExists: 'This device already has a passkey for this account',
    more: (name: string) => `More actions for “${name}”`,
    passkeyName: 'Passkey name',
    rename: 'Rename',
    save: 'Save',
    cancel: 'Cancel',
    remove: 'Remove',
    passkeyRemoved: 'Passkey removed',
    passkeyCreated: (when: string) => `Added: ${when}`,
    passkeyUsed: (when: string) => `Last used: ${when}`,
    passkeyNeverUsed: 'Never used',
    passkeyInsecure:
      'You’re connected over HTTP, where browsers don’t allow passkeys. Use an HTTPS address or localhost to add and use them.',
    passkeyUnsupported: 'This version of your browser doesn’t support passkeys. Update your browser.',
    ssoLead: (name: string) => `Once linked, you can sign in to this account with ${name}.`,
    ssoLinked: (label: string | null) => (label ? `Linked to ${label}` : 'Linked'),
    linkSso: (name: string) => `Link ${name}`,
    unlinkSso: 'Unlink',
    ssoUnlinked: (name: string) => `Unlinked from ${name}`,
    ssoManaged: (name: string) =>
      `This identity is managed by ${name}. If it’s disabled or removed there, this account and your agents are disabled too, even after you unlink it or link another identity.`,
    ssoOnlySite: (name: string) =>
      `An admin only allows signing in with ${name}, so this method can’t be used for now.`,
    logTitle: 'Account security log',
    logLead:
      'Every change to your sign-in methods, reset links and account status, including changes made by admins, and the projects you deleted. Only you can see it. Admins can’t change or delete it.',
    logEmpty: 'Nothing here yet.',
    logBy: (by: SecurityActor) =>
      by.kind === 'self'
        ? 'You'
        : by.kind === 'admin'
          ? `Admin “${by.name}”`
          : by.kind === 'idp'
            ? `Identity provider “${by.name}”`
            : 'A server command',
    logWhat: (kind: SecurityEventKind, by: string, label: string | null) => {
      switch (kind) {
        case 'reset_link_created':
          return `${by} created a reset link`
        case 'reset_link_revoked':
          return `${by} revoked a reset link`
        case 'reset_completed':
          return `The account was reset with a reset link created by ${lower(by)}. The old password, passkeys and sessions were all cleared`
        case 'password_set':
          return `${by} set a password`
        case 'password_removed':
          return `${by} removed the password`
        case 'passkey_added':
          return label ? `${by} added passkey “${label}”` : `${by} added a passkey`
        case 'passkey_removed':
          return label ? `${by} removed passkey “${label}”` : `${by} removed a passkey`
        case 'sso_linked':
          return label ? `${by} linked the SSO identity “${label}”` : `${by} linked an SSO identity`
        case 'sso_unlinked':
          return label ? `${by} unlinked the SSO identity “${label}”` : `${by} unlinked an SSO identity`
        case 'disabled':
          return `${by} disabled the account`
        case 'enabled':
          return `${by} enabled the account`
        case 'admin_granted':
          return `${by} made the account an admin`
        case 'admin_revoked':
          return `${by} removed the account’s admin rights`
        case 'project_deleted':
          return `${by} deleted project “${label ?? ''}”`
      }
    },
    logFrom: (device: string | null, ip: string | null) => [device, ip].filter(Boolean).join(' · '),
    noticeTitle: 'Your account was just reset',
    noticeBody: (by: string, when: string) =>
      `On ${when}, your account was reset with a reset link created by ${lower(by)}. The old password, passkeys and all sessions were cleared. If you used the link yourself, everything is fine. If you didn’t, contact another admin right away.`,
    noticeSeeLog: 'See account security log',
    noticeOk: 'OK',
  },

  app: {
    loading: 'Loading…',
    loadFailed: 'Couldn’t load this.',
    logs: {
      title: 'Backend logs',
      failedOnly: 'Failed runs only',
      more: 'Show more',
      none: 'It has not run yet.',
      noneFailed: 'No run has failed.',
      kept: 'Only the last 7 days are kept.',
      scheduled: 'Scheduled run',
      done: 'Done',
      dev: 'In development',
      preview: (n) => `Version ${n} preview`,
      took: (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`),
      errors: {
        busy: 'No free slot',
        timeout: 'Timed out',
        crashed: 'Stopped',
        threw: 'Code error',
        unavailable: 'Cannot run here',
      },
      detail: 'Error and where it happened',
      output: 'Console output',
      noOutput: 'No output.',
      unfinished: 'Background work did not finish.',
      cpu: (used) => `CPU ${used}`,
      memory: (used) => `memory ${used}`,
    },
    retry: 'Try again',
    version: (n: number) => `Version ${n}`,
    meta: (by: string, when: string) => `${by} · ${when}`,
    live: 'Live',
    page: {
      versions: 'Versions',
      dev: 'Development',
      errors: 'Errors',
      backToDev: 'Back to development',
    },
    row: {
      asksForMore: 'Please review',
      count: (n: number) => String(n),
      none: 'None yet',
      pasteKey: 'Needs a key',
      chooseItem: 'Pick an item',
      pasteAgain: 'Paste again',
      chooseAgain: 'Pick again',
      newAddress: 'New address',
      building: 'Building',
      failed: 'Build failed',
      waitsForYou: (n: number) => `v${n} is waiting`,
      waits: (n: number) => `v${n} not live`,
      errors: (n: number) => count(n, 'error'),
    },
    openInTab: 'Open in new tab',
    newTab: ' (opens in a new tab)',
    install: {
      press: 'Add to home screen…',
      title: 'Add the app to a home screen',
      description: 'With its own icon and name. It always opens the latest live version.',
      address: 'The app’s address',
      link: 'Address that needs no sign-in',
      linkNote:
        'For anyone with the link. It stays on their device, and stops opening once you replace or close the link.',
      afterAina:
        'If Aina is already installed on this device, Chrome and Edge won’t let you install the app too. Remove Aina, install the app, then install Aina again.',
    },
    /** Before an app takes the person to another website. */
    leave: link.linkText,
    /** Why there is no app on screen, or null where the app is. */
    standing: {
      closed: 'Not open to you yet',
      notLive: 'Not published yet',
      takenDown: 'Unpublished',
      building: 'Building…',
      failed: 'The latest code failed to build',
      offline: 'Offline, so the packages this app needs can’t be downloaded yet',
      empty: 'No built versions yet',
      template: 'Tell your agent what you want',
    },
    ready: (n: number) => `Version ${n} is built, not published yet`,
    buildingBody: 'This usually takes a few seconds. The page updates by itself when it’s done.',
    offlineRetry: 'Nothing is wrong with the app. Once you’re back online, open it again and it retries.',
    failedAsk: 'Ask your agent to fix it. It sees the same errors.',
    notLive: 'Not published yet. Once it is, the people chosen under Access can open it.',
    seeProblems: 'See problems',
    frameFailed: 'The app couldn’t load',
    /** What the person hands to an agent, with the end left for them. */
    prompt: (project: string, app: string) =>
      `Build the app “${app}” in the Aina project “${project}”. Here’s what I want: `,
    promptLabel: 'Prompt for your agent',
    promptCopy: 'Copy prompt',
    promptCopied: 'Copied. Paste it to your agent and add what you want',
    promptBody: (auto: boolean) =>
      auto
        ? 'When it’s done, it goes live by itself, and you’ll see it here.'
        : 'When it’s done, it will ask you to publish, and you’ll see it here.',
    /** What became of the request an agent's address names, when there is nothing left to press. */
    linked: {
      archived: 'This project is archived. Unarchive it before publishing.',
      live: (n: number) => `Version ${n} is already live.`,
      notOwner: 'Only the project owner can publish apps.',
      replaced: (n: number, by: number) =>
        `This link asked you to publish version ${n}, but version ${by} has replaced it.`,
      passed: (n: number, by: number) =>
        `Version ${n} no longer needs publishing. A newer version, ${by}, is live now.`,
      wasLive: (n: number) => `Version ${n} was live before, but isn’t now.`,
      gone: (n: number) => `The request to publish version ${n} was cancelled.`,
      unknown: (n: number, waiting: number | null) =>
        `There’s no request to publish version ${n}.${waiting === null ? '' : ` Version ${waiting} is waiting for you to publish it.`}`,
    },
    previewing: (n: number) => `Previewing version ${n}. It can read but not write`,
    backToLive: 'Back to live version',
    endPreview: 'End preview',
    takeDown: 'Unpublish',
    takeDownTitle: 'Unpublish this app?',
    takeDownBody:
      'Nobody will be able to open it from now on. Its versions and data are kept, and you can publish it again later.',
    tookDown: 'Unpublished',
    built: (n: number) => `Version ${n} is built`,
    failed: (n: number) => `The latest code failed to build, with ${count(n, 'problem')}`,
    failedBody: 'The live version isn’t affected. Your agent sees the same messages with the get_app tool.',
    needsLook: (live: boolean) =>
      `This app still has the old look, and has to move to the new one before it can be updated. ${live ? 'What is live now still works. ' : ''}Ask your agent to “move this app to the new look”`,
    forAgent: 'The list for your agent',
    place: (file: string, line: number | null) => (line === null ? file : `${file}, line ${line}`),
    asks: (who: string, n: number, app?: string) =>
      `${who} asks you to publish version ${n}${app ? ` of “${app}”` : ''}`,
    asksOwner: (who: string) => `${who} asks the owner to publish this version`,
    asksPreviewing: 'You’re previewing it. It can read but not write.',
    versionActions: (n: number) => `Actions for version ${n}`,
    waiting: 'Not live yet',
    previewingNow: 'Previewing',
    openPreview: 'Open the preview in a new tab',
    older: (n: number) => count(n, 'older version'),
    preview: 'Preview',
    previewOf: (n: number) => `Preview version ${n}`,
    publish: 'Publish',
    publishOf: (n: number) => `Publish version ${n}`,
    goBack: 'Go back to this',
    goBackOf: (n: number) => `Go back to version ${n}`,
    rewind: {
      press: 'Roll back the data too',
      pressOf: (n: number) => `Roll back the data to before version ${n}`,
      title: (n: number) => `Roll the whole project back to before version ${n} went live?`,
      changed: (times: number, over: boolean, data: WrittenData | null) =>
        `${over ? 'more than ' : ''}${times.toLocaleString('en')} ${times === 1 ? 'change' : 'changes'}${
          data
            ? ` ${data.unit === 'rows' ? 'to' : 'in'} ${data.more ? 'more than ' : ''}${data.count.toLocaleString('en')} ${data.unit}`
            : ''
        }`,
      lead: (when: string, changed: string) =>
        `It goes back to ${when}. Everything changed since is undone with it (${changed}):`,
      leadMore: (when: string, changed: string) =>
        `It goes back to ${when}. Everything changed since is undone with it (${changed}). Among those who made them:`,
      byApp: (app: string, changed: string | null) =>
        changed === null ? `The app “${app}”` : `The app “${app}”: ${changed}`,
      bySomeone: (name: string, changed: string | null) => (changed === null ? name : `${name}: ${changed}`),
      byAutomation: (changed: string | null) =>
        changed === null ? 'Schedules and automations' : `Schedules and automations: ${changed}`,
      version: (before: number | null) =>
        before === null ? 'The app goes back to not being live.' : `The app goes back to version ${before}.`,
      other: (app: string, to: number | null) =>
        to === null ? `“${app}” also goes back to not being live` : `“${app}” also goes back to version ${to}`,
      rest: 'Schedules and automations are paused until you turn them on again. What was sent outside stays sent.',
      undo: 'A restore point is created first, so you can undo this.',
      confirm: 'Roll back',
      overtaken: (n: number) =>
        `Version ${n} has just gone live, so nothing was rolled back and the project hasn’t changed`,
      gone: 'This restore point can’t be used anymore, so nothing was rolled back and the project hasn’t changed. The others are in the project’s history',
      stillThere: (n: number) => `What was written since version ${n} went live is still there`,
      noPoint: 'No restore point could be created before switching versions. Check the server’s disk space',
    },
    ignore: 'Ignore',
    ignoreOf: (n: number) => `Ignore the request to publish version ${n}`,
    ownerPublishes: (auto: boolean) =>
      `${auto ? 'Versions that the owner’s agents push go live by themselves. The owner decides about any others.' : 'The project owner decides what’s published.'} A preview can read data but not write it.`,
    publishTitle: (n: number) => `Publish version ${n}?`,
    /** Who can open it once this version is live. `first`: nothing of it is live now. */
    opensTo: ({ level, onlyYou }: { level: 'private' | 'members' | 'link'; onlyYou: boolean }, first: boolean) => {
      if (!first)
        return level === 'private' && onlyYou
          ? 'Once published, this is the version you open.'
          : 'Everyone who can open it switches to this version right away.'
      if (level === 'private')
        return `Once published, only ${onlyYou ? 'you' : 'the owner and developers'} can open it. You can share it with others later.`
      return `Once published, ${level === 'members' ? 'all project members' : 'project members and anyone with the link'} can open it.`
    },
    publishBody:
      'It reads and writes data with the permissions of whoever opens it. The history shows who made each change through this app.',
    asksFor: 'It uses',
    asksForNothing: 'It doesn’t read or write any other data in this project.',
    opens: 'Publishing lets it connect to',
    ownFiles: 'Its own folder in Files',
    reads: 'Read',
    writes: 'Read and write',
    files: 'All files in the project',
    gone: 'A page that’s gone',
    isNew: 'New',
    packages: {
      title: 'npm packages it uses',
      changes: 'npm packages that differ from the live version',
      added: 'Added',
      removed: 'Removed',
      changed: 'Changed version',
      fromTo: (from: string, to: string) => `${from} → ${to}`,
      more: (n: number) => `${n} more`,
      same: (n: number) =>
        `The other ${count(n, 'package')} ${n === 1 ? 'is' : 'are'} the same as in the live version.`,
      risk: 'Packages are code written by others, and like the app they run with the permissions of whoever opens it. Aina hasn’t checked what’s in them.',
    },
    published: (n: number) => `Version ${n} is live`,
    firstLive: (n: number, onlyYou: boolean) =>
      `Version ${n} is live. For now, only ${onlyYou ? 'you' : 'the owner and developers'} can open it`,
    openToOthers: 'Share with others',
    dismiss: 'Dismiss',
    cancel: 'Cancel',
    /** What an agent put live, told to the app's owner until they have seen it (decision 54). */
    notice: {
      toast: (app: string, n: number) => `Version ${n} of “${app}” is live`,
      by: (who: string) => `Published by ${who}`,
      title: (who: string, n: number) => `${who} published version ${n}`,
      opened: 'This version now also connects to:',
      openedShort: (hosts: string) => `. It now also connects to ${hosts}`,
      look: 'View',
      seen: 'OK',
    },
    /** The addresses an app asks to reach, in its details. */
    reach: {
      title: 'Connections',
      state: {
        open: 'Can connect',
        closed: 'Turned off. New versions won’t turn it back on',
        new: 'Connects once published',
        off: 'Not turned on',
      },
      never: 'Keep off',
      neverOf: (host: string) => `Keep ${host} off after publishing`,
      warning:
        'Any data and files the app can read can be sent to the addresses that are on. If the person who opens it is signed in there, the app may also be able to send requests as that person.',
      ownerDecides: 'The project owner decides which ones are on.',
      closeTitle: (host: string) => `Stop the app from connecting to ${host}?`,
      closeBody:
        'New versions won’t turn it back on, even if they ask to connect here. Only you can. Visitors with the link can’t connect either. Windows that are already open reload the next time they read or write data, and can still connect until then. To stop one at once, close it.',
      close: 'Turn off',
    },
    connect: {
      /** Under the address in the dialog that puts a version live. */
      asked: (name: string, write: boolean) => `Backend service ${name}, ${write ? 'read and change' : 'read only'}`,
      changedPaste: 'A connection of this app changed. Paste the key again',
      connectYours: (host: string) => `Connect your ${host} so this app can see your data`,
      connectShared: (host: string) => `Add a ${host} key for everyone so this app can see the data`,
      look: 'Review',
      connect: 'Connect',
      reads: 'Read only',
      writes: 'Read and change',
      keys: {
        each: 'Everyone uses their own key',
        project: 'Everyone uses the key the owner added',
      },
      header: (header: string, prefix: string) =>
        `The key goes in the ${header} header${prefix ? `, after “${prefix.trim()}”` : ''}`,
      /** What someone pasting a key lets the app do (decision 28). */
      consent: {
        each: (host: string) =>
          `Once you paste it, this app uses your key to connect to ${host}. It can’t see the key, but it can see what it reads with it. People who can change this app can make it save that to the project.`,
        project: (host: string) =>
          `Once you paste it, everyone who can open the app uses this key to connect to ${host}, and can see what it reads. People who can change this app can make it save that to the project.`,
      },
      opensByPasting: {
        closed: 'You turned this address off before. Pasting a key turns it back on.',
        new: 'Pasting a key turns this address on before the app is published, so previews can connect too.',
      },
      narrow: (host: string) =>
        `On ${host}, create a separate key for this app with only the permissions it needs. If something goes wrong, revoke it there.`,
      onlyHere: 'Paste it only in this field, never into the app itself.',
      mayTitle: 'This key lets the app',
      mayRead: 'Only read',
      mayWrite: 'Also make changes',
      mayWarning:
        'If you choose “Also make changes”, new versions can use this key to add, change or delete things there without asking you again. What’s been sent can’t be taken back.',
      may: { read: ' (only read)', write: ' (also make changes)' },
      yourKey: (host: string) => `Your ${host} key`,
      sharedKey: (host: string) => `${host} key for everyone`,
      ownerClosed: 'The owner turned this address off',
      notYet: 'You can paste a key once this address is turned on',
      /** The agent chose the name, so it may say anything. The address is what counts. */
      name: (name: string) => `Name chosen by the agent: ${name}`,
      called: (host: string, name: string) => `${host} (${name})`,
      changed: 'This connection changed. Paste the key again.',
      moved: {
        was: 'The old key was for',
        now: 'It now connects to',
        paste: (host: string) =>
          `Make sure ${host} is your service before you paste. Your old key won’t be sent to the new address.`,
      },
      login: {
        by: { each: 'Everyone uses their own item', project: 'Everyone uses the item the owner chose' },
        changedChoose: 'This app’s connections changed. Choose an item again',
        connectYours: (host: string) => `Choose your ${host} item so this app can show your data`,
        connectShared: (host: string) => `Choose a ${host} item for everyone so this app can show data`,
        consent: {
          each: (host: string) =>
            `This app will send these fields to ${host} without seeing what is in them. Choose only if you trust it.`,
          project: (host: string) =>
            `This app will send these fields to ${host} without seeing what is in them. Everyone who opens the app uses this item and sees what it reads. Choose only if you trust it.`,
        },
        opensByChoosing: {
          closed: 'You turned this address off. Choosing an item turns it on again.',
          new: 'Choosing an item turns this address on first, and previews can reach it too.',
        },
        card: {
          suggested: (agent: string, app: string, item: string, host: string) =>
            `${agent} suggests using “${item}” so “${app}” can sign in to ${host}`,
          wantsLogin: (app: string, host: string) => `“${app}” wants to sign in to ${host}`,
          wantsKey: (app: string, host: string) => `“${app}” wants to connect to ${host}`,
          byAina: 'Aina suggests this one: of the items you can choose, only it lists this site.',
          noSite: (host: string) => `This item’s sites don’t include ${host}`,
        },
        wants: (fields: string) => `Fields it asks for: ${fields}`,
        choose: 'Which item',
        use: 'Use this item',
        missing: (fields: string) => `Missing field: ${fields}`,
        fill: 'Add it in the password manager',
        fillOf: (name: string) => `Add what “${name}” is missing in the password manager`,
        add: 'New item',
        addFirst: (host: string) => `Add an item for ${host}`,
        saveAndUse: 'Save and use',
        where: 'Save in',
        in: { project: 'This project', mine: 'All my projects' },
        replace: 'Choose another',
        set: { yours: 'Uses the item you chose', shared: 'Everyone uses this item' },
        none: 'The owner hasn’t chosen an item yet',
        notYet: 'You can choose an item once this address is turned on',
        changed: 'This connection changed. Choose again.',
        stale: 'The item chosen before can no longer be used. Choose again.',
        was: 'The item was chosen for',
        again: (host: string) =>
          `Make sure ${host} is the site you want to sign in to before choosing. The old choice is never sent to the new address.`,
      },
      kept: {
        title: { key: 'Keys still kept', login: 'Items still kept', both: 'Keys and items still kept' },
        lead: 'The latest version doesn’t ask for these. If an agent writes the same settings back later, they count again right away. Remove any you don’t need.',
        liveUses: 'The live version still uses this. If you remove it, the live version can no longer connect here.',
        what: {
          key: { mine: 'Your key', shared: 'The key you added for everyone' },
          login: { mine: 'The item you chose', shared: 'The item you chose for everyone' },
        },
      },
      save: 'Save key',
      replace: 'Replace',
      remove: 'Remove',
      cancel: 'Cancel',
      set: { yours: 'You’ve added your key', shared: 'The key for everyone is in place' },
      none: { shared: 'The owner hasn’t added a key yet' },
      stale: (url: string) => `This connection changed. Paste the key again. The old key was for ${url}.`,
      live: (url: string, write: boolean, open: boolean) =>
        `The live version uses ${url} (${write ? 'read and change' : 'read only'}). ${
          open
            ? 'It can still connect. To use the new settings, publish the new version first.'
            : 'It can’t connect now. The new settings are used once you publish the new version.'
        }`,
      blocked: 'This is an internal address. An admin has to allow it for “Requests by Aina” in Settings first.',
    },
    access: {
      title: 'Access',
      levels: { private: 'Only the owner and developers', members: 'Project members', link: 'Anyone with the link' },
      mark: 'Anyone with the link',
      openTitle: 'Share with anyone with the link?',
      openBody: 'People with the link can open this app without signing in. They can only view it, not make changes.',
      openRisk:
        'When someone opens it in Safari, the app’s code can send small amounts of data to other websites, and Aina can’t stop it.',
      exposes: 'They can see everything in these, including what’s added later',
      exposesNothing: 'This app doesn’t read any data in this project.',
      notLive:
        'This app isn’t published yet. Once it is, you’ll get a list of the data it reads, and visitors see that data only after you allow it.',
      added: 'New',
      kinds: { database: 'Database', doc: 'Document', sheet: 'Spreadsheet', file: 'File', own: 'Files' },
      /** The list has none of the app's own files yet. */
      ownLater:
        'This app hasn’t saved any files of its own yet. Visitors won’t see the ones it saves later until you come back, review them and allow it.',
      ownHidden: 'Visitors can’t see the files this app saved.',
      open: 'Share',
      link: 'Public link',
      linkNote: 'People with this link don’t need to sign in. They can only view, not make changes.',
      replace: 'Replace link',
      replaceTitle: 'Replace the link?',
      replaceBody: 'The old link stops working right away, and people who have it need the new one.',
      close: 'Close link',
      closeTitle: 'Close the link?',
      closeBody:
        'People with the link can’t open it from now on. A closed link can’t be brought back. Sharing again creates a different address.',
      closesTo: {
        private: 'After that, only the owner and developers can open it.',
        members: 'After that, project members can still open it.',
      },
      moreTitle: 'Visitors can’t see the new data yet',
      moreBody:
        'This app started using more data, or saving files of its own. People with the link see it only after you review and allow it.',
      moreLook: 'See what’s new',
    },
    sites: {
      warning:
        'Any data and files the app can read can be sent to these sites. If the person who opens it is signed in to them, the app may also be able to send requests as that person.',
      visitors: 'Let it connect to these sites for people with the link too',
      /** Beside one that visitors do not reach, among others that they do. */
      notGiven: 'Not for visitors yet',
      moreTitle: 'New sites aren’t open to visitors yet',
      moreBody: (sites: readonly string[]) =>
        `The app now also connects to ${list(sites)}. This notice goes away once you’ve decided whether to check the box.`,
      visitorsNone: 'When visitors open it, the app can’t connect to external sites.',
      visitorsSome: (sites: readonly string[]) => `When visitors open it, the app can connect to ${list(sites)}.`,
      visitorsChange: 'Change sites for visitors',
    },
    errorMeta: (n: number | null, times: number, when: string) =>
      [n === null ? null : `Version ${n}`, count(times, 'time'), when].filter(Boolean).join(' · '),
    dev: 'Live editing',
    devLead: 'Run this command in the terminal, and the app updates as soon as files are saved. It can only read data.',
    devCommand: 'Command',
    copyCommand: 'Copy command',
    copyRepo: 'Copy Git address',
    copyFolder: 'Copy folder',
    copied: 'Copied',
    devOpen: 'Open the app in development',
    agentTitle: 'Code',
    agentLead:
      'Agents get the location and instructions from the get_app tool. Aina builds automatically after each push.',
    repo: 'Git address',
    folder: 'This app’s folder',
    copy: 'Copy',
  },

  admin: {
    addresses: {
      title: 'Allowed internal addresses',
      lead: 'Agents and automations can’t reach the internal network by default. They can reach only the addresses added here. Changes apply right away.',
      reach: {
        browser: 'All agents that can use the browser can reach it right away.',
        terminal: 'Commands can reach it once the project owner also allows it in the project.',
        automation:
          'Schedules, webhooks, requests with keys and app connections can be sent here. The project owner, or the owner of the key, also has to allow it.',
      },
      warning: 'If a device such as a router or NAS has no password, agents can control it too.',
      empty: 'No internal addresses are allowed.',
      host: 'Host name, IP or range',
      hostHint:
        'Such as nas.lan or 192.168.1.20. A whole range (192.168.1.0/24) also opens this server’s other services, so use single addresses and ports where you can. Aina itself can’t be allowed.',
      ports: 'Ports (optional)',
      portsHint: 'Such as 80, 443. List only what’s needed. Leave empty for all ports.',
      portsWrong: 'Ports are numbers from 1 to 65535, separated by commas',
      portsOf: (ports: readonly number[]) =>
        ports.length ? `${ports.length === 1 ? 'Port' : 'Ports'} ${ports.join(', ')}` : 'All ports',
      usedBy: 'Allowed for',
      usedByWrong: 'Choose at least one',
      uses: { browser: 'Browser', terminal: 'Terminal', automation: 'Requests by Aina' },
      meta: (by: string, when: string) => `Allowed by ${by}, ${when}`,
      usedByList: (uses: readonly string[]) => `For: ${uses.join(', ')}`,
      add: 'Allow address',
      addTitle: 'Allow an internal address',
      changeUse: 'Change use',
      changeUseOf: (host: string) => `What ${host} is allowed for`,
      open: 'Allow',
      opened: 'Allowed',
      close: 'Revoke',
      closed: 'Revoked, and open connections were cut',
    },
    invite: 'Invite',
    inviteTitle: 'Invite someone',
    inviteLead: 'Create a link and send it to them. They open it to create an account. It works once, within 7 days.',
    inviteReadyTitle: 'Send them the link',
    inviteUsername: 'Who it’s for (optional)',
    inviteUsernameHint: 'Sets their username. Leave empty to let them choose',
    inviteAdmin: 'Make admin',
    inviteAdminHint: 'Can manage accounts and server settings.',
    createInvite: 'Create invite link',
    inviteReady: 'Invite link',
    linkExpires: (when: string) => `Valid until ${when}. You won’t see it again after closing this, so copy it now.`,
    copy: 'Copy link',
    done: 'Done',
    pendingTitle: 'Waiting to join',
    pendingFor: (name: string | null) => (name ? `For ${name}` : 'They choose their username'),
    pendingMeta: (by: string, when: string) => `Created by ${by}, expires ${when}`,
    expired: 'Expired',
    revoke: 'Revoke',
    revokeOf: (what: string) => `Revoke link: ${what}`,
    revoked: 'Invite revoked',
    usersTitle: 'Accounts',
    usersLead:
      'Admins can’t see other people’s projects, but can take over any account with a reset link. That’s why every reset, disable and enable is recorded where that person can see it.',
    you: 'You',
    isAdmin: 'Admin',
    disabled: 'Disabled',
    disabledByIdp: 'Disabled by the identity provider',
    keepDisabled: 'Keep disabled',
    keptDisabled: (name: string) =>
      `“${name}” is now disabled by an admin, and the identity provider won’t enable it again`,
    methods: (password: boolean, passkeys: number, sso: boolean) =>
      [password ? 'Password' : null, passkeys ? count(passkeys, 'passkey') : null, sso ? 'SSO' : null]
        .filter(Boolean)
        .join(', ') || 'No way to sign in',
    lastSeen: (when: string | null) => (when ? `Last used: ${when}` : 'Not signed in on any device'),
    resetLink: 'Create reset link',
    resetLinkLabel: 'Reset link',
    resetReady: (name: string) => `Reset link for ${name}`,
    resetHint:
      'They open it to set a new password or passkey. Their old password, passkeys and all sessions are cleared. Creating and using the link are both recorded in their account security log.',
    resetsTitle: 'Unused reset links',
    resetsFor: (name: string) => `Reset “${name}”`,
    resetsMeta: (by: string | null, when: string) => `Created by ${by ?? 'a server command'}, expires ${when}`,
    resetRevoked: 'Reset link revoked',
    makeAdmin: 'Make admin',
    removeAdmin: 'Remove admin',
    disable: 'Disable account',
    enable: 'Enable account',
    disabledDone: (name: string) => `Disabled “${name}”. They’re signed out and their agents have stopped`,
    enabledDone: (name: string) => `Enabled “${name}”`,
    adminDone: (name: string, on: boolean) => (on ? `“${name}” is now an admin` : `“${name}” is no longer an admin`),
    passwordLogin: 'Allow password sign-in',
    passwordLoginHint:
      'When off, people can sign in only with passkeys or SSO. One-time links created with the server command always work.',
    ssoTitle: 'SSO',
    ssoWho: 'Who can sign in',
    ssoLead:
      'Sign in with an identity provider such as Pocket ID. Test the connection and try signing in before you save.',
    ssoCallback: 'Enter this callback URL at the identity provider',
    ssoOnly: 'Allow only SSO sign-in',
    ssoOnlyHint:
      'Passwords and passkeys can no longer be used to sign in. One-time links created with the server command always work. Devices already signed in stay signed in. To sign one out, disable the account and enable it again.',
    ssoConfirm: (name: string) =>
      `Before you turn this on, make sure you can get in yourself: sign in once with ${name}, then turn it on within 15 minutes.`,
    ssoLinkFirst: (name: string) =>
      `Before you turn this on, make sure you can get in yourself: link ${name} under Sign-in methods, then sign in with it once.`,
    ssoOpenSettings: 'Link under Sign-in methods',
    ssoConfirmLogin: (name: string) => `Sign in with ${name}`,
    ssoUnlinked: (names: readonly string[]) =>
      `Accounts not linked to SSO: ${names.join(', ')}. Once this is on, they can get in only with a reset link from you or a one-time link from the server.`,
    ssoOnlyDone: (on: boolean) =>
      on ? 'Only SSO sign-in is allowed now' : 'Passwords and passkeys can be used to sign in again',
    scimTitle: 'Disable people who leave (SCIM)',
    scimMissing: (name: string) =>
      `SCIM isn’t set up. When someone is disabled or removed in ${name}, you also have to disable them under Accounts and invites. Otherwise their sessions and agents keep working.`,
    scimWaiting: (name: string) =>
      `${name} hasn’t connected yet. Until it syncs, you also have to disable people removed there under Accounts and invites.`,
    scimActive: (when: string, people: number, waiting: number) =>
      `Last sync: ${when}. ${count(people, 'person', 'people')} on the list${waiting ? `, ${waiting} of whom ${waiting === 1 ? 'hasn’t' : 'haven’t'} signed in yet` : ''}.`,
    scimRefused: (names: readonly string[]) =>
      `The identity provider wanted to disable ${list(names)}, the last admin, so it wasn’t done. Make someone else an admin, and the next sync will do it.`,
    scimLimited: (by: string, name: string) =>
      `“${by}”, who created this token, is no longer an active admin but may still have it. So for now it can only disable accounts, not bring back or add anyone. Create a new token and paste it into ${name}.`,
    scimEndpoint: 'SCIM URL',
    copyEndpoint: 'Copy URL',
    scimToken: 'SCIM token',
    newScimToken: 'New SCIM token',
    scimTokenHint: 'Paste it into the SCIM settings of the identity provider, so it can tell Aina who has left.',
    copyToken: 'Copy token',
    scimTokenOnce: 'Shown only this once. Paste it into the SCIM settings of the identity provider.',
    scimTokenMeta: (by: string, when: string) => `Token created by ${by}, ${when}.`,
    issueToken: 'Create token',
    replaceToken: 'Create new token',
    replaceTokenHint: 'The old token stops working as soon as you create a new one.',
    revokeToken: 'Revoke token',
    tokenRevoked: 'SCIM token revoked',
    saved: 'Saved',
  },

  /** The server's own settings. What each one is called and means comes with it from the server. */
  server: {
    save: 'Save',
    saved: 'Saved and in effect',
    unsaved: 'Unsaved changes',
    drop: 'Discard',
    unitOf: (setting: string) => `${setting}: unit`,
    sizeWrong: (min: string, max: string) => `Enter a size from ${min} to ${max}`,
    advanced: 'Advanced',
    groups: 'Groups',
    standard: (value: string) => `Default: ${value}`,
    fromEnv: (name: string) => `The current value comes from the environment variable ${name}`,
    fromHere: 'Changed here',
    fromUnknown:
      'This service has its own environment variables and can’t be reached right now, so the actual value isn’t known',
    backTo: {
      env: (value: string) => `Use environment variable (${value})`,
      default: (value: string) => `Use default (${value})`,
    },
    backToUnknown: 'Use environment variable or default',
    backOf: (back: string, label: string) => `${back}: ${label}`,
    onePerLine: 'One per line',
    /** What there is to know of one setting. Where its value comes from follows on the same line. */
    hints: (said: readonly string[]) => said.map((s) => `${s.replace(/\.$/, '')}. `).join(''),
    timezoneOfServer: 'Use the container’s time zone',
    secretSet: 'Set',
    secretReplace: 'Replace',
    secretKeep: 'Keep current',
    secretNone: 'No secret',
    secretNoneNow: 'There will be no secret after saving',
    confirmTitle: 'Check before you save',
    confirm: 'Save anyway',
    confirmCancel: 'Not now',
    addressTitle: 'Address and reverse proxy',
    seenAs: (address: string | null) =>
      address === null ? 'Aina can’t tell your address right now' : `Aina currently sees your address as ${address}`,
    seenAsWith: (address: string | null) =>
      address === null
        ? 'With these settings, Aina can’t tell your address'
        : `With these settings, Aina sees your address as ${address}`,
    seenAsWhy:
      'If it differs from your device’s address, or is the same for everyone, the setting is wrong. If the number of proxies is too high, others can fake their address and get around the limit on sign-in attempts.',
    storageTitle: 'File sizes',
    maps: {
      title: 'Map cache',
      used: (size: string, count: number) => `Built-in maps take ${size}, ${count} in all`,
      clear: 'Clear',
      confirmTitle: 'Clear the map cache?',
      confirmWhy: 'Maps are downloaded again when apps need them.',
    },
    browserLimits: 'On/off and limits',
    terminalLimits: 'On/off and limits',
    backend: {
      title: 'App backends',
      lead: 'Apps written by agents can include code that runs on the server. It runs in the terminal service, kept apart from commands, and each has its own switch.',
      ready: 'Ready to run.',
      off: 'Turned off. Apps still open as usual, but their backends don’t run.',
      guide: 'See the guide',
      limits: 'On/off and limits of app backends',
    },
    generalTitle: 'Language',
    networkTitle: 'DNS and time zone',
    ssoTest: 'Test connection',
    ssoTesting: 'Testing…',
    ssoTry: 'Try signing in',
    ssoTryHint:
      'Really signs in once with these settings, without changing your current session. Nothing is saved yet.',
    ssoTried: (name: string) => `Signed in as ${name}`,
    ssoTriedNobody: 'Signing in works',
    ssoTriedAccount: {
      mine: 'This identity is linked to your account.',
      other: 'This identity is linked to someone else’s account.',
      none: 'This identity isn’t linked to an account yet. After saving, you can link it under Sign-in methods.',
    },
    ssoTriedMember: (member: boolean) =>
      member
        ? 'They’re in a group that can join on its own.'
        : 'They aren’t in a group that can join on its own, so they can’t sign in through groups.',
    ssoTriedAdmin: (admin: boolean) =>
      admin
        ? 'They’re in the admin group.'
        : 'They aren’t in the admin group, so signing in with SSO won’t make them an admin.',
    ssoTriedSave: 'If this looks right, save it.',
    ssoDraftGone: 'The settings you tried have expired. Enter them again',
    ssoSave: 'Save SSO settings',
    changesTitle: 'History',
    changesLead: 'Who changed which server setting.',
    changesEmpty: 'Nobody has changed anything yet.',
    changeBy: (by: string | null, when: string) => `${by ?? 'Server command'} · ${when}`,
    startupTitle: 'Set only before startup',
    startupLead: 'These are in compose.yaml or the start command. After changing them, recreate the container.',
  },

  roles: {
    view: 'Viewer',
    use: 'User',
    develop: 'Developer',
    owner: 'Owner',
  } as Record<string, string>,
  roleHints: {
    view: 'Can view, but not make changes',
    use: 'Can read and change contents',
    develop: 'Everything a User can do, plus change code and schedules',
  } as Record<string, string>,

  /** What a person set for their agents in a project. */
  agentAccess: { write: 'Can edit', read: 'Read-only', private: 'Private' } as Record<AgentAccess, string>,
  /** Which projects one agent is for (docs/decisions/45). */
  agentReach: {
    label: 'Projects it can use',
    all: 'All projects',
    listed: 'Only some projects',
    pick: 'Check at least one project',
    projects: 'Access in each project',
    of: (agent: string, project: string) => `Access of “${agent}” to “${project}”`,
    usable: (n: number) => `Can use ${n}`,
    hint: 'It can’t see “Private” projects, as if they didn’t exist.',
    /** Said once, where the scope was just changed. */
    listStarted: 'It can still use every project it could use before.',
    listRestored: 'Your previous list is back.',
    listedHint:
      'Set the ones it shouldn’t use to “Private”. It can’t see projects you create later until you add them here.',
    /** Why a project gives less than what is chosen for this one agent. */
    limit: {
      read: 'All agents are set to Read-only',
      private: 'All agents are set to Private',
      closed: 'The owner hasn’t let members’ agents in',
      viewer: 'You can only view here',
    },
    saved: (agent: string, project: string) => `Updated access of “${agent}” to “${project}”`,
  },
  agentAccessHints: {
    write: 'Can change contents and write apps, and use the terminal and browser where the project allows it.',
    read: 'Can see it, but not change it or use the terminal and browser.',
    private: 'Can’t see it at all, or even know that it exists.',
  } as Record<AgentAccess, string>,

  share: {
    open: 'Sharing',
    takesEffect:
      'After you remove someone or lower their role, it applies from the next thing they or their agents do.',
    membersTitle: 'Members',
    owner: 'Owner',
    you: 'You',
    roleOf: (name: string) => `Role of ${name}`,
    remove: 'Remove',
    removed: (name: string) => `Removed ${name} from the project`,
    roleChanged: (name: string, role: string, may: string) => `${name} is now a ${role}. ${may}`,
    transfer: 'Transfer ownership',
    transferTitle: (name: string) => `Transfer the project to ${name}?`,
    transferBody:
      'They become the owner and can share, roll back and archive this project. You become a Developer, and from then on they decide your role.',
    transferConfirm: 'Transfer',
    transferred: (name: string) => `${name} is now the owner`,
    cancel: 'Cancel',
    leave: 'Leave project',
    leaveTitle: 'Leave this project?',
    leaveBody: 'You and your agents lose access to this project. To come back, the owner has to add you again.',
    left: (name: string) => `You left “${name}”`,
    deleteArchiveFirst:
      'Archive it before you can delete it. An archived project is read-only, and you can bring it back at any time.',
    deleteOpen: 'Delete project…',
    deleteAsk: (name: string) => `Delete “${name}”?`,
    deleteWhat: 'These are deleted forever and can’t be recovered:',
    deleteList: [
      'All contents and files',
      'Apps and their code',
      'The history and all restore points',
      'Automations and their run history, and the project’s password manager items',
      'The terminal’s working folder',
      'Everyone’s browser sessions in this project',
    ],
    deleteType: (name: string) => `Type “${name}” to confirm`,
    deleteMismatch: 'That doesn’t match the project name',
    deleteConfirm: 'Delete forever',
    deleting: 'Deleting…',
    deleted: (name: string) => `Deleted “${name}”`,
    addTitle: 'Add member',
    addLead: (role: string, may: string) =>
      `${role}: ${may}. If someone doesn’t have an account yet, ask an admin to invite them first.`,
    pickOne: (typed: string) =>
      `There’s no account “${typed}”. Pick someone from the list, or enter their full username`,
    who: 'Who to add',
    whoHint: 'Pick or search',
    showPeople: 'Show people',
    picked: (name: string, username: string) => `${name} (${username})`,
    searching: 'Searching…',
    found: (n: number) => `Found ${count(n, 'person', 'people')}`,
    searchFailed: 'Couldn’t load the list. Type again to retry, or enter a full username',
    nobodyElse: 'There’s nobody else on this server yet. Ask an admin to invite them first',
    noMatch: 'No one found. If they don’t have an account yet, ask an admin to invite them first',
    alreadyMember: 'Already a member',
    alreadyIn: (name: string) => `${name} is already a member. To change their role, use the list below`,
    moreHidden: 'Not everyone is listed. Type to find more people',
    role: 'Role',
    add: 'Add',
    added: (name: string, role: string) => `Added ${name} as a ${role}`,
    agentsOf: (name: string) => `${name}’s agents`,
    agentAccessLabel: 'All agents',
    agentAccessMine: 'Your agents',
    agentAccessAll: 'No agent can do more than this, including the ones members bring.',
    agentAccessYours: 'None of your agents can do more than this.',
    agentAccessSet: {
      write: 'Agents can edit now',
      read: 'Agents can only read now',
      private: 'Agents can’t see this project now',
    } as Record<AgentAccess, string>,
    ownerLimits: (access: string) => `The owner set this to “${access}”. The stricter one applies.`,
    memberAgentsLabel: 'Members can bring their own agents',
    memberAgentsHint: 'They can’t do more than that member. Turning this off shuts them out right away.',
    autoPublishLabel: 'Publish agents’ new versions automatically',
    autoPublishHint:
      'On: a version your agents push goes live as soon as it’s built, and then you’re told. Off: every version waits for you to publish it. Versions with changes by members or their agents always wait for you.',
    autoPublishOn: 'New versions pushed from now on go live by themselves',
    autoPublishOff: 'New versions now wait for you to publish them',
    memberAgentsOn: 'Members can bring their own agents now',
    memberAgentsOff: 'Members’ agents can’t get in now',
    agentTool: {
      terminal: {
        label: 'Agents can use the terminal',
        hint: 'Only for agents; members go by their own role. Turning this off stops their running commands right away.',
        on: 'Agents can use the terminal now',
        off: 'Agents can’t use the terminal now',
      },
      browser: {
        label: 'Agents can use the browser',
        hint: 'Only for agents; members go by their own role. Turning this off cancels their open tabs and anything waiting on you.',
        on: 'Agents can use the browser now',
        off: 'Agents can’t use the browser now',
      },
    },
    memberAgentsClosed: (owner: string) =>
      `Your agents can’t get in yet. If you need them here, ask ${owner} to turn on “Members can bring their own agents”.`,
    addedNotice: (by: string, project: string) => `${by} added you to “${project}”`,
    addedNoticeBody: (role: string) =>
      `Your role is ${role}. If you don’t want to join, you can leave under Members and agents in the project’s settings.`,
    openAdded: 'Open',
  },

  /** View links, as the owner makes and closes them. */
  links: {
    title: 'View links',
    lead: 'People with the link don’t need an account to view it, and can read hidden contents too.',
    menu: 'View links…',
    dialogTitle: (name: string) => `View links to “${name}”`,
    pageShows:
      'People with the link can view this page and the pages under it without an account, including pages added, moved in or restored later. Contents that link to other pages aren’t shown.',
    projectTitle: 'Share the whole project',
    projectShows: 'They can see all pages, including ones added or restored later. For apps, only the name is shown.',
    also: 'Hidden contents can be read too: hidden columns and filtered-out rows in databases, and hidden tabs, columns and rows in spreadsheets. Files used on the pages can be downloaded.',
    library: 'Also show the project’s Files',
    libraryHint: 'Every file in there can be viewed and downloaded',
    unseen: (names: readonly string[], total: number) => {
      const more = total > names.length ? ` and ${total - names.length} more` : ''
      return `They won’t see the embedded ${names.map((n) => `“${n}”`).join(', ')}${more}.`
    },
    unseenFailed: 'Couldn’t check whether they can see everything embedded here.',
    create: 'Create link',
    whole: 'Whole project',
    withLibrary: 'With Files',
    urlOf: (name: string) => `Link to “${name}”`,
    copy: 'Copy',
    close: 'Close link',
    closeOf: (name: string) => `Close the link to “${name}”`,
    closeTitle: (name: string) => `Close the link to “${name}”?`,
    closeBody:
      'People with the link can’t view it from now on. A closed link can’t be brought back. A new link has a different address.',
    closed: 'Link closed. People who have it can’t view this anymore',
    done: 'Done',
  },

  /** What someone with a view link reads. */
  guest: {
    closed: 'This link doesn’t work',
    closedBody: 'It may have been closed, or the address is incomplete.',
    busy: 'Just a moment',
    empty: 'Nothing here yet',
    pages: 'Pages',
    openPages: 'Open page list',
    closePages: 'Close page list',
    under: (title: string) => `Pages under “${title}”`,
    notShown: {
      app: 'Apps need their own link. Ask the person who gave you this one.',
    } as Partial<Record<NodeKind, string>>,
  },

  reason: {
    /** In an agent's own words, which nobody has checked. */
    claim: (reason: string) => `It said: “${reason}”`,
    human: (reason: string) => `Reason: ${reason}`,
    model: (model: string) => `Model, by its own account: ${model}`,
    viaApp: (title: string | null) => (title ? `via “${title}”` : 'via an app'),
  },

  draft: {
    made: (agent: string) => `${agent} created this project`,
  },

  /** Connecting an agent with a prompt: the card in settings, and the page the agent's link opens. */
  connect: {
    title: 'Connect an AI agent',
    lead: 'Paste this to your agent. It will ask you to open a page in Aina, where you press Connect.',
    promptLabel: 'Prompt for your agent',
    prompt: link.connectPrompt,
    copyPrompt: 'Copy',
    logInFirst: 'Sign in to decide whether to connect the agent.',
    codeTitle: 'Confirm the agent’s connection',
    codeLead: 'Enter the code your agent gave you.',
    code: 'Code',
    codeSubmit: 'Continue',
    missing: {
      gone: {
        title: 'Request not found',
        body: 'It may have expired or been handled already, or the code is wrong. Ask the agent to request again. If it’s a tool, press Connect there again.',
      },
      late: {
        title: 'The agent didn’t connect',
        body: 'Ask it to request again. When you confirm, open More and choose the same agent under “Connect as”. Its settings are still there.',
      },
      lateTool: {
        title: 'The tool didn’t finish connecting',
        body: 'Press Connect in the tool again. When you confirm, open More and choose the same agent under “Connect as”. Its settings are still there.',
      },
    },
    wants: (name: string) => `${name} wants to connect to your Aina`,
    compare: 'If this isn’t the code your agent gave you, don’t connect.',
    /** For a tool that has no code to compare: where approving sends the browser is what to check. */
    returnsTo: 'After you allow it, you go back to',
    /** “Connect” was pressed before the page had been in front long enough to take it. */
    pressAgain: 'Press once more',
    returnsToCheck: 'If this isn’t the tool where you just pressed Connect, don’t allow it.',
    asked: (byTool: boolean, when: string, ip: string | null) =>
      `${byTool ? 'The tool chose its own name.' : 'The agent reported its own name and system.'} Requested ${when}${ip ? ` from ${ip}` : ''}.`,
    connectAs: 'Connect as',
    asNew: 'New agent',
    /** For an agent of theirs that is connected again, from another computer say. */
    carriesOn: (name: string) => `Connect as your existing “${name}”`,
    keeps: 'The name and settings stay the same.',
    /** `button` says useNamesake. */
    namesake: (name: string, button: string) =>
      `You already have a “${name}”. If you changed computers or reinstalled it, ${button}.`,
    useNamesake: 'connect as that one',
    reach: 'It can change all your projects, except private ones.',
    reachListed: 'It can use only the projects you check. It can’t see the others, or ones you create later.',
    reachKept: (n: number) =>
      n
        ? `It can use only the ${count(n, 'project')} set for it before.`
        : 'With its previous settings, it has no projects to use. After connecting, add some under Settings → Agents.',
    limitedToken: 'It has an old token limited to some projects. That limit doesn’t apply to this new connection.',
    reachBrowser: 'It can also use websites you’ve signed in to in Aina’s browser.',
    more: 'More',
    connect: 'Connect',
    notMine: 'This isn’t mine',
    asWhom: (name: string, until: string) => `You’re connecting it as “${name}”. The request is valid until ${until}.`,
    decided: {
      approved: {
        title: (name: string) => `${name} is connecting`,
        body: 'You’ve allowed it, and it will connect by itself in a few seconds. You can close this page.',
      },
      connected: { title: (name: string) => `${name} is connected`, body: 'Go back to your agent to continue.' },
      refused: { title: () => 'Request declined', body: 'This request can’t be used anymore. The agent got nothing.' },
    },
    /** Approved, and the browser was sent back to the tool, which fetches its token from there. */
    returning: {
      title: (name: string) => `${name} is allowed`,
      body: 'Go back to the tool. If it hasn’t finished, press Connect there again.',
    },
    addressOnly: 'If your tool only takes a URL, paste this MCP URL and press Connect.',
    manage: 'Agent settings',
    open: 'Open Aina',
  },

  agents: {
    /** How an agent is named wherever a person reads it. Both parts are its own words. */
    label: (name: string, system: string | null) =>
      system === null || system === name ? name : `${name} on ${system}`,
    connectAnother: 'Connect another',
    byHand: 'Add by hand',
    createLead: 'For tools that can’t follow the steps above. Create the agent, then give it a token.',
    neverConnected: 'Never connected',
    /** Several agents behind one connection. */
    personas: {
      count: (n: number) => count(n, 'agent'),
      under: (name: string) => `Agents under “${name}”`,
      showAll: (n: number) => `Show all ${n}`,
      showFew: 'Show fewer',
      removeBody:
        'Its name stays in the history, and its avatar is deleted. It can register with the same name again later.',
    },
    name: 'Name',
    namePlaceholder: 'Such as: Rakazo',
    reach:
      'By default, agents can change all your projects. To limit one agent, open it and change its settings. To limit all of them, set the project to Read-only or Private under Sharing.',
    onlySome: 'Only some projects',
    canBrowse: 'Can use the browser',
    canBrowseHint:
      'Including websites you’ve signed in to in Aina’s browser. You can watch, pause it or take over at any time.',
    canCreate: 'Can create projects by itself',
    canCreateHint: 'The projects start out as drafts, and you’re the owner.',
    create: 'Create',
    created: (name: string) => `Created agent “${name}”`,
    since: (when: string) => `Created: ${when}`,
    rename: 'Rename',
    save: 'Save',
    cancel: 'Cancel',
    updated: 'Agent updated',
    revoke: 'Remove',
    removeAvatar: 'Remove avatar',
    avatarRemoved: (name: string) => `Removed the avatar of ${name}. It can set another one`,
    revokeTitle: (name: string) => `Remove “${name}”?`,
    revokeBody:
      'It can’t connect from now on, and all its tokens are revoked. This can’t be undone. What it did and the history stay.',
    revokeConfirm: 'Remove',
    revoked: (name: string) => `Removed “${name}”`,
    tokensTitle: 'Tokens',
    tokensHint: 'AI tools use these to connect to Aina. Agents connected with the prompt get one by themselves.',
    tokenUnnamed: 'Unnamed token',
    /** null is a project the person cannot see. */
    tokenOnly: (names: readonly (string | null)[]) =>
      `Only ${list(names.map((n) => (n === null ? 'a project you can’t see' : `“${n}”`)))}`,
    tokenExpires: (when: string) => `Expires ${when}`,
    tokenNoExpiry: 'Never expires',
    tokenExpired: 'Expired',
    tokenUsed: (when: string, from: string | null) => `Last used: ${when}${from ? `, ${from}` : ''}`,
    tokenNeverUsed: 'Never used',
    tokenCreated: (when: string) => `Created: ${when}`,
    revokeToken: 'Revoke',
    revokeTokenOf: (name: string) => `Revoke token “${name}”`,
    tokenRevoked: 'Token revoked. It stops working from the next request',
    issueTitle: (name: string) => `Create a token for “${name}”`,
    tokenName: 'Token name (optional)',
    tokenNamePlaceholder: 'Such as: Claude on my laptop',
    expiry: 'Expires',
    expiryNever: 'Never',
    expiryDays: (n: number) => `In ${count(n, 'day')}`,
    issue: 'Create token',
    issuedTitle: 'New token',
    issuedOnce: 'Shown only this once. Copy it to your AI tool now.',
    token: 'Token',
    mcpUrl: 'MCP URL',
    header: 'Header',
    configJson: 'MCP configuration (JSON)',
    configHint: 'Most tools that support MCP (Claude Desktop, Cursor and others) use this format.',
    claudeCode: 'Claude Code command',
    copy: 'Copy',
    copyToken: 'Copy token',
    copyUrl: 'Copy URL',
    copyHeader: 'Copy header',
    copyConfig: 'Copy configuration',
    copyCommand: 'Copy command',
    copied: 'Copied',
    copyFailed: 'Couldn’t copy. Select it by hand',
    done: 'I’ve copied it',
  },

  /** The browser or the terminal cannot be used. An admin is told why; everyone else, whom to ask. */
  notReady: {
    off: { browser: 'The browser isn’t enabled', terminal: 'The terminal isn’t enabled' },
    broken: { browser: 'The browser isn’t available right now', terminal: 'The terminal isn’t available right now' },
    askAdmin: { off: 'Ask an admin to enable it.', broken: 'Ask an admin to look into it.' },
    settings: { off: 'Enable', broken: 'See settings' },
  },

  browser: {
    label: 'Browser',
    openFor: (project: string) => `Open the browser of “${project}”`,
    loading: 'Loading…',
    starting: 'Opening the browser…',
    lost: 'Connection lost. Reconnecting…',
    ended: 'You can’t view this browser anymore.',
    screen: (title: string) => `Browser screen: ${title || 'blank page'}`,
    screenAlt: 'Browser screen',
    crashed: 'The browser closed. Your tabs are still there and come back when you reopen it.',
    reopen: 'Reopen',
    retired: 'This project is archived, so its browser can’t be used.',

    tabs: 'Tabs',
    untitled: 'New tab',
    closeTab: (title: string) => `Close tab “${title}”`,
    newTab: 'New tab',
    moveHint: 'Drag to reorder, or press Alt and Shift with the left or right arrow key.',
    moveOf: (title: string) => `Move tab “${title}”: drag, or press the up and down arrow keys`,
    moved: (title: string, at: number, of: number) => `“${title}” moved to position ${at} of ${of}`,
    pictures: {
      label: 'Picture',
      auto: 'Auto',
      sharp: 'Sharp',
      light: 'Data saver',
      lowered: 'Couldn’t keep up, so the resolution and frame rate are lower',
      loweredElsewhere: 'Another device is using the data saver picture',
    },
    tabMenu: {
      moveLeft: 'Move left',
      moveRight: 'Move right',
      label: 'Tab menu',
      reload: 'Reload',
      duplicate: 'Duplicate tab',
      close: 'Close',
      closeOthers: 'Close other tabs',
      closeRight: 'Close tabs to the right',
    },
    /** On the front of an agent's group of tabs. */
    group: { acting: 'Working', waiting: 'Needs you', paused: 'Paused', human: 'You’re in control', idle: 'Idle' },
    groupLabel: (name: string, standing: string, n: number) => `Tabs of ${name}, ${lower(standing)}, ${n} in all`,
    tabCount: (n: number) => count(n, 'tab'),
    closeList: 'Close tab list',
    back: 'Back',
    forward: 'Forward',
    reload: 'Reload',
    stop: 'Stop loading',
    address: 'Address',
    addressHint: 'Search or enter an address',
    suggestions: 'Suggestions',
    menu: {
      label: 'Page menu',
      openLink: 'Open link in new tab',
      copyLink: 'Copy link address',
      openImage: 'Open image in new tab',
      copyImage: 'Copy image address',
      cut: 'Cut',
      copy: 'Copy',
      paste: 'Paste',
      selectAll: 'Select all',
      search: (words: string) => `Search Google for “${words}”`,
      back: 'Back',
      forward: 'Forward',
      reload: 'Reload',
      inspect: 'Inspect',
      copyFailed: 'This browser doesn’t let web pages copy. Use another browser',
      pasteByKeys: 'The clipboard can’t be read here. Press Ctrl+V or ⌘V to paste',
    },
    site: {
      label: 'Site information',
      notSecure: 'Not secure',
      secure: 'Connection is secure',
      secureBody: 'What you and this site send each other is encrypted.',
      open: 'Connection isn’t secure',
      openBody:
        'It isn’t encrypted, so others may see or change the contents. Don’t enter passwords or credit card numbers here.',
      none: 'This page isn’t connected to a site',
      app: 'This is an app written by an agent',
      appBody: 'It opens only during testing and isn’t on the internet.',
    },
    more: {
      label: 'More',
      zoom: 'Zoom',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      zoomReset: 'Reset to 100%',
      find: 'Find…',
      devtools: 'Developer tools',
      wide: 'Desktop site',
      clear: 'Clear browsing data…',
    },
    find: {
      label: 'Find in page',
      count: (at: number, count: number, most: number) => `${at}/${count >= most ? `${most}+` : count}`,
      none: 'Not found',
      next: 'Next',
      previous: 'Previous',
      close: 'Close find',
    },
    trouble: {
      refused_address: { title: 'This address can’t be opened', body: 'It’s on this server’s own network.' },
      closed_address: {
        title: 'This address isn’t allowed yet',
        body: 'It’s on the internal network. An admin has to allow it in Settings.',
      },
      stand_in_address: {
        title: 'Can’t tell where this site is',
        body: 'This server was given a fake address used by proxy tools. Ask an admin to check the server’s network settings.',
      },
      no_name: { title: 'Site not found', body: 'Check the address for typos.' },
      no_answer: { title: 'Can’t connect to this site', body: 'It may be down for now, or it refused the connection.' },
      timeout: { title: 'The site took too long to respond', body: 'It may be busy. Try again later.' },
      certificate: {
        title: 'This connection isn’t secure',
        body: 'There’s a problem with the site’s certificate. Someone may be impersonating it, so it wasn’t opened.',
      },
      secure: {
        title: 'Couldn’t make a secure connection',
        body: 'There’s a problem with the site’s encryption settings.',
      },
      crashed: { title: 'This page crashed', body: 'Reloading usually fixes it.' },
      other: { title: 'This page can’t be opened', body: 'Try again later.' },
    },
    retry: 'Reload',

    noAgent:
      'No agent can use the browser here. The agent has to be able to edit this project and have the browser turned on in its settings, and “Agents can use the browser” has to be on in the project’s settings.',
    openSettings: 'Go to settings',
    ownOnly: 'Everyone has their own browser, and only they can see what’s in it.',

    status: {
      acting: (name: string) => `${name} is working`,
      waiting: (name: string) => `${name} is waiting for you`,
      idle: (name: string) => `${name} isn’t doing anything`,
      paused: (name: string) => `${name} is paused until you press Resume`,
      human: (name: string) => `You’re in control of the tabs of ${name}`,
    },
    statusHint: {
      human:
        'It can’t see the screen now. After you hand back, passwords and anything else you typed stay hidden from it.',
      paused: 'Anything it tries to do now is refused.',
      appHuman:
        'Meanwhile, the app can’t write or download. It reloads when you hand back, and what you typed isn’t kept.',
    },
    trying: (app: { title: string; number: number; preview: boolean }, name: string, control: boolean) => {
      const mode = app.preview ? 'not published, read-only' : control ? 'live' : 'live, so it really writes'
      const who = control
        ? `The app sees you as ${name}, not as yourself`
        : `The app sees ${name} as the person signed in`
      return `Testing version ${app.number} of the app “${app.title}” (${mode}). ${who}.`
    },
    pause: 'Pause',
    resume: 'Resume',
    take: 'Take over',
    giveBack: 'Hand back',
    pauseOf: (name: string) => `Pause ${name}`,
    resumeOf: (name: string) => `Resume ${name}`,
    takeOf: (name: string) => `Take over the tabs of ${name}`,
    giveBackTo: (name: string) => `Hand back to ${name}`,
    field: 'Type into the page',
    fieldHint: 'What you type goes to the page. Press F6 to leave.',
    ownTabs: 'Agents can’t see your tabs, but they share your sign-ins.',
    keyboard: 'Keyboard',

    devtools: {
      label: 'Developer tools',
      open: 'Developer tools (F12)',
      close: 'Close developer tools',
      resize: 'Resize developer tools',
      console: 'Console',
      network: 'Network',
      errors: (n: number) => count(n, 'error'),
      clear: 'Clear',
      keep: 'Preserve log',
      filter: 'Filter',
      level: 'Level',
      levels: { debug: 'All', info: 'Info and above', warning: 'Warnings and errors', error: 'Errors only' },
      levelOf: { debug: 'Debug', info: 'Info', warning: 'Warning', error: 'Error' },
      emptyConsole: 'No messages on this page yet.',
      emptyNetwork:
        'Requests made after you open developer tools are listed here. Reload to see the ones made while loading.',
      noMatch: 'Nothing matches.',
      earlier: (n: number) => `Show ${count(n, 'earlier message')}`,
      flooded: 'This page logged too many messages, so some weren’t kept.',
      cleared: 'The page cleared the console',
      noResult: 'No result: it ran too long, or the page has changed.',
      times: (n: number) => `Repeated ${count(n, 'time')}`,
      stack: 'Call stack',
      from: {
        frame: (name: string) => (name ? `iframe ${name}` : 'iframe'),
        worker: (name: string) => `worker ${name}`,
      },
      gone: 'This object no longer exists. The page may have changed.',
      moreProperties: (n: number) => `${count(n, 'more property', 'more properties')} not listed`,
      noProperties: 'No properties',
      run: 'Run JavaScript',
      runHint: 'Type JavaScript and press Enter. Don’t paste code you don’t understand',
      runNotYours: 'Take over to run JavaScript here.',
      columns: { name: 'Name', status: 'Status', type: 'Type', size: 'Size', time: 'Time' },
      pending: 'Pending',
      failed: 'Failed',
      cached: 'Cached',
      back: 'Back to list',
      general: 'General',
      facts: {
        url: 'URL',
        method: 'Method',
        status: 'Status',
        type: 'Type',
        from: 'Source',
        started: 'Started',
        wait: 'Waiting for response',
        total: 'Total time',
      },
      requestHeaders: 'Request headers',
      responseHeaders: 'Response headers',
      noHeaders: 'No headers',
      content: 'Contents',
      showContent: 'Load contents',
      requestContent: 'Request body',
      responseContent: 'Response body',
      noContent: 'Empty, or no longer kept by the browser.',
      binary: (size: string) => `Not text, ${size}`,
      cut: 'Too long. Only the first 1 MB is shown.',
      ms: (n: number) => (n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(2)} s`),
    },

    /** For a screen reader: what the agents are doing, and what each waits for. */
    announced: (said: readonly string[]) => said.join('. '),
    needs: {
      help: (name: string) => `${name} needs your help`,
      approval: (name: string) => `${name} needs your approval`,
    },
    needsBody: (project: string, message: string) => `${project}: “${message}”`,
    helpAt: (host: string) => `Its tab is on ${host} now.`,
    goSee: 'Take a look',
    seeTab: 'See the tab',
    helpWhy: { login: 'sign-in needed', captcha: 'human verification', other: 'something for you to handle' },
    dismiss: 'No need, let it continue',

    /** What the agent says it is, never shown as a fact. */
    approvalKind: {
      pay: 'Pay',
      send: 'Send',
      publish: 'Publish',
      delete: 'Delete',
      other: 'Other',
    },
    fillTitle: (name: string) => `${name} wants to fill in a site from the password manager and needs your approval`,
    fillItem: 'Item',
    fillFields: 'Hidden fields',
    fillRemember:
      'If you allow it, this site is remembered and you won’t be asked again for this item. You can remove it in the password manager.',
    agree: 'Allow',
    contentsTitle: (name: string) => `${name} wants to read what a website answers`,
    contentsWarning:
      'The responses may hold sign-in tokens and personal data. If you allow it, it can read them until this tab is closed.',
    approvalTitle: (name: string) => `${name} wants to press a button on a page and needs your approval`,
    approvalSite: 'Site',
    approvalNoSite: 'A page without an address',
    approvalApp: (title: string) => `The app “${title}”, being tested`,
    approvalButton: 'Button text',
    approvalSays: (name: string) => `${name} says`,
    approvalDoes: 'What it does',
    approvalTarget: 'To',
    approvalAmount: 'Amount',
    approvalCheck:
      'Aina checked the site. The button text comes from the page, and the rest from the agent. Compare it with the screen before you decide.',
    approve: 'Approve once',
    reject: 'Decline',
    takeInstead: 'I’ll do it myself',

    dialogTitle: (host: string) => `Message from ${host || 'the page'}`,
    dialogAnswer: 'Answer',
    ok: 'OK',
    cancel: 'Cancel',

    chooserTitle: 'The page is asking for a file',
    chooserHint: 'Choose from this project’s Files. To use a file on your computer, upload it to Files first.',
    chooserFilter: 'Find files',
    chooserEmpty: 'No matching files in Files.',
    chooserSend: 'Give to page',

    others: (names: readonly string[]) => `The browser is being used by agents of ${list(names)}`,
    agents: 'Agents that can use the browser',
    log: 'Activity',
    logEmpty: 'No activity yet.',
    entry: {
      open: (l: string, h: string) => (l ? `Opened “${l}” to test it` : `Opened ${h || 'a page'}`),
      read: () => 'Read the page',
      click: (l: string) => (l ? `Clicked “${l}”` : 'Clicked a spot on the screen'),
      type: (l: string) => (l ? `Filled in “${l}”` : 'Filled in a field'),
      fill: (l: string) => (l ? `Filled “${l}” into the page` : 'Filled in from the password manager'),
      select: (l: string) => (l ? `Chose an option in “${l}”` : 'Chose an option'),
      scroll: () => 'Scrolled the page',
      press: (l: string) => (l ? `Pressed keys in “${l}”` : 'Pressed keys'),
      back: () => 'Went back a page',
      reload: () => 'Reloaded the page',
      resize: (l: string) => (l === 'phone' ? 'Switched to phone size' : 'Switched to desktop size'),
      upload: (l: string) => `Uploaded ${l}`,
      screenshot: () => 'Looked at the screen',
      devtools: () => 'Read the developer tools',
      held: (l: string) => `Tried to press “${l}”, and Aina held it back`,
      help: (l: string) => `Asked you for help: ${l}`,
      asked: (l: string) => `Asked you to approve “${l}”`,
      approved: (l: string) => `You approved “${l}”`,
      site_agreed: (l: string, h: string) => `You allowed “${l}” on ${h}`,
      contents_asked: (_l: string, h: string) => `Asked you to let it read what ${h} answers`,
      contents_agreed: (_l: string, h: string) => `You let it read what ${h} answers`,
      contents_rejected: (_l: string, h: string) => `You didn’t let it read what ${h} answers`,
      rejected: (l: string) => `You declined “${l}”`,
      paused: () => 'You paused it',
      resumed: () => 'You resumed it',
      taken: () => 'You took over',
      returned: () => 'You handed back',
      download: (l: string) => `Downloaded ${l} to Files`,
      download_failed: (l: string) => `Couldn’t download: ${l}`,
      refused_address: (_l: string, h: string) => `Couldn’t open ${h || 'a page'}`,
      crashed: () => 'The browser crashed and was closed',
      memory: () => 'The browser used too much memory and was closed',
      allowed: (l: string) => `You let ${l} use the browser`,
      disallowed: (l: string) => `You stopped ${l} from using the browser`,
      wiped: () => 'You cleared the browsing data',
    },
    guardNote:
      'Buttons that pay, send or delete are held back until you decide, but Aina only recognizes common wording and may miss some. For accounts that matter, watch the screen or do it yourself.',

    wipe: 'Clear browsing data',
    wipeTitle: 'Clear this project’s browsing data?',
    wipeBody:
      'This closes all tabs, signs out of every website in this browser, and clears your browsing history and top sites. It can’t be undone. It affects only your own browser, and the activity is kept.',
    history: {
      title: 'History',
      search: 'Search history',
      empty: 'No history yet',
      none: 'No matching history',
      remove: (title: string) => `Delete “${title}”`,
      clear: 'Clear all',
      clearTitle: 'Clear all browsing history?',
      clearBody:
        'This clears only your browsing history in this project. You stay signed in and your tabs stay open. It can’t be undone.',
      more: 'Load more',
    },
    sites: {
      label: 'Top sites',
      add: 'Add site',
      address: 'Address',
      confirm: 'Add',
      invalid: 'Enter an address, such as example.com',
      options: (name: string) => `Options for ${name}`,
      pin: 'Pin',
      unpin: 'Unpin',
      remove: 'Remove',
    },
    wiped: 'Browsing data cleared',

    badge: { needs: 'Needs you', acting: 'Working', others: 'In use' },
    badgeLabel: {
      needs: (name: string) => `${name}, an agent is waiting for you`,
      acting: (name: string) => `${name}, an agent is working`,
      others: (name: string) => `${name}, in use by someone else’s agent`,
    },

    admin: {
      title: 'Browser',
      lead: 'The Chromium that agents use runs on this server.',
      ready: (running: number) => `Ready, ${running || 'none'} open now.`,
      drawing: (d: DrawnBy) => {
        const by = { unknown: 'not known until the browser is first opened', cpu: 'CPU', gpu: 'graphics card' }[d.using]
        const note = {
          none: '',
          no_device: ' No graphics card was found, so the CPU is used.',
          not_used: ' The graphics card isn’t being used, so the CPU is. Check the driver.',
          not_sandboxed:
            ' With this graphics card, Chromium’s rendering process can’t enter its sandbox, so the CPU is used to stay safe.',
          gpu_crashed:
            ' The graphics card process kept crashing, so the CPU is used. Restart the browser service to try again.',
        }[d.note]
        return `Page rendering: ${by}${d.device ? ` (${d.device})` : ''}.${note} This only speeds up drawing the pages. The picture sent to your screen is still compressed by the CPU.`
      },
    },
  },

  automation: {
    title: 'Automation',
    card: (n: number, stuck: number) =>
      stuck ? `${n} in all, ${stuck} need${stuck === 1 ? 's' : ''} attention` : `${n} in all`,
    empty: 'No automations yet',
    loadFailed: 'Couldn’t load the automations.',
    tryAgain: 'Try again',
    add: 'New',
    pauseAll: 'Pause all',
    resumeAll: 'Resume all',
    pausedAll: 'Paused this project’s automations',
    resumedAll: 'Resumed this project’s automations',
    allPaused: 'All of this project’s automations are paused.',
    readOnly: 'The project is archived, so its automations have stopped.',
    enabledOf: (name: string) => `Turn on “${name}”`,
    resumed: (name: string) => `Turned on “${name}”`,
    paused: (name: string) => `Paused “${name}”`,
    sources: { cron: 'Schedule', webhook: 'Webhook' },
    schedule: {
      presets: { hourly: 'Hourly', daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', custom: 'Custom' },
      weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      said: {
        hourly: () => 'Every hour',
        daily: (time: string) => `Every day at ${time}`,
        weekdays: (time: string) => `Weekdays at ${time}`,
        weekly: (time: string, day: string) => `Every ${day} at ${time}`,
        custom: (_time: string, _day: string, cron: string) => cron,
      } satisfies Record<string, (time: string, day: string, cron: string) => string>,
    },
    calls: (method: string, host: string) => `${method} ${host}`,
    runsApp: (title: string | null) => (title === null ? 'Runs a deleted app' : `Runs “${title}”`),
    next: (when: string) => `Next: ${when}`,
    nextThree: 'Next runs',
    lastFailed: (when: string, why: string) => `Failed ${when}: ${why}`,
    url: 'URL',
    secret: 'Key',
    savedBy: 'Last changed',
    setBy: (who: string) => `Set up by ${who}`,
    runsAs: 'Runs as',
    permissionsOf: (name: string) => `With the permissions of ${name}`,
    runNow: 'Run now',
    started: 'Started',
    edit: 'Edit',
    remove: 'Delete',
    removeTitle: (name: string) => `Delete “${name}”?`,
    removeBody: 'Its run history is deleted too, and the webhook URL stops working right away. This can’t be undone.',
    removed: (name: string) => `Deleted “${name}”`,
    added: (name: string) => `Added “${name}”`,
    changed: (name: string) => `Saved “${name}”`,
    allow: 'Allow',
    askSite: (site: string, names: readonly string[]) =>
      `${quoted(names)} ${names.length === 1 ? 'wants' : 'want'} to send data to ${site}, which is a new site.`,
    allowSiteOf: (site: string) => `Allow sending to ${site}`,
    siteAllowed: (site: string) => `Allowed sending to ${site}`,
    afterArchive: 'Archiving stopped these. Which ones should be turned on again? Missed runs aren’t made up.',
    afterRewind:
      'The project was rolled back, so these are stopped. Make sure they won’t do things twice before you turn them on.',
    reopen: (n: number) => (n ? `Turn on ${n}` : 'Turn on'),
    reopened: (n: number) => `Turned on ${count(n, 'automation')}`,
    hookUrl: 'Webhook URL',
    copyUrl: 'Copy URL',
    hookHint:
      'Paste it into the webhook settings of the other service. Anyone who knows the URL can trigger this, so keep it private.',
    renew: 'Replace URL',
    renewTitle: 'Replace the webhook URL?',
    renewBody: 'The old URL stops working right away. Enter the new one at the other service.',
    renewed: 'URL replaced',
    startSigning: 'Require signing',
    stopSigning: 'Stop requiring signing',
    signingOn: 'Requests without a valid signature are now refused',
    signingOff: 'Signatures are no longer checked',
    signingKey: 'Signing key',
    copyKey: 'Copy key',
    signingOnce: 'Paste it into the secret field of the other service. Shown only this once.',
    signedBy: (header: string) => `Requests must be signed with HMAC-SHA256 in ${header}.`,
    runs: 'Run history',
    runsOf: (name: string) => `Run history of “${name}”`,
    noRuns: 'It hasn’t run yet.',
    more: 'See earlier',
    states: {
      waiting: 'Waiting',
      sending: 'Running',
      done: 'Done',
      failed: 'Failed',
      skipped: 'Skipped',
      cancelled: 'Cancelled',
    },
    runSources: { cron: 'Schedule', webhook: 'Webhook', manual: 'By hand', replay: 'Replay' },
    late: 'Late',
    again: (n: number, when: string) => `Tried ${count(n, 'time')}, next try ${when}`,
    received: 'Received',
    answered: 'Response',
    appAnswered: 'App’s response',
    appSaid: 'App’s error message',
    notText: 'Not text, or already cleared',
    nothingInIt: 'Empty.',
    replay: 'Replay',
    sites: 'Allowed sites',
    sitesHint: 'Automations can send only to the sites listed here, and to sites that their key allows.',
    keysAre: 'Keys for automations are in this project’s ',
    siteRemove: 'Revoke',
    siteRemoveOf: (site: string) => `Revoke ${site}`,
    siteRemoved: (site: string) => `Stopped sending to ${site}`,
    form: {
      newTitle: 'New automation',
      editTitle: 'Edit automation',
      name: 'Name',
      namePlaceholder: 'Such as: Check ticket prices every morning',
      when: 'When',
      webhookHint: 'When another service sends data. You get the URL after saving.',
      repeat: 'Repeat',
      weekday: 'Day',
      weekdayName: (d: string) => d,
      time: 'Time',
      timezone: 'Time zone',
      cron: 'Cron expression',
      cronHint:
        'Five fields: minute, hour, day, month, weekday. For example, */15 9-17 * * 1-5 is every 15 minutes from 9:00 to 17:59 on weekdays.',
      cronWrong: 'This schedule isn’t valid, or never happens.',
      nextTimes: (times: readonly string[]) => `Next: ${times.join(', ')}`,
      what: 'What to do',
      does: { call: 'Call a URL', app: 'Run an app' },
      app: 'App',
      appHint: (webhook: boolean) =>
        `Runs ${webhook ? 'the backend' : 'scheduled() in the backend'} of the live version, with the permissions of whoever saved this, up to the User role. It isn’t retried if it fails.`,
      hook: 'Webhook path',
      hookHint:
        'The name after /api/hooks/, the same as in the app’s code. Only lowercase letters, numbers and - are allowed.',
      method: 'Method',
      noSecret: 'No key',
      addSecret: 'Add a key in the password manager',
      secretOf: (name: string, sites: readonly string[]) => `${name} (${sites.join(', ')})`,
      secretHint: 'Aina adds it to the request and sends it only to the sites it allows.',
      forward: 'Forward what the webhook received as is',
      body: 'Body (optional)',
      headers: 'Headers (optional)',
      headersHint: 'One per line. Use a key for sign-in headers. Everyone can see what you write here.',
      headersWrong: 'Each line has to look like “Name: value”',
      save: 'Save',
      cancel: 'Cancel',
    },
  },

  about: {
    label: 'This Aina',
    version: 'Version',
    commit: 'Commit',
    noCommit: 'Not recorded: this Aina was built by hand or runs from source',
    debug: 'Debug information',
    debugLead: 'Paste this into your bug report. It has no addresses, names or content.',
    copy: 'Copy',
    report: 'Report a problem on GitHub',
  },

  usage: {
    mine: 'My projects',
    others: 'Other people’s projects',
    free: 'Free disk space',
    none: 'You don’t own any projects yet.',
    unknown: 'Can’t be measured now',
    partial: 'Part of it can’t be measured now and isn’t in the total',
    parts: {
      content: 'Content (docs, sheets, databases)',
      files: 'File library (with old versions and trash)',
      history: 'Change history',
      points: 'Restore points',
      apps: 'Apps (code and builds)',
      terminal: 'Terminal working folder',
      browser: 'Browser (sign-ins and cache)',
      other: 'Other (exports and pre-upgrade copies)',
    },
    clear: 'Clean up',
    clearOf: (name: string) => `Clean up the terminal of “${name}”`,
    clearable: (size: string) =>
      `${size} is installed packages, which you can remove. They’re reinstalled the next time the terminal is used.`,
    cleared: (size: string) => `Removed ${size}`,
    clearing: 'Still cleaning up. Check back in a moment',
    nothingToClear: 'There’s nothing to clean up right now',
  },
  secrets: {
    title: 'Password manager',
    myTitle: 'All your projects',
    myHint:
      'Your own items and those of the projects you own are all here. Agents and apps never see what is in hidden fields.',
    projects: 'Where it can be used',
    allProjects: 'All projects',
    allProjectsHint: 'You and your agents can use it in every project.',
    someProjects: 'Only in selected projects',
    someProjectsHint:
      'Each project gets its own copy, which you change separately. The project’s apps can use it, and so can agents of members with the Developer role or higher.',
    pickProject: 'Select at least one project',
    projectHint:
      'Only for this project: apps sign in to sites, agents fill in forms in the browser, and keys are for automations and for requests agents send. Agents need the Developer role. Members see only the names.',
    memberHint: 'Set by the project owner. You see only the names.',
    archived: 'The project is archived, so nothing here can change.',
    empty: 'No items yet',
    howMany: (n: number) => (n ? count(n, 'item') : 'No items yet'),
    risk: 'Use a key with as few permissions as possible. Agents that can use it can do anything on these sites, including deleting things and spending money. If a site changes the key and sends it back, Aina can’t recognize it.',
    kindLabel: 'Type',
    kinds: { login: 'Login', identity: 'Identity', custom: 'Custom', key: 'Key' },
    add: 'Add',
    addTitle: 'Add item',
    edit: 'Edit',
    editOf: (name: string) => `Edit “${name}”`,
    remove: 'Delete',
    removeOf: (name: string) => `Delete “${name}”`,
    removeTitle: (name: string) => `Delete “${name}”?`,
    removeBody: {
      item: 'Apps and agents that use it stop working right away.',
      key: 'Automations and agents that use it stop working right away.',
    },
    removed: (name: string) => `Deleted “${name}”`,
    saved: (name: string) => `Saved “${name}”`,
    save: 'Save',
    cancel: 'Cancel',
    name: 'Name',
    namePlaceholder: {
      login: 'Such as: Online shop',
      identity: 'Such as: My passport',
      custom: 'Such as: Membership',
      key: 'Such as: GitHub (read-only)',
    },
    fields: 'Fields',
    fieldsHint: 'Fields you leave empty aren’t saved.',
    /** What a new item's fields are called. Whoever saves it may rename them. */
    templates: {
      username: 'Username',
      password: 'Password',
      key: 'Key',
      legalName: 'Name in your own language',
      surname: 'Surname on passport',
      givenName: 'Given names on passport',
      birthday: 'Date of birth',
      gender: 'Gender',
      nationality: 'Nationality',
      passport: 'Passport number',
      passportExpiry: 'Passport expiry date',
      nationalId: 'National ID number',
      phone: 'Phone',
      email: 'Email',
      address: 'Address',
    },
    fieldName: 'Field name',
    contentOf: (name: string) => (name ? `Content of “${name}”` : 'Content of the field'),
    kindOf: (name: string) => (name ? `Is “${name}” text or hidden` : 'Text or hidden'),
    fieldKinds: { text: 'Text: agents can see it', hidden: 'Hidden: agents can’t see it' },
    addField: 'Add field',
    removeField: (name: string) => (name ? `Delete field “${name}”` : 'Delete field'),
    kept: 'Saved. Fill in to replace',
    fillAgain: 'Enter it again',
    again: {
      sites: 'The allowed sites changed, so enter this field again.',
      header: 'Where the key goes changed, so enter it again.',
      text: 'To make it text, enter the content again.',
    },
    weak: 'It’s short, or has characters other than English letters, numbers and symbols. Aina may not be able to hide it if a site shows it.',
    refill: 'Someone else filled in the hidden fields. Enter them again before using the item on new sites.',
    where: 'Allowed sites',
    listed: 'Only these sites',
    anywhere: 'Any site',
    anywhereHint: 'Agents ask you before they fill a hidden field on a site for the first time.',
    sites: 'Sites',
    sitesHint: 'Separate with commas. *.example.com includes all subdomains.',
    agreed: 'Sites you’ve allowed',
    removeAgreed: (origin: string) => `Remove ${origin}`,
    agents: 'Agents can use it',
    agentsMay: 'Agents can use it',
    agentsMayNot: 'Agents can’t use it',
    place: 'Where it goes',
    places: {
      bearer: 'Authorization: Bearer (most common)',
      key: 'X-API-Key',
      custom: 'Another header',
    },
    header: 'Header name',
    prefix: 'Text before it (optional)',
    account: (username: string) => `Username: ${username}`,
    goesTo: (sites: readonly string[]) => `Allowed on ${sites.join(', ')}`,
    unreadable: 'Needs to be entered again',
    neverUsed: 'Never used',
    lastUsed: (by: string, when: string) => `Used by ${by}, ${when}`,
    didNotArrive: 'Wasn’t delivered',
    /** One use in the list of them: what was done with which fields. */
    used: {
      fill: (fields: string, host: string) => `filled “${fields}” on ${host}`,
      notFilled: 'not filled in',
      read: (fields: string) => `read “${fields}”`,
      sent: (fields: string) => `sent “${fields}”`,
    },
  },

  terminal: {
    label: 'Terminal',
    openFor: (project: string) => `Open the terminal of “${project}”`,
    loading: 'Loading…',
    lost: 'Connection lost. Reconnecting…',
    ended: 'You can’t view this terminal anymore.',
    quiet: 'No commands running',
    runningBy: (names: readonly string[]) => `${list(names)} ${names.length === 1 ? 'is' : 'are'} running commands`,
    developersOnly: 'Only members with the Developer role can see commands and output.',
    emptyTitle: 'No commands yet',
    emptyBody: 'Commands that agents run appear here live, with their output. You can also open a shell yourself.',

    tabs: 'Commands and shells',
    openShell: 'Open a shell',
    shell: 'My shell',
    /** Beside what is running: whose it is, how it goes and why. `status` is empty for an open shell. */
    bar: (c: { shell: boolean; by: string; status: string; reason: string | null }) => {
      const reason = c.reason && `“${c.reason}”`
      if (!c.shell) return [c.by, lower(c.status), reason].filter(Boolean).join(', ')
      const note =
        'Other members can’t see it. Programs in the same project share a system account with your shell, so don’t type passwords here.'
      return [note, c.status, reason].filter(Boolean).join(' ')
    },
    closeShell: 'Close',
    stop: 'Stop',
    tabName: (c: { kind: 'command' | 'shell'; text: string }) =>
      c.kind === 'shell' ? 'My shell' : firstLine(c.text).slice(0, 80),
    status: (c: { kind: 'command' | 'shell'; startedAt: string; end: CommandEnd | null }) => {
      const { startedAt, end } = c
      if (!end) return c.kind === 'shell' ? '' : `Running, ${span(startedAt, null)}`
      if (c.kind === 'shell') return 'Closed'
      const how = end.why === 'exited' ? (end.code === 0 ? 'Done' : `Failed, code ${end.code}`) : commandEnded[end.why]
      return `${how}, ${span(startedAt, end.at)}`
    },
    field: 'Shell input. Press F6 to leave',
    fieldHint: 'What you type goes to the shell. Press F6 to leave.',
    output: 'Command output',
    gap: '[The middle of the output was too long and wasn’t kept]',
    readable: 'Let screen readers read the output',
    copyAll: 'Copy output',
    copied: 'Output copied',
    copyFailed: 'Couldn’t copy. The browser doesn’t let this page write to the clipboard.',
    copyNothing: 'No output to copy yet',
    openLink: (address: string) => `Open this address in a new tab?\n\n${address}`,
    keys: { label: 'Special keys', left: 'Left', up: 'Up', down: 'Down', right: 'Right' },

    blockedNow: (site: string, others: number) =>
      `Commands can’t connect to ${site} because it isn’t an allowed site.${others ? ` ${others} ${others === 1 ? 'other is' : 'others are'} blocked too.` : ''}`,
    allowedNow: 'Allowed',
    allow: 'Allow',
    allowOf: (site: string) => `Allow ${site}`,
    seeAll: 'See list',
    dismiss: 'Not now',

    row: {
      paused: (n: number) => `${n} paused`,
      blocked: (n: number) => `${n} blocked`,
      open: (n: number) => `${n} on`,
      closed: 'None on',
      size: (mb: number) => megabytes(mb),
    },

    agents: 'Agents',
    agentName: (name: string, owner: string | null) => (owner ? `${name} (${owner})` : name),
    paused: 'Paused. It can’t run new commands',
    pause: 'Pause',
    resume: 'Resume',
    pauseOf: (name: string) => `Pause ${name}`,
    resumeOf: (name: string) => `Resume ${name}`,

    sites: 'Allowed sites',
    noSites: 'None yet. Commands can’t connect to any site.',
    addSite: 'Allow a site',
    addSet: (name: string) => `Add ${name}`,
    commonSites: 'Common sites',
    forbid: (site: string) => `Stop allowing ${site}`,
    sitesNote: 'Allowing a site that takes uploads means the contents of the working folder can be sent there.',
    ownerDecides: 'The project owner decides this.',

    blocked: 'Blocked connections',
    blockedWhy: {
      not_listed: (n: number) => `Not on the list, ${count(n, 'time')}`,
      not_opened: (n: number) => `An internal address that isn’t allowed yet, ${count(n, 'time')}`,
      aina: (n: number) => `Aina itself, never allowed, ${count(n, 'time')}`,
      never: (n: number) => `An address that’s never allowed, ${count(n, 'time')}`,
      stand_in: (n: number) =>
        `The network replaced it with a fake address. Ask an admin to set up DNS, ${count(n, 'time')}`,
    },

    addresses: 'Internal addresses',
    address: (host: string, ports: readonly number[]) =>
      ports.length ? `${host}, ${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}` : host,

    folder: 'Working folder',
    usage: (u: { memoryMb: number; diskMb: number | null }, l: { memoryMb: number; diskMb: number }) =>
      `${u.diskMb === null ? '' : `${megabytes(u.diskMb)} used of ${megabytes(l.diskMb)}. `}Memory ${megabytes(u.memoryMb)} of ${megabytes(l.memoryMb)}.`,
    stopAll: 'Stop all programs',
    stopAllTitle: 'Stop all programs in this project?',
    stopAllBody:
      'Running commands, everyone’s shells and programs left in the background all end. Files aren’t affected.',
    folderNote:
      'Files here aren’t in restore points and don’t change when the project is rolled back. Save what you want to keep to Files.',
    otherShells: (n: number) => `Other people have ${count(n, 'shell')} open.`,
    macNote:
      'This Mac isolates commands with sandbox-exec, which is weaker than Linux containers: commands run as your account, with no limit on the number of processes. Use it only for development and trying things out.',
    older: 'Earlier commands',

    badge: 'Running',
    badgeLabel: (name: string) => `${name}, an agent is running commands`,

    admin: {
      title: 'Terminal',
      lead: 'Agents, and members with the Developer role, can run commands in an isolated place on this server.',
      ready: (running: number) =>
        `Ready, ${running ? `commands running in ${count(running, 'project')}` : 'no commands running'}.`,
      limits: (l: { commands: number; memoryMb: number; diskMb: number; maxMinutes: number }) =>
        `Per project: ${count(l.commands, 'command')} at a time, ${megabytes(l.memoryMb)} of memory and ${megabytes(l.diskMb)} of working folder. A command can run for up to ${count(l.maxMinutes, 'minute')}.`,
    },
  },
}
