-- 每個 APP 給誰看（docs/decisions/26-app-path.md「給誰看」）。沒有列就是只有擁有者和能開發的人。
-- 放在這裡，不放在專案的 data.db：倒回和撤銷都碰不到它，關掉的 APP 不會因此又打開。
CREATE TABLE app_access (
  node_id    TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  level      TEXT NOT NULL CHECK (level IN ('members', 'link')),
  link       TEXT,                               -- 連結裡猜不到的那一段。要再給擁有者看，所以存原文
  agreed     TEXT,                               -- 擁有者在清單上看過、同意給訪客看的東西（JSON，core/apps.ts 的 Agreed）
  closes_to  TEXT CHECK (closes_to IN ('private', 'members')), -- 關閉連結後回到哪一個：開連結之前的那個
  CHECK ((level = 'link') = (link IS NOT NULL)),
  CHECK ((level = 'link') = (agreed IS NOT NULL)),
  CHECK ((level = 'link') = (closes_to IS NOT NULL))
);
CREATE INDEX app_access_project ON app_access(project_id);
