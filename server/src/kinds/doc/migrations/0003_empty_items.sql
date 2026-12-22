-- 沒有文字的清單項目和標題，md 原本只有標記本身（「*」、「1.」、「##」），讀回來會變成一段寫著標記的文字。
-- 清單項目在標記後面留一個空白，標題不顯示，和現在的 markdown.ts 一樣。
UPDATE _aina_doc_blocks SET md = md || ' '
WHERE (json_extract(content, '$.type') = 'bulletListItem' AND md = '*')
   OR (json_extract(content, '$.type') = 'numberedListItem' AND md GLOB '[0-9]*.' AND md NOT GLOB '*[^0-9.]*');

UPDATE _aina_doc_blocks SET md = ''
WHERE json_extract(content, '$.type') = 'heading' AND md IN ('#', '##', '###', '####', '#####', '######');
