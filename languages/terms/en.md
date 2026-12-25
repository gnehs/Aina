# English terms

One Chinese term, one English term, everywhere: web, server, `ui`, skills and docs.

## Terms

| 中文 | English | Notes |
|---|---|---|
| 專案 | project | |
| 頁面 / 節點 | page / node | People read “page”, agents read “node” |
| 文件、試算表、資料庫 | document, spreadsheet, database | |
| 工作表 | tab | Never “sheet” |
| 資料表、列、欄（欄位）、格 | table, row, column, cell | |
| 版面 | view | Table, Calendar, Timeline, Gallery |
| 文字、數字、日期、勾選、單選、多選、網址、檔案、關聯 | Text, Number, Date, Checkbox, Select, Multi-select, URL, File, Relation | Lowercase inside a sentence |
| 選項、標籤 | option, tag | |
| 區塊、段落 | block | “paragraph” only for the kind of block |
| 檔案庫 | Files | A place, always capitalized: “in Files” |
| 已刪除的檔案 | Deleted files | |
| 瀏覽器、終端機 | browser, terminal | Capitalized only as a page or section name |
| 工作資料夾 | working folder | |
| AI 夥伴 | agent | “AI agent” where it is introduced |
| 主人 | your user, the agent’s user | Never “owner”: that is the project’s |
| 還原點 | restore point | |
| 倒回 | roll back | |
| 撤銷、復原（⌘Z） | undo | |
| 復原（刪掉的）、還原、取回 | restore | |
| 上線 / 下線 | publish / unpublish | |
| 上線版、上線中、自己上線 | live version, live, go live by itself | |
| 預覽 | preview | |
| 草稿；啟用草稿 | draft; keep | The button is “Keep” |
| 使用中 | active | |
| 封存 / 取消封存 | archive / unarchive | |
| 自動化、排程、執行紀錄 | automation, schedule, run history | The page is “Automation” |
| 密碼管理器 | password manager | |
| 帳號密碼 | login | A saved username and password. The verb is still “sign in” |
| 身分資料 | identity | A type of item in the password manager |
| 項目（密碼管理器的） | item | |
| 欄位（密碼管理器的） | field | A “column” is only in a table |
| 文字（欄位）、隱藏（欄位） | text, hidden | The two kinds of field |
| 只在這些網站、不限網站 | only these sites, any site | |
| 金鑰、主金鑰 | key, master key | “secret” only for what Chinese still calls 密鑰, such as a webhook URL or a client secret. `list_secrets` and `secretId` keep their names |
| 簽章 | signature, signing key | |
| 允許、同意、開放 / 收回、作廢 | allow / revoke | |
| 核准 / 拒絕 | approve / decline | “Approve once” for buttons on web pages |
| 接手 / 交還 | take over / hand back | |
| 暫停 / 繼續 | pause / resume | |
| 內網、內網位址 | internal network, internal address | |
| 平台代發 | Requests by Aina | |
| 允許的網站、外部網站 | allowed sites, external site | |
| 檢視連結 | view link | “Close link” ends it |
| 訪客、有連結的人 | visitor, anyone with the link | |
| APP、後端 | app, backend | Not “APP” |
| APP 的開放、連到哪裡 | Access, Where it connects | A “connection” is one entry of `connect` in aina.json |
| 打開 / 關掉（位址、設定） | turn on / turn off | Settings, and the addresses an app connects to |
| 檢視、使用、開發、擁有者 | Viewer, User, Developer, Owner | “the Developer role” |
| 成員與分享 | Sharing | |
| 可以寫入、只讀、私人 | Can edit, Read-only, Private | What agents may do |
| 管理員、邀請、重設連結 | admin, invite, reset link | |
| 一次性登入連結 | one-time sign-in link | |
| 登入 / 登出、登入方式 | sign in / sign out, sign-in method | Never “log in” |
| 帳號名稱、顯示名稱、頭貼 | username, display name, avatar | |
| 身分服務 | identity provider | |
| 修改紀錄、動作紀錄、安全紀錄 | history, activity, account security log | |
| 推送、宣告、退回 | push, declare, refuse | For agents: a write is “refused” |
| 詳細資訊、使用說明 | Details, the guide | |

Settings: Profile, Sign-in methods, Devices, Agents, Password manager, Accounts and invites, Sign-in and SSO, Address and proxy, Files, Browser, Terminal, Internal network and DNS, Logs and other. A path is “Settings → Sign-in and SSO”.

Sections of the guide: “Browser”, “Terminal”, “All settings”, “Isolation of child processes”, “The kernel app backends need”, “Updating compose.yaml”, “Graphics acceleration”.

## Writing

- American spelling. Sentence case everywhere, buttons and titles too.
- Buttons are verbs, one or two words. No “please” or exclamation marks, and no “successfully” in notices.
- Say “you”. Use contractions. An error says what happened, then what to do: “Can’t reach the server. Try again”.
- No period after buttons, labels, short notices and single-sentence errors. Periods in descriptions and between sentences.
- Curly quotes “ ”, inside them ‘ ’, and ’. Straight quotes only in code. Names people chose go in quotes: Deleted “Trip”.
- `…`, three periods. `: ` and ` (…)` with a space. Examples start with “such as”, placeholders with “Such as:”.
- Lists are “A, B and C”, without a comma before “and”.
- Always handle one: `count(n, 'file')` gives “1 file”, “1,200 files”. Numbers use `toLocaleString('en')`.
- Units: 5 min ago, 3.2 sec, 2 hr, 512 MB, 1 GB, 50%.
- The history is in the past tense: “Added 3 rows”.
- For agents: “has to”, “can’t”, “at most”. Keep every limit, and keep tool and field names as they are.
