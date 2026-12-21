-- 試算表（決定 15-9）：格子綁穩定的列欄編號，位置由每個分頁的列、欄配置算出。
-- 每張表除了 _aina_sheet_calc 和 _aina_sheet_calc_state，都是受追蹤的表：每一列是一個版本單位。

CREATE TABLE _aina_sheet_tabs (                  -- 工作表
  node_id  TEXT NOT NULL,
  tab_id   TEXT NOT NULL,                        -- Univer 的 sheet id
  name     TEXT NOT NULL,
  pos      TEXT NOT NULL,                        -- 分數索引，工作表的順序
  settings TEXT NOT NULL,                        -- JSON：凍結、分頁顏色、格線、預設欄寬列高等
  _rev     INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id)
);

CREATE TABLE _aina_sheet_layout (                -- 一個軸一列：編號由上到下（由左到右）的順序
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  axis    TEXT NOT NULL CHECK (axis IN ('row', 'col')),
  ids     TEXT NOT NULL,                         -- JSON：[[起始編號, 連續幾個], …]
  next    INTEGER NOT NULL,                      -- 下一個可用的編號
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, axis)
);

CREATE TABLE _aina_sheet_cells (
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  row_id  INTEGER NOT NULL,
  col_id  INTEGER NOT NULL,
  cell    TEXT NOT NULL,                         -- JSON：Univer 的 ICellData，樣式展開成物件；公式格不含算出的值
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, row_id, col_id)
);
CREATE INDEX _aina_sheet_cells_col ON _aina_sheet_cells (node_id, tab_id, col_id);

CREATE TABLE _aina_sheet_merges (                -- 以左上角的編號為主鍵
  node_id    TEXT NOT NULL,
  tab_id     TEXT NOT NULL,
  row_id     INTEGER NOT NULL,
  col_id     INTEGER NOT NULL,
  end_row_id INTEGER NOT NULL,
  end_col_id INTEGER NOT NULL,
  _rev       INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, row_id, col_id)
);

CREATE TABLE _aina_sheet_dims (                  -- 列高、欄寬、隱藏
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  axis    TEXT NOT NULL CHECK (axis IN ('row', 'col')),
  id      INTEGER NOT NULL,
  data    TEXT NOT NULL,                         -- JSON：Univer 的 IRowData 或 IColumnData
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, axis, id)
);

CREATE TABLE _aina_sheet_notes (
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  row_id  INTEGER NOT NULL,
  col_id  INTEGER NOT NULL,
  note    TEXT NOT NULL,                         -- JSON：備註文字、框的大小、Univer 的備註 id
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, row_id, col_id)
);

CREATE TABLE _aina_sheet_validations (           -- 資料驗證：下拉選單、核取方塊
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule    TEXT NOT NULL,                         -- JSON：規則內容，範圍存成列欄編號的起訖
  _rev    INTEGER NOT NULL,
  PRIMARY KEY (node_id, tab_id, rule_id)
);

-- 衍生的表：公式算出的值。不蓋版本、不進修改紀錄、不能撤銷，跟著 data.db 倒回。
CREATE TABLE _aina_sheet_calc (
  node_id TEXT NOT NULL,
  tab_id  TEXT NOT NULL,
  row_id  INTEGER NOT NULL,
  col_id  INTEGER NOT NULL,
  value   TEXT NOT NULL,                         -- JSON：{ v, t }
  PRIMARY KEY (node_id, tab_id, row_id, col_id)
);

-- 衍生的表：上面的值對應到這個節點的哪個版本（_aina_node_revs 的 rev）。比節點目前的版本舊就要重算。
CREATE TABLE _aina_sheet_calc_state (
  node_id TEXT PRIMARY KEY,
  rev     INTEGER NOT NULL
);
