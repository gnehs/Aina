-- 伺服器設定的修改紀錄。只新增。目前的值在 settings，沒改過的項目在那裡沒有列。
-- 存的值不能用時，退回這裡找到的上一個能用的值。
CREATE TABLE setting_changes (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  key     TEXT NOT NULL,                         -- core/settings.ts 的編號，或 text.settings.others 的
  -- set：改成 after。reset：改回環境變數或預設，after 是空的。
  -- 密鑰兩邊都是空的，只看得出更換（replaced）或清除（cleared）。
  change  TEXT NOT NULL CHECK (change IN ('set', 'reset', 'replaced', 'cleared')),
  before  TEXT,
  after   TEXT,
  by_user TEXT REFERENCES users(id),             -- 空的是伺服器指令
  by_name TEXT,                                  -- 當時的名稱
  at      TEXT NOT NULL,
  CHECK (change IN ('set', 'reset') OR (before IS NULL AND after IS NULL))
);
CREATE INDEX setting_changes_key ON setting_changes (key, id);
