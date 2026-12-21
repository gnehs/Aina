-- token 的專案限制要和「不限專案」分得開：listed 而且 token_projects 沒有列，就是一個專案都不能用。
-- 0001 只靠「token_projects 沒有列 = 不限」，所以傳入空清單會變成不限專案。
ALTER TABLE tokens ADD COLUMN project_scope TEXT NOT NULL DEFAULT 'all' CHECK (project_scope IN ('all', 'listed'));
UPDATE tokens SET project_scope = 'listed' WHERE id IN (SELECT token_id FROM token_projects);
