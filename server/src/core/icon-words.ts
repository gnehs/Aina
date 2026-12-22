/**
 * Chinese words for finding an icon, since the set is named and tagged in English only. Each line is the
 * words people type, then the English words that find the icons they mean.
 */
const lines = `
家 房子 房屋 首頁 住家 : home house
建築 大樓 公司 辦公室 : buildings building garage bank
城市 : city buildings
醫院 : hospital
學校 上課 課程 教育 : school course diploma academic book
學習 讀書 閱讀 : book notebook read academic
書 書本 圖書 : book
畢業 學位 : diploma academic
筆記 記事 備忘 : notes notebook note
文件 文章 檔案 : document file notes
資料夾 : folder folders
剪貼簿 : clipboard
表格 試算表 : table sheet spreadsheet
資料庫 : database server
圖表 統計 報表 數據 分析 : chart graph diagram course-up presentation
簡報 : presentation
看板 專案 : kanban widget folder
清單 列表 待辦 任務 : list checklist check
完成 打勾 勾選 : check verified
日曆 行事曆 日期 行程 : calendar
時間 時鐘 : clock time hourglass
鬧鐘 提醒 : alarm bell notification
計時 倒數 : stopwatch hourglass timer
歷史 : history
通知 鈴鐺 : bell notification
旅行 旅遊 出國 度假 : suitcase plane map passport globe compass
飛機 航班 機票 : plane ticket
車 汽車 開車 : car bus wheel
公車 巴士 : bus
火車 電車 捷運 : tram
機車 : scooter
腳踏車 單車 : bicycling scooter
地圖 : map
地點 位置 地址 : map-point location
路線 路 導航 : route routing streets compass signpost
行李 皮箱 : suitcase
背包 : backpack
護照 : passport
飯店 住宿 床 睡覺 : bed sleep moon
地球 世界 國家 國際 : globe planet earth global
山 登山 健行 : hiking walking backpack
露營 營火 : bonfire fire
食物 餐廳 吃 美食 料理 : chef-hat hamburger ladle oven plate food
煮菜 廚房 食譜 : chef-hat ladle oven whisk rolling
咖啡 茶 飲料 : cup tea bottle
酒 : wineglass bottle corkscrew
甜點 甜甜圈 餅乾 : donut cookie
錢 金錢 財務 : money dollar wallet cash banknote
預算 帳 記帳 : wallet calculator bill money
錢包 : wallet
信用卡 卡片 : card
銀行 : bank
發票 收據 帳單 : bill
美金 : dollar
歐元 : euro
存錢 儲蓄 : safe money
計算 計算機 : calculator
購物 買 商店 : shop cart bag
購物車 : cart
袋子 : bag
禮物 生日 : gift balloon confetti
折扣 特價 : sale tag
標籤 : tag hashtag
包裹 箱子 搬家 : box delivery
貨運 配送 寄送 : delivery box
家具 沙發 椅子 : sofa armchair chair closet
燈 : lamp lightbulb chandelier
冰箱 : fridge
洗衣 洗衣機 : washing
打掃 清潔 : broom cleaner cleaning
門 : exit login door
鑰匙 : key
鎖 密碼 安全 : lock password shield safe
保險 保護 : shield umbrella
人 使用者 帳號 : user
團隊 成員 群組 朋友 : users people
家人 : users people home
嬰兒 小孩 : balloon school
寵物 : cat paw
貓 : cat
狗 : paw
動物 : cat paw
愛心 喜歡 最愛 : heart like
星星 收藏 : star
書籤 : bookmark
旗子 里程碑 目標 : flag target
獎盃 獎牌 冠軍 比賽 : cup medal ranking crown
皇冠 : crown
笑臉 表情 開心 : smile happy emoji
難過 : sad
派對 慶祝 : confetti balloon mask
音樂 歌 : music note vinyl playlist
耳機 : headphones airbuds
麥克風 錄音 : microphone
收音機 廣播 : radio podcast
吉他 : music
電影 影片 : clapperboard video play film
電視 : tv
相機 照片 攝影 拍照 : camera gallery
圖片 圖庫 : gallery image
畫 美術 顏色 : palette brush paint pallete
設計 : palette ruler pen figma
筆 寫 編輯 : pen edit
尺 : ruler
剪刀 : scissors
迴紋針 附件 : paperclip
運動 健身 : dumbbell running basketball
跑步 : running
游泳 : swimming
瑜伽 冥想 : meditation stretching
足球 : football
籃球 : basketball
網球 : tennis
高爾夫 : golf
遊戲 電玩 : gamepad gameboy
健康 醫療 : health heart-pulse stethoscope medical medicine
藥 : pill medicine pills
醫生 : stethoscope hospital
身體 : body
牙齒 骨頭 : bone
電話 : phone call
手機 : smartphone phone
電腦 : monitor laptop
筆電 : laptop
鍵盤 : keyboard
滑鼠 : mouse
印表機 列印 : printer
伺服器 : server
網路 : wi-fi network global
雲 雲端 : cloud
程式 程式碼 開發 : code programming terminal command
錯誤 臭蟲 : bug danger
機器人 : bot
科學 實驗 : atom test-tube benzene
魔法 : magic wand
想法 點子 靈感 : lightbulb
火箭 啟動 : rocket
太空 宇宙 : planet satellite ufo rocket
工具 修理 維修 : wrench sledgehammer settings toolbox
設定 : settings tuning cog
電池 : battery
電 閃電 : bolt lightning electric
充電 : charge plug
水 : waterdrop
火 : fire flame
天氣 : sun cloud rain temperature
太陽 晴天 : sun
月亮 晚上 : moon
雨 下雨 : rain umbrella
雨傘 : umbrella
雪 冬天 : snowflake snowfall
風 : wind
彩虹 : rainbow
植物 花園 自然 : leaf tree
葉子 : leaf
樹 : tree
花 : leaf waterdrop
訊息 聊天 對話 : chat dialog
信 信件 郵件 電子郵件 : letter mailbox inbox
收件匣 : inbox
公告 廣告 行銷 : megaphone
社群 分享 : share users
搜尋 尋找 : magnifier
眼睛 看 : eye glasses
問題 問號 說明 : question help info
警告 注意 危險 : warning danger
法律 合約 : document diploma scale
投票 : revote like
工作 上班 : case suitcase monitor
會議 : users presentation calendar
面試 履歷 : user file-user cardholder
客戶 : user hand
衣服 : hanger t-shirt skirt
化妝 美容 : cosmetic perfume mirror
口罩 面具 : mask facemask
眼鏡 : glasses
手 : hand
箭頭 : arrow
加 新增 : add plus
圓形 : circle record
方形 : square
三角形 : triangle
立方體 模型 : box 3d object
層 圖層 : layers
拼圖 外掛 : widget
垃圾桶 刪除 : trash bin
下載 : download
上傳 : upload
連結 網址 : link
釘選 圖釘 : pin
無限 : infinity infinite
鬼 : ghost
炸彈 : bomb
`

export const iconWords: readonly { readonly said: readonly string[]; readonly means: readonly string[] }[] = lines
  .trim()
  .split('\n')
  .map((line) => {
    const [said = '', means = ''] = line.split(' : ')
    return { said: said.split(' '), means: means.split(' ') }
  })
