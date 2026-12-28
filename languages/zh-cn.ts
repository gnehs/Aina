/**
 * Traditional Chinese as written in Taiwan → Simplified Chinese as written in China. Every zh-CN file is made
 * with this and none is edited by hand: a word that reads wrong is put right here, for all of them.
 *
 * OpenCC (opencc-js, MIT and Apache-2.0) knows the characters and many words. The rules here go first, for
 * what Aina calls things, for words that mean something else on the other side (文件 is a document in Taiwan
 * and a file in China), and for what OpenCC gets wrong. What it gets right is not repeated.
 */
import { Converter } from 'opencc-js/t2cn'

type Rule = readonly [from: string | RegExp, to: string]

/**
 * Words that are also part of others, or mean two things: where they stand tells. They go before `words`, and
 * have no capture group of their own.
 */
const placed: readonly Rule[] = [
  // A row is 列 in Taiwan and 行 in China, a column is 欄 there and 列 here. Counted, 列 is always a row;
  // otherwise not in 陣列, 排列 or 列出.
  [/(?<=[一幾每整])列|(?<![陣排序系並都只先就]|最多|都要)列(?![出表印入為舉進在給到得])/, '行'],
  // A box to fill in, named by what it says or stands next to, is 栏.
  [/(?<=只貼在這一|」那一)欄/, '栏'],
  [/(?<!側邊?|工具)欄(?!位)/, '列'],

  [/(?<!暫)存檔(?!案)/, '保存'],
  [/附檔(?!案)/, '附件'],
  [/文字檔(?!案)/, '文本文件'],
  [/筆(?![記電跡]| 寫)/, '条'],
  [/(?<=[這那一幾]|\} )則/, '条'],
  [/(?<!相)依(?![賴照據然靠附舊])/, '按'],
  [/(?<!檢查|待辦|行李)清單(?!項目)/, '列表'],
  [/(?<=<|改過的)項目|項目(?=(?:', '| \| )預設)/, '设置项'],
  [/(?<=在)背景|背景(?=執行)/, '后台'],
  [/一般(?=使用者|連結|文字|網站|網頁|分頁|的檔案)/, '普通'],

  // A saved way to look at a table. How a page is laid out stays 版面.
  [/(?<!排|排好|## |寫的|就改|超過|只在|加上去)版面(?!要自己排|怎麼排|才用|是人)/, '视图'],

  // An account and who someone is at the SSO are tied together, anything else has a link.
  [
    /(?<=已經?|再|解除|自己|以前|重新|方式」|SSO |SSO 的|還沒有?|和 \$\{name\} 的|身分「\$\{label\}」的|身分的)連結|(?<!條)連結(?=了|新的|後可以|或解除|到另一個| \$\{name\}| Pocket| SSO|的就是你|的是別人)/,
    '绑定',
  ],

  // Undo, as with Ctrl+Z. What was deleted is 恢复.
  [
    /(?<=undo\w*: '|button: '|排序不能|現在不能|在這裡|做「|deed: string\) => `已)復原|復原(?=刪除|（Ctrl|的修改|一筆|會讓)/,
    '撤销',
  ],
]

/** The longest wins, whatever the order here. */
const words: readonly Rule[] = [
  // A message a server sends to a device by itself.
  ['推播', '推送'],
  // As they are: what languages call themselves
  ['繁體中文', '繁體中文'],
  ['日本語', '日本語'],

  // What is about the language itself cannot be the same sentence in another one.
  [
    '台灣用語：儲存、設定、螢幕、資訊、影片、預設。不寫保存、設置、屏幕、信息、視頻、默認。',
    '大陆用语：保存、设置、屏幕、信息、视频、默认。不写储存、设定、萤幕、资讯、影片、预设。',
  ],
  [
    "`@aina/ui` 自己的字、日期和數字是台灣繁體中文。APP 用別的語言寫時，在 `src/main.tsx` 第一行寫 `document.documentElement.lang = 'en'`（或 `'ja'`、`'zh-CN'`），範本裡的中文也要全部換掉。",
    "`@aina/ui` 自己的字、日期和数字默认是台湾的繁体中文。APP 用简体中文写时，在 `src/main.tsx` 第一行写 `document.documentElement.lang = 'zh-CN'`（英文是 `'en'`，日文是 `'ja'`），模板里的繁体中文也要全部换掉。",
  ],
  [
    '`src/main.tsx` 只負責把 `App` 放上畫面，不用改。',
    "`src/main.tsx` 只负责把 `App` 放上画面。在第一行加上 `document.documentElement.lang = 'zh-CN'`，`@aina/ui` 自己的字、日期和数字才会是简体中文。其他不用改。",
  ],
  [
    '進入點，把 `App` 放進 `<div id="root">`。不用改',
    '入口，把 `App` 放进 `<div id="root">`。第一行要有 `document.documentElement.lang = \'zh-CN\'`，没有就加上，其他不用改',
  ],
  [
    "元件自己的字、日期和數字是台灣繁體中文。APP 是別的語言時，程式第一行寫 document.documentElement.lang = 'en'（或 'ja'、'zh-CN'）。",
    "组件自己的字、日期和数字默认是台湾的繁体中文。APP 用简体中文写时，程序第一行写 document.documentElement.lang = 'zh-CN'（英文 'en'，日文 'ja'）。",
  ],
  ["toLocaleString('zh-TW')", "toLocaleString('zh-CN')"],
  ["lang: 'zh-Hant'", "lang: 'zh-Hans'"],

  // As the components say it, and as cron has it
  ['篩選列', '筛选栏'],
  ['日期列', '日期栏'],
  ['五欄的 cron', '五个字段的 cron'],
  // How a browser writes it for a page in zh-CN
  ['money 是 $12,345', 'money 是 NT$12,345'],

  // Files, documents and data
  ['檔案', '文件'],
  ['空檔', '空档'],
  ['副檔名', '扩展名'],
  ['檔', '文件'],
  ['純文字', '纯文本'],
  ['單一檔案', '单个文件'],
  ['暫存檔', '临时文件'],
  ['清掉暫存', '清掉临时文件'],
  ['刪掉暫存', '删掉临时文件'],
  ['複本', '副本'],
  ['資料夾', '文件夹'],
  ['個人資料', '个人资料'],
  ['試算表', '电子表格'],
  ['活頁簿', '工作簿'],
  ['儲存格', '单元格'],
  ['儲存空間', '存储空间'],
  ['五欄：', '五个字段：'],
  ['參照', '引用'],
  ['加總', '合计'],
  ['由小到大', '从小到大'],
  ['由大到小', '从大到小'],
  ['樞紐分析表', '数据透视表'],
  ['條件式格式', '条件格式'],
  ['數學式', '数学公式'],
  ['引言', '引用'],
  ['清單項目', '列表项'],
  ['項目清單', '项目列表'],
  ['內文', '正文'],
  ['漸層', '渐变'],
  ['底線', '下划线'],
  ['斜線', '斜杠'],
  ['連字號', '连字符'],
  ['英數字', '字母和数字'],
  ['二進位', '二进制'],
  ['十六進位', '十六进制'],

  // What Aina has
  // 項目 is any item in Taiwan, and 项目 is taken.
  ['項目', '条目'],
  [' 個項目', ' 项'],
  ['新增專案', '新建项目'],
  ['終端機', '终端'],
  ['擁有者', '所有者'],
  ['擁有權', '所有权'],
  ['檢視連結', '只读链接'],
  ['與我共用', '与我共享'],
  ['上線中', '已上线'],
  ['在線上', '在线上'],
  ['排程', '定时任务'],
  ['重播', '重放'],
  ['月曆', '日历'],
  ['行事曆', '日历'],
  ['儀表板', '仪表盘'],
  ['頭貼', '头像'],
  ['帳', '账'],
  ['身分', '身份'],
  ['代碼', '配对码'],
  ['結束代碼', '退出码'],
  ['失敗，代碼', '失败，退出码'],
  ['登出', '退出登录'],
  ['重設', '重置'],
  ['紀錄', '记录'],

  // Around the screen
  ['主畫面', '主屏幕'],
  ['「加入主畫面」', '“添加到主屏幕”'],
  ['「加到主畫面」', '“添加到主屏幕”'],
  ['按「加入」。', '按“添加”。'],
  ['「加入 Dock」', '“添加到程序坞”'],
  ['「檢視較多」', '“查看更多”'],
  ['選單列', '菜单栏'],
  ['網址列', '地址栏'],
  ['工具列', '工具栏'],
  ['分頁', '标签页'],
  ['電腦版面', '电脑版网页'],
  ['空白鍵', '空格键'],
  ['滑桿', '滑块'],
  ['捲到', '滚动到'],
  ['捲動', '滚动'],
  ['拖曳', '拖动'],
  ['搬移', '移动'],
  ['收合', '收起'],
  ['捨棄', '放弃'],
  ['取代', '替换'],
  ['取代 url', '代替 url'],
  ['尋找', '查找'],
  ['跳出訊息', '弹出消息'],
  ['報讀器', '阅读器'],
  ['臉部辨識', '人脸识别'],
  ['解析度和張數', '分辨率和帧数'],
  ['高解析螢幕', '高分辨率屏幕'],
  ['座標', '坐标'],
  ['橘', '橙'],
  ['平日', '工作日'],
  ['世界協調時間', '协调世界时'],

  // Everyday words
  ['預設', '默认'],
  ['自訂', '自定义'],
  ['透過', '通过'],
  ['啟用', '启用'],
  ['停用', '停用'],
  ['核准', '批准'],
  ['複製', '复制'],
  ['復原', '恢复'],
  ['套用', '应用'],
  ['查詢', '查询'],
  ['取得', '获取'],
  ['產生', '生成'],
  ['唯讀', '只读'],
  ['底下', '下面'],
  ['行程', '行程'],
  ['訂位', '预订'],
  ['訂房信', '订房邮件'],
  ['班機', '航班'],
  ['搭車', '乘车'],
  ['日圓', '日元'],
  ['美金', '美元'],
  ['公車', '公交车'],
  ['捷運', '地铁'],
  ['機車', '摩托车'],
  ['飯店', '酒店'],
  ['健行', '徒步'],
  ['煮菜', '做饭'],
  ['計算機', '计算器'],
  ['迴紋針', '回形针'],
  ['電玩', '电子游戏'],
  ['收件匣', '收件箱'],
  ['釘選', '置顶'],
  ['行銷', '营销'],
  ['履歷', '简历'],
  ['合約', '合同'],
  ['儲值', '充值'],
  ['損毀', '损坏'],
  ['當掉', '崩溃'],
  ['當機', '死机'],
  ['捷徑', '快捷方式'],
  ['顆硬碟', '块硬盘'],
  ['回報', '反馈'],
  ['自己回報', '自己报告'],
  ['印出', '打印出'],
  ['筆電', '笔记本电脑'],
  ['起訖', '起止'],
  ['幣別', '币种'],
  ['圖磚', '瓦片'],
  ['鑰匙圈', '钥匙串'],

  // Servers and programs
  ['指令', '命令'],
  ['回傳', '返回'],
  ['回應', '响应'],
  ['套件', '软件包'],
  ['映像', '镜像'],
  ['映像檔', '镜像'],
  ['範本', '模板'],
  ['進入點', '入口'],
  ['建置', '构建'],
  // Or OpenCC finds 進程, a process, in 寫進程式.
  ['進程式', '进程序'],
  ['載入', '加载'],
  ['載不進來', '加载不了'],
  ['主控台', '控制台'],
  ['自架', '自托管'],
  ['協定', '协议'],
  ['簽章', '签名'],
  ['憑證', '证书'],
  ['瀏覽器建立的憑證', '浏览器创建的凭证'],
  ['雲端主機放憑證', '云主机放凭证'],
  ['網域', '域名'],
  ['網域名稱', '域名'],
  ['區網', '局域网'],
  ['轉址', '重定向'],
  ['導回', '回调'],
  ['連接埠', '端口'],
  ['核心', '内核'],
  ['試打', '试调用'],
  ['全域', '全局'],
  ['打 APP 的後端', '调用 APP 的后端'],
  ['連結本機', '链路本地'],

  ['「', '“'],
  ['」', '”'],
  ['『', '‘'],
  ['』', '’'],
]

const openCC = Converter({ from: 'twp', to: 'cn' })
const rules: readonly Rule[] = [...placed, ...words.toSorted(([a], [b]) => String(b).length - String(a).length)]
const pattern = (from: string | RegExp) =>
  from instanceof RegExp ? from.source : from.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
const known = new RegExp(rules.map(([from]) => `(${pattern(from)})`).join('|'), 'g')

/** What a rule puts in is not converted again: 檔案 becomes 文件 and stays that. */
export function toSimplified(text: string): string {
  let made = ''
  let at = 0
  for (const found of text.matchAll(known)) {
    const rule = rules[found.slice(1).findIndex((group) => group !== undefined)]
    if (!rule) throw new Error(`no rule for ${found[0]}`)
    made += openCC(text.slice(at, found.index)) + rule[1]
    at = found.index + found[0].length
  }
  return made + openCC(text.slice(at))
}
