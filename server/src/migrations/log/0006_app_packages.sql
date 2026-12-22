-- 每一版用到的 npm 套件，上線時給人看這一版多了和少了什麼。以前的版本只有平台自己的套件，所以是空的。
ALTER TABLE app_builds ADD COLUMN packages TEXT NOT NULL DEFAULT '[]';  -- JSON：名稱、版本和在 APP 裡佔的大小
