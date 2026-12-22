-- 建好的檔案要怎麼提供。1 是每個 APP 一個網址的時候，2 起在 /app/<名稱>/ 底下（docs/decisions/26-app-path.md）。
ALTER TABLE app_builds ADD COLUMN format INTEGER NOT NULL DEFAULT 1;
