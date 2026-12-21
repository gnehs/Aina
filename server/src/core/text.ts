/** Every user-facing string, in Taiwanese Traditional Chinese. Code and log identifiers stay in English. */
export const text = {
  errors: {
    notFound: '找不到',
    forbidden: (need: string) => `權限不足，這個動作需要「${roleNames[need as keyof typeof roleNames] ?? need}」權限`,
    readOnly: '這個專案已退休，內容是唯讀的。要修改請先復職',
    invalid: '輸入有誤，請依下面的說明修正後再送一次',
    reasonRequired: 'Agent 的寫入動作必須附上 reason，用一句話說明為什麼要改',
    dryRunUnsupported: '這個動作不支援 dry_run',
    conflict: '你讀取之後，有人改過這些內容。請重新讀取，依現在的內容再送一次',
    undoConflict: '這些地方在那次修改之後又被改過。請逐一選擇要還原（revert）或保留（keep）後再送一次',
    unauthenticated: '需要登入，或 token 無效',
    internal: '伺服器發生錯誤',
    unknownAction: '沒有這個動作',
  },
  rules: {
    notesCannotRetire: '筆記區不能退休、刪除或整個分享',
    lifecycleTransition: (from: string, to: string) =>
      `專案目前是「${lifecycleNames[from as keyof typeof lifecycleNames] ?? from}」，不能改成「${lifecycleNames[to as keyof typeof lifecycleNames] ?? to}」`,
    nodeIntoItself: '不能把節點搬到它自己或它的子孫底下',
    nodeNotDeleted: '這個節點沒有被刪除，不需要復原',
    parentDeleted: '要放進去的位置已經被刪除',
    afterNotSibling: 'afterId 必須是新父節點底下的節點，或填 null 排第一個',
    agentCannotCreateProjects: '這個 Agent 沒有建立專案的權限',
    restorePointGone: '這個還原點已被刪除',
  },
  issues: {
    required: '缺少這個欄位',
    expected: (expected: string) => `型別不對，應該是 ${expected}`,
    tooSmall: '太短或太小',
    tooBig: '太長或太大',
    invalidFormat: '格式不對',
    unknownKey: (key: string) => `不認得的欄位「${key}」`,
    invalidValue: (options: string) => `只能是其中之一：${options}`,
    generic: '值不正確',
    titleBlank: '標題不能是空白',
    basis: '請帶上讀取時拿到的 basis（數字）',
  },
  actions: {
    createProject: '建立一個新專案。人建立的直接是使用中；有建立權限的 Agent 建立的是草稿，擁有者是 Agent 的主人。',
    listProjects: '列出你看得到的專案。',
    getProject: '取得一個專案的資訊和整棵樹。回傳的 basis 是之後寫入要帶的版本。',
    retireProject: '退休一個專案：停止運作，內容變成唯讀，仍然可以搜尋和檢視。退休前自動建立還原點。',
    activateProject: '把草稿留下成正式專案，或讓退休的專案復職。',
    createNode: '在專案的樹裡建立一個節點。',
    renameNode: '改一個節點的標題。',
    moveNode: '把節點搬到另一個父節點底下，或在同一層換位置。after 是要排在誰後面，null 表示排第一個。',
    deleteNode: '刪除一個節點，它底下的節點一起看不到。可以用 restore_node 復原。',
    restoreNode: '復原一個被刪除的節點，連同它底下的節點。',
    listChanges: '列出專案的修改紀錄，新的在前。',
    undo: '撤銷一筆修改或整組任務。那些地方之後被改過時不覆蓋，回傳衝突讓你逐一選擇。',
    createRestorePoint: '為整個專案建立一個還原點。',
    listRestorePoints: '列出專案的還原點，新的在前。',
    rewind: '把整個專案倒回某個還原點。倒回前自動建立還原點，反悔就倒回那一點。',
    deleteRestorePoint: '刪除一個還原點。',
    search: '在你看得到的所有專案裡搜尋節點標題。',
  },
  defaults: {
    notesName: '筆記',
  },
} as const

export const roleNames = { view: '檢視', use: '使用', develop: '開發', owner: '擁有者' } as const
export const lifecycleNames = { draft: '草稿', active: '使用中', retired: '退休' } as const
