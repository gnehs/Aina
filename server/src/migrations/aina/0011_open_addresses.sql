-- 管理員開放的內網位址，瀏覽器和終端機共用。預設一筆都沒有，所以什麼內網都連不到。
-- 內容建立後不改，只能改給誰用或刪掉：專案擁有者允許的是這一筆，不能在他不知道時換成別的位址。
CREATE TABLE open_addresses (
  id       TEXT PRIMARY KEY,                     -- adr_<ulid>
  host     TEXT NOT NULL,                        -- 主機名稱、IP 或網段（192.168.1.0/24）
  ports    TEXT NOT NULL,                        -- JSON 陣列，由小到大；[] 是全部
  browser  INTEGER NOT NULL CHECK (browser IN (0, 1)),
  terminal INTEGER NOT NULL CHECK (terminal IN (0, 1)),
  added_by TEXT NOT NULL REFERENCES users(id),
  at       TEXT NOT NULL,
  UNIQUE (host, ports)
);
