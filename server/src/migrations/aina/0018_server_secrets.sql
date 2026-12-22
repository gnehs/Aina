-- 屬於這台伺服器、要保密的設定，例如 SSO 的 client secret。sealed 是用主金鑰加密的內容（store/vault.ts）。
CREATE TABLE server_secrets (
  name       TEXT PRIMARY KEY,                   -- 用途，例如 sso.client_secret
  sealed     TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
