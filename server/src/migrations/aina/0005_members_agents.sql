-- 專案的圖示：emoji 或短文字，NULL 用預設圖示。
ALTER TABLE projects ADD COLUMN icon TEXT;
-- Agent 建立草稿時附的 reason，草稿區顯示「為什麼建」。人建立的專案是 NULL。
ALTER TABLE projects ADD COLUMN created_reason TEXT;

-- token 最後一次被用的時間和來源（「MCP · 203.0.113.5 · node」這樣的一行）。從沒用過是 NULL。
ALTER TABLE tokens ADD COLUMN last_used_at TEXT;
ALTER TABLE tokens ADD COLUMN last_used_from TEXT;

CREATE INDEX agents_owner ON agents(owner_id);
CREATE INDEX tokens_agent ON tokens(agent_id);
CREATE INDEX grants_subject ON grants(subject_kind, subject_id);
