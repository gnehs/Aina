/**
 * What the model is asked, in a person's words, and what makes an answer good. Fixed on 2026-12-24, each
 * before the first run that counts: when a trial fails, the components, their comments or the skill change,
 * never this file or the data in `seeds.ts`.
 *
 * `ask` is all the model hears. It names no component and does not say how. `needs` and `works` are for the judge.
 */
import { type Seed, seeds } from './seeds'

export type Need = {
  /** The place in the app, as a person would say it. */
  readonly what: string
  /** Any one of these is right. */
  readonly parts: readonly string[]
}
export type Task = {
  readonly project: string
  readonly ask: string
  readonly seed: Seed
  readonly needs: readonly Need[]
  /** Each has to be done from start to end, on a phone and on a desktop. */
  readonly works: readonly string[]
}

const loading: Need = { what: '第一次載入時的灰塊', parts: ['Loading'] }

export const tasks = {
  trip: {
    project: '京都旅行',
    ask: '我們正在京都玩，十天的行程都記在「京都行程」裡。幫我做一個 APP，在路上拿手機就能看當天要去哪裡，有時候只想看吃的或只看景點。',
    seed: seeds.trip,
    needs: [
      { what: '選哪一天', parts: ['DateBar'] },
      { what: '只看吃的或景點', parts: ['FilterBar'] },
      { what: '一天的行程照時間排', parts: ['Timeline'] },
      loading,
    ],
    works: [
      '打開就是今天的行程，照時間排，看得到時間、名稱和地點',
      '換到第 8 天，看到的是那天的行程',
      '只看「餐廳」，再換回全部',
    ],
  },
  album: {
    project: '京都照片',
    ask: '去京都拍的照片都在檔案庫的「京都照片」，每張在哪裡拍的記在「照片清單」裡。幫我做一個相簿給家人看，一打開先看到我最喜歡的那幾張，也可以只看某個地方的，照片要能放大看。',
    seed: seeds.album,
    needs: [
      { what: '最喜歡的幾張', parts: ['Carousel', 'Gallery'] },
      { what: '全部的照片，點了放大', parts: ['Gallery'] },
      { what: '只看某個地方', parts: ['FilterBar'] },
      loading,
    ],
    works: [
      '打開先看到最喜歡的 5 張，再看到其他的，手機上一排至少兩張',
      '只看「嵐山」，剩下的都是嵐山的',
      '點一張放大，換到下一張，再關掉回到原本的位置',
    ],
  },
  split: {
    project: '沖繩四人行',
    ask: '我們四個人出去玩，花的錢都記在「旅行開銷」裡。幫我做一個分帳的 APP，要看得出每個人付了多少、最後誰要給誰多少錢，也要能再記一筆。',
    seed: seeds.split,
    needs: [
      { what: '每個人是誰', parts: ['Avatar'] },
      { what: '每個人付的、該付的和差額', parts: ['DetailList', 'Table', 'List'] },
      { what: '手機上並排的數字卡', parts: ['Grid'] },
      loading,
    ],
    works: [
      '看得到每個人付了多少，以及誰要給誰多少。答案是小安付 21,300、阿明 9,600、小美 5,900、大華 3,200，每人平均 10,000，結清的金額加起來是 11,300',
      '記一筆：阿明付的晚餐 1,200，四個人平分。存好後數字跟著變',
    ],
  },
  timetable: {
    project: '家裡',
    ask: '我女兒這學期的課都打在「課表」裡了。幫我做一個 APP，每天早上看她今天有哪些課、要帶什麼，有時候也想看整個禮拜的。',
    seed: seeds.timetable,
    needs: [
      { what: '今天或整個禮拜', parts: ['SegmentedControl', 'Tabs'] },
      { what: '一天的課照時間排', parts: ['Timeline', 'List'] },
      loading,
    ],
    works: [
      '看得到今天的課：時間、科目、教室和要帶的東西。今天沒有課就說沒有',
      '換成整個禮拜，星期一到星期五都看得到，手機上不用放大就讀得到字',
    ],
  },
  booking: {
    project: '山邊民宿',
    ask: '我家民宿的訂房都記在「訂房」裡。幫我做一個 APP，爸媽接到電話就能幫客人訂：要住哪幾天、幾個大人幾個小孩、怎麼聯絡客人，送出前再看一次對不對。他們不太會用手機，不要一次要他們填一大堆。',
    seed: seeds.booking,
    needs: [
      { what: '住哪幾天', parts: ['DateRangeInput'] },
      { what: '幾個大人、幾個小孩', parts: ['NumberStepper'] },
      { what: '填到哪裡了', parts: ['Steps'] },
      { what: '送出前再看一次', parts: ['DetailList'] },
    ],
    works: [
      '訂一筆：下個月 10 日到 12 日、2 個大人 1 個小孩、王小明、0912345678。中間退回去改成 3 個大人，前面填的都還在',
      '送出前看得到剛填的全部內容，送出後說得出訂好了，「訂房」也多了那一筆',
    ],
  },
  inventory: {
    project: '小店倉庫',
    ask: '倉庫的東西有三百多樣，都在「庫存」裡。幫我做一個 APP，拿走或補貨的時候在手機上直接改數量，也要能只看某一類，或只看快用完的。',
    seed: seeds.inventory,
    needs: [
      { what: '改數量', parts: ['NumberStepper'] },
      { what: '只看某一類', parts: ['FilterBar'] },
      { what: '三百多樣分批列出來', parts: ['LoadMore'] },
      loading,
    ],
    works: [
      '把「A4 影印紙」拿走 2 包，數量從 12 變成 10，重新整理後還是 10',
      '只看「清潔」，再只看快用完的（數量不超過最低數量）',
      '看得到第 301 樣以後的東西，不是只列前一百樣就停了',
    ],
  },
  recipes: {
    project: '家裡的廚房',
    ask: '我的食譜都在「食譜」裡，用到的食材有一百多種。幫我做一個 APP，選冰箱裡有的幾樣東西，就知道可以煮什麼，有照片比較好挑，煮過的想打個分數。',
    seed: seeds.recipes,
    needs: [
      { what: '從一百多種食材選幾樣', parts: ['SearchSelect'] },
      { what: '每道菜的照片，沒有照片的不會破圖', parts: ['Image'] },
      { what: '打分數', parts: ['Rating'] },
      loading,
    ],
    works: ['選「雞蛋」和「番茄」，看得到番茄炒蛋，而且看得出還缺什麼或不缺', '給番茄炒蛋 4 分，重新整理後還是 4 分'],
  },
  groupbuy: {
    project: '辦公室團購',
    ask: '這次團購的單都在「團購」裡。幫我做一個 APP 給大家看：每個人買了什麼、總共多少錢、付了沒，還有整批貨現在到哪一步了。取貨的規則有點長，有需要的人再看就好。',
    seed: seeds.groupbuy,
    needs: [
      { what: '整批貨到哪一步', parts: ['Steps'] },
      { what: '取貨的規則，要看才打開', parts: ['Collapsible', 'Dialog'] },
      { what: '一個人買的東西和合計', parts: ['DetailList', 'Table'] },
      { what: '每張單是誰的', parts: ['Avatar'] },
      loading,
    ],
    works: [
      '看得到現在在「運送中」，前面兩步做完了',
      '找到阿明的單：3 樣東西、合計 1,040 元、還沒付',
      '打開取貨規則，讀得到全部 6 條，再收起來',
    ],
  },
} as const satisfies Record<string, Task>

export type TaskName = keyof typeof tasks
export const isTask = (name: string): name is TaskName => Object.hasOwn(tasks, name)
export const taskNamed = (name: TaskName): Task => tasks[name]
