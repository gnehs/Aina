-- Agent 自己回報的系統，也就是它在哪個工具或平台上執行（「絲揪 on Rakazo」的 Rakazo）。
-- 手動建立的 Agent 沒有回報過，是 NULL。只給人看，不參與任何權限判斷。
ALTER TABLE agents ADD COLUMN system TEXT;
