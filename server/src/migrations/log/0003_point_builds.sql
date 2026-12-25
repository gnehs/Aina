-- 這個還原點裡每個 APP 上線的是哪個建置（決定 73），JSON 陣列。只留得到的舊版本由它決定。
-- NULL：還不知道，是有這一欄以前建的。補上之前，這個專案的版本一個都不清。
ALTER TABLE restore_points ADD COLUMN live_builds TEXT;
