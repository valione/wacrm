-- ============================================================
-- 051 — Multinúmero: cada linha de whatsapp_config vira um CANAL.
--
-- Plano: docs/superpowers/specs/2026-12-10-multinumero-design.md
--
-- O que muda:
--   1. whatsapp_config ganha name, color, is_default e position, e perde a
--      trava UNIQUE(account_id) (017). Uma conta passa a poder ter vários
--      números. Fica no máximo UM padrão por conta (índice parcial).
--   2. conversations ganha channel_id, e a trava (036) passa de
--      (account_id, contact_id) para (account_id, contact_id, channel_id):
--      a mesma pessoa tem uma conversa por número.
--   3. broadcasts ganha channel_id (número pelo qual o Disparo sai).
--
-- Backfill: hoje cada conta tem no máximo um config, então ele vira o canal
-- padrão "Principal", e todas as conversas da conta apontam para ele. Nada é
-- apagado. Com um canal só, o comportamento do app é idêntico ao anterior.
--
-- Idempotente: pode ser reaplicada. Roda numa transação: se algo falhar,
-- nada fica aplicado pela metade. Exige Postgres 15+ (NULLS NOT DISTINCT).
-- ============================================================

BEGIN;

-- 1) Canais -----------------------------------------------------------------
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS color TEXT;
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;

UPDATE whatsapp_config SET name = 'Principal' WHERE name IS NULL OR btrim(name) = '';

-- Um padrão por conta: o config mais antigo de cada conta sem padrão.
UPDATE whatsapp_config w
SET is_default = TRUE
WHERE w.id IN (
  SELECT DISTINCT ON (account_id) id
  FROM whatsapp_config
  WHERE account_id NOT IN (SELECT account_id FROM whatsapp_config WHERE is_default)
  ORDER BY account_id, created_at ASC, id ASC
);

ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_account_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_config_one_default
  ON whatsapp_config (account_id) WHERE is_default;

-- 2) Conversas por canal ----------------------------------------------------
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES whatsapp_config(id) ON DELETE SET NULL;

UPDATE conversations c
SET channel_id = w.id
FROM whatsapp_config w
WHERE c.channel_id IS NULL
  AND w.account_id = c.account_id
  AND w.is_default;

CREATE INDEX IF NOT EXISTS idx_conversations_channel ON conversations (channel_id);

-- NULLS NOT DISTINCT (Postgres 15+): conversa sem canal continua única por
-- contato, como antes.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact_channel
  ON conversations (account_id, contact_id, channel_id) NULLS NOT DISTINCT;
DROP INDEX IF EXISTS idx_conversations_account_contact;

-- 3) Disparos por canal -----------------------------------------------------
ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES whatsapp_config(id) ON DELETE SET NULL;

COMMIT;
