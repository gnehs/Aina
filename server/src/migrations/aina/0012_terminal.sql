-- 終端機每個專案的對外清單。指令預設什麼都連不到，只有專案擁有者能改。
CREATE TABLE terminal_sites (
  project_id TEXT NOT NULL REFERENCES projects(id),
  site       TEXT NOT NULL,                      -- github.com、*.pypi.org 或 example.com:8443
  added_by   TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (project_id, site)
) WITHOUT ROWID;

-- 管理員開放給終端機的內網位址之中，這個專案要用的。管理員收回時這裡跟著消失。
CREATE TABLE terminal_addresses (
  project_id TEXT NOT NULL REFERENCES projects(id),
  address_id TEXT NOT NULL REFERENCES open_addresses(id) ON DELETE CASCADE,
  added_by   TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (project_id, address_id)
) WITHOUT ROWID;

-- 暫停一個 Agent 用終端機。寫在授權列上：伺服器重開後還是暫停，Agent 離開專案就跟著消失。
ALTER TABLE grants ADD COLUMN terminal_paused INTEGER NOT NULL DEFAULT 0 CHECK (terminal_paused IN (0, 1));
