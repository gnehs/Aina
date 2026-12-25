/**
 * The words the browser and the terminal program say themselves or load along with the rules they share with
 * aina. core/text.ts has them too, among all the others. A program is one bundled file in its image, and
 * another image makes its container anew, which closes the pages and ends the commands in it: so neither
 * program may load core/text.ts, or every change to a word anywhere would do that (program-files.test.ts).
 */

import type { Words } from './languages'
import { programs as en } from './languages/programs.en'
import { programs as ja } from './languages/programs.ja'
import { programs as zhCN } from './languages/programs.zh-CN'
import { megabytes } from './megabytes'
import { spoken } from './speaking'

const browser = {
  /** Said in the middle of a page's text, so never in words a page would use. */
  page: {
    hidden: '〔使用者填的內容，不提供〕',
    captcha: '〔真人驗證，請用 request_help 請主人處理〕',
  },
  notReady: {
    off: '還沒啟用瀏覽器。管理員可以在「設定」的「瀏覽器」啟用',
    absent: '這台伺服器沒有瀏覽器',
    no_chromium: '伺服器上找不到 Chromium，所以瀏覽器不能用。請管理員安裝，或用 AINA_CHROMIUM 指定位置',
    no_program: '瀏覽器服務沒有回應，所以瀏覽器現在不能用。請管理員照使用說明「瀏覽器」一節檢查 browser 服務有沒有啟動',
    no_address:
      '瀏覽器服務不知道 Aina 自己的網址，或有一個讀不懂，擋不住網頁連到 Aina，所以不提供。Aina 連上時會把網址告訴它。一直是這樣的話，請管理員檢查 AINA_ORIGIN：每個網址都要以 http:// 或 https:// 開頭，改完要重新啟動',
  },
} as const

const terminal = {
  notReady: {
    off: '還沒啟用終端機。管理員可以在「設定」的「終端機」啟用',
    absent: '這台伺服器沒有終端機服務。請管理員照使用說明「終端機」一節加上；只用單一容器的裝法隔不開專案，所以不提供',
    no_program: '終端機服務沒有回應，所以現在不能用。請管理員照使用說明「終端機」一節檢查 terminal 服務有沒有啟動',
    closed: '伺服器正在關閉，請稍後再試',
    system: '終端機沒有通過啟動時的隔離檢查，所以不提供。請管理員看 terminal 服務的紀錄',
    no_users:
      '終端機服務換不了使用者，隔不開專案，所以不提供。請管理員照使用說明「終端機」一節設定容器的 cap_add，不要用一般使用者執行它',
    no_network: '終端機服務不能替專案建立自己的網路，所以不提供。請管理員照使用說明「終端機」一節設定容器的 seccomp',
    not_apart: '終端機有一項隔離檢查沒有通過，所以不提供。請管理員看 terminal 服務的紀錄，裡面寫了是哪一項',
    missing_tools: '終端機服務缺少必要的工具，所以不提供。請管理員改用使用說明裡的映像',
    no_address:
      '終端機服務不知道 Aina 自己的網址，或有一個讀不懂，擋不住指令連到 Aina，所以不提供。Aina 連上時會把網址告訴它。一直是這樣的話，請管理員檢查 AINA_ORIGIN：每個網址都要以 http:// 或 https:// 開頭，改完要重新啟動',
  },
  /** What a command's git reads once its command has ended. git shows it after `remote: `. */
  gitExpired: '這個指令已經結束，不能再用它的身分連到 repo\n',
  /** Before a command whose packages went while nobody used them (docs/decisions/74-terminal-space.md). */
  packages: {
    installing: '套件為了省空間清掉了。正在裝回來，裝好就執行指令',
    notInstalled: '~/app 的套件沒有裝回來，原因看上面。要用到套件的話，執行 cd ~/app && pnpm install',
  },
  npmOnlyPackages:
    '在這裡只能從 npm 下載公開的套件，不能發佈、登入、搜尋或稽核。安裝用 pnpm add <套件名稱>，查版本用 pnpm view <套件名稱> versions',
  /** What a refused connection reads, so the agent knows whom to ask for what. */
  refused: {
    not_listed: (host: string) =>
      `這個專案的指令不能連到 ${host}。需要的話，請專案擁有者在終端機節點的「允許的網站」加上 ${host}\n`,
    not_opened: (host: string) =>
      `不能連到 ${host}：這是內網的位址。要先由管理員在「設定」開放給終端機，專案擁有者再在終端機節點允許\n`,
    aina: () => '不能從終端機連到 Aina。請用 Aina 的工具讀寫資料\n',
    never: (host: string) => `不能連到 ${host}：這是伺服器自己、它的容器網路或不開放的位址\n`,
    stand_in: (host: string) =>
      `不能連到 ${host}：伺服器的網路把網站換成了假位址。請管理員在「設定 → 內網和 DNS」填 DNS，例如 1.1.1.1\n`,
  },
} as const

/** Why the server side of apps does not run here (docs/decisions/28). */
const backend = {
  off: '管理員在「設定」關掉了 APP 的後端',
  absent: '這台 Aina 沒有開終端機服務，後端不會執行',
  no_program:
    '終端機服務沒有回應，APP 的後端現在不能執行。請管理員照使用說明「終端機」一節檢查 terminal 服務有沒有啟動',
  mac: 'Mac 上的隔離比較弱，要用 AINA_TERMINAL=macos 啟動 Aina 才執行 APP 的後端',
  system: 'APP 的後端沒有通過啟動時的隔離檢查，所以不執行。請管理員看 terminal 服務的紀錄',
  no_users:
    '終端機服務換不了使用者，隔不開後端，所以不執行。請管理員照使用說明「終端機」一節設定容器的 cap_add，不要用一般使用者執行它',
  no_network: '終端機服務不能替後端建立沒有網路的環境，所以不執行。請管理員照使用說明「終端機」一節設定容器的 seccomp',
  no_landlock:
    '在這台機器的 Linux 核心上，後端之間的檔案和程序隔不開，所以不執行。請管理員照使用說明「APP 的後端要的核心」一節檢查',
  old_compose:
    '啟動 terminal 服務的 compose.yaml 是舊的，少了給後端用的 /usr/aina 那 18 行，所以不執行。請管理員照使用說明「更新 compose.yaml」一節加上再啟動。裡面有 /run/aina-backend 開頭的舊行時，用那 18 行換掉',
  not_apart: 'APP 後端有一項隔離檢查沒有通過，所以不執行。請管理員看 terminal 服務的紀錄，裡面寫了是哪一項',
  missing_tools: '終端機服務缺少必要的工具，APP 的後端不執行。請管理員改用使用說明裡的映像',
  cannot_start:
    '用現在的上限開不起一個後端程序，所以不執行。請管理員在「設定」調整「APP 後端一個程序的記憶體」，改回預設 512 MB 再試',
  /** What a program is told of a call of its `env`, or an answer, that is not sent. */
  callTooLarge: (mb: number) => `一次送給 Aina 的資料最多 ${mb} MB，請分成幾次`,
  badCall: (path: number, kb: number, depth: number) =>
    `這個呼叫的格式不對，或有一項太長。路徑最多 ${path.toLocaleString('en')} 個字元，標頭最多 200 個、合計 ${kb} KB，資料最多包 ${depth.toLocaleString('en')} 層`,
  badResponse: (kb: number) => `後端的回應不能用。狀態要在 200 到 599 之間，標頭最多 200 個、合計 ${kb} KB`,
  answerTooLarge: (mb: number) => `結果超過 ${mb} MB，一次拿不回來。請縮小範圍，分成幾次讀`,
  tooManyCalls: '同時進行的呼叫太多，請等前面的完成再送',
  answersUnread: '前面拿到的資料還沒有讀完，請讀完再送',
} as const

/** What is wrong with the name of a file, a folder or a tag. */
const fileName = {
  nameBlank: '名稱不能是空白',
  nameShape: '名稱的前後不能有空白，也不能是 . 或 ..',
  nameChars: '名稱裡不能有 /、\\ 或控制字元',
  nameLong: '名稱太長了，最多 255 個位元組（大約 85 個中文字）',
  folderShape: '資料夾用 / 分隔，中間不能有空的一層',
  folderLong: '資料夾太深或太長了',
  tagShape: '標籤不能是空白，也不能有換行或控制字元',
  tagLong: '標籤太長了，最多 50 個字',
} as const

/** What is wrong with the value of a setting, on its own or beside another. */
const settingValue = {
  onOff: '要填 on 或 off',
  number: (min: number, max: number) => `要填 ${min} 到 ${max} 的整數`,
  tooLong: (max: number) => `最多 ${max} 個字`,
  oddCharacters: '有看不見的字元，請重新輸入',
  empty: '不能空白',
  issuer: '要填 https:// 開頭的網址，不含帳號、密碼和 ? 後面的部分',
  origin: (given: string) =>
    `「${given}」不是網址。要有 http:// 或 https://，後面不接路徑，例如 https://aina.example.com`,
  tooMany: (max: number) => `最多 ${max} 個`,
  proxies: '要填代理的層數（1 到 10），或用逗號分隔的位址和網段，例如 172.18.0.0/16',
  server: (given: string) => `「${given}」不是 IP 位址，例如 1.1.1.1`,
  timezone: '不認得這個時區，例如 Asia/Taipei',
  choice: (options: readonly string[]) => `要填其中一個：${options.join('、')}`,
  secret: '太長，或有看不見的字元',
  longerThanMost: (max: number) => `不能超過「指令最多能跑多久」（${max} 分鐘）`,
  largerThanProject: (max: number) => `不能超過每個專案的檔案總量（${megabytes(max)}）`,
  clientId: '有身分服務的網址，就要有 Client ID',
} as const

export const zhTW = {
  browserWords: browser,
  terminalWords: terminal,
  backendWords: backend,
  fileNameWords: fileName,
  settingValueWords: settingValue,
}
export type ProgramWords = Words<typeof zhTW>

const all = spoken<ProgramWords>({ 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN })
export const { browserWords, terminalWords, backendWords, fileNameWords, settingValueWords } = all
