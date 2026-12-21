-- 登入狀態是用什麼開啟的。移除一種登入方式時，用它開啟的登入狀態跟著結束。
-- method：'password'、'passkey'（passkey_id 是那一把）、'link'（一次性連結、建立第一個管理員）。
-- 這次之前建立的列是 NULL：不知道用什麼開啟，移除任何一種方式時都結束。
ALTER TABLE logins ADD COLUMN method TEXT CHECK (method IN ('password', 'passkey', 'link'));
ALTER TABLE logins ADD COLUMN passkey_id TEXT;
