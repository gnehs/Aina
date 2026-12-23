-- 自動化不再叫醒 AI 夥伴（決定 21 的更新）。叫醒用的自動化連同執行紀錄和事件編號一起刪掉。
-- 刪掉的地方要清成零：叫醒的 token 雖然加密過，也不留在資料庫檔裡。
PRAGMA secure_delete = ON;
DELETE FROM triggers WHERE json_extract(action, '$.kind') = 'wake';
DROP TABLE agent_wakes;
DROP INDEX triggers_waking;
ALTER TABLE triggers DROP COLUMN wakes;
ALTER TABLE triggers DROP COLUMN consent;
PRAGMA secure_delete = FAST;
