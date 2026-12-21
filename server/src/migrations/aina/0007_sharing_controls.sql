-- 被加進專案的人第一次看到「誰把你加進哪個專案」並按下知道了的時間。NULL = 還沒看到。
-- 升級前就在的成員不再提醒。
ALTER TABLE grants ADD COLUMN seen_at TEXT;
UPDATE grants SET seen_at = created_at WHERE subject_kind = 'user';
