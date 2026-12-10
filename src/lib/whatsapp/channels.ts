// Canais = linhas de whatsapp_config (migração 051). Uma conta pode ter
// vários números; cada conversa pertence a um canal (conversations.channel_id)
// e a resposta sai sempre por ele. Sem canal definido, vale o PADRÃO da conta
// (is_default, no máximo um por conta).
//
// Toda leitura de "a configuração de WhatsApp da conta" passa por aqui, para
// a regra ficar num lugar só. Ver docs/superpowers/specs/2026-12-10-multinumero-design.md.

// Qualquer cliente supabase-js (do servidor, do navegador ou admin) — e os
// bancos falsos dos testes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any }
// Linha de whatsapp_config como os call sites já usavam (resultado sem tipo
// do supabase-js).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ConfigRow = any

/** Colunas de um canal que podem ir para o navegador (nunca o token). */
export const CHANNEL_PUBLIC_COLUMNS =
  'id, name, color, is_default, position, provider, provider_phone, status, created_at'

/**
 * Carrega o canal `channelId` da conta ou, sem ele, o canal padrão.
 * Devolve o mesmo `{ data, error }` do `.single()` que os call sites já
 * tratavam, para a troca ser direta.
 */
export async function loadChannelConfig<T = ConfigRow>(
  db: Db,
  accountId: string,
  channelId?: string | null,
  columns = '*',
): Promise<{ data: T | null; error: { message: string } | null }> {
  const q = db.from('whatsapp_config').select(columns).eq('account_id', accountId)
  const r = channelId ? await q.eq('id', channelId).single() : await q.eq('is_default', true).single()
  if (r.error && channelId) {
    // Canal removido ou de outra conta: cai no padrão em vez de falhar.
    return loadChannelConfig<T>(db, accountId, null, columns)
  }
  return r as { data: T | null; error: { message: string } | null }
}

/** Canal da conversa (null se a conversa não tem canal ou não existe). */
export async function conversationChannelId(
  db: Db,
  accountId: string,
  conversationId: string,
): Promise<string | null> {
  const { data } = await db
    .from('conversations')
    .select('channel_id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as { channel_id?: string | null } | null)?.channel_id ?? null
}

/** Atalho: canal pelo qual uma conversa responde. */
export async function loadConversationChannel<T = ConfigRow>(
  db: Db,
  accountId: string,
  conversationId: string | null | undefined,
  columns = '*',
) {
  const channelId = conversationId ? await conversationChannelId(db, accountId, conversationId) : null
  return loadChannelConfig<T>(db, accountId, channelId, columns)
}

/**
 * Canal para um contato fora de uma conversa (automação de tag, negócio...):
 * o da conversa mais recente do contato; sem conversa, o padrão.
 */
export async function contactChannelId(
  db: Db,
  accountId: string,
  contactId: string,
): Promise<string | null> {
  const { data } = await db
    .from('conversations')
    .select('channel_id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
  const rows = (data ?? []) as { channel_id?: string | null }[]
  return rows[0]?.channel_id ?? null
}

/**
 * Canal da Meta da conta, para o que é da conta Meta e não de uma conversa:
 * templates (WABA), registro do número e download de mídia por id. Prefere o
 * padrão; um config sem `provider` é Meta (linhas anteriores à 038).
 */
export async function loadMetaChannelConfig<T = ConfigRow>(
  db: Db,
  accountId: string,
  columns = '*',
): Promise<{ data: T | null; error: { message: string } | null }> {
  const { data, error } = await db
    .from('whatsapp_config')
    .select(columns)
    .eq('account_id', accountId)
    .or('provider.is.null,provider.eq.meta')
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(1)
  if (error) return { data: null, error }
  const row = ((data ?? []) as T[])[0] ?? null
  return { data: row, error: row ? null : { message: 'Meta channel not found' } }
}

/**
 * Como loadChannelConfig, mas "nenhum canal" não é erro (data null): para
 * telas e rotas de configuração, que tratam a conta sem WhatsApp.
 */
export async function loadChannelConfigMaybe<T = ConfigRow>(
  db: Db,
  accountId: string,
  channelId?: string | null,
  columns = '*',
): Promise<{ data: T | null; error: { message: string } | null }> {
  const q = db.from('whatsapp_config').select(columns).eq('account_id', accountId)
  const r = channelId ? await q.eq('id', channelId).maybeSingle() : await q.eq('is_default', true).maybeSingle()
  return r as { data: T | null; error: { message: string } | null }
}

/**
 * Grava o canal padrão da conta: atualiza o existente ou cria o primeiro,
 * já como padrão. Substitui o antigo `upsert(..., { onConflict: 'account_id' })`,
 * que deixou de existir com a 051 (a conta pode ter vários canais).
 */
export async function saveDefaultChannel(
  db: Db,
  accountId: string,
  row: Record<string, unknown>,
): Promise<{ error: { message: string } | null }> {
  const { data: current, error: findError } = await loadChannelConfigMaybe<{ id: string }>(db, accountId, null, 'id')
  if (findError) return { error: findError }
  if (current) {
    const { error } = await db.from('whatsapp_config').update(row).eq('id', current.id)
    return { error }
  }
  const { error } = await db
    .from('whatsapp_config')
    .insert({ name: 'Principal', ...row, account_id: accountId, is_default: true })
  return { error }
}

/**
 * Depois de apagar o canal padrão: se sobrou algum canal, o mais antigo
 * vira o padrão — a conta nunca fica sem número para responder.
 */
export async function promoteNextDefault(db: Db, accountId: string): Promise<void> {
  const { data: current } = await loadChannelConfigMaybe<{ id: string }>(db, accountId, null, 'id')
  if (current) return
  const { data } = await db
    .from('whatsapp_config')
    .select('id')
    .eq('account_id', accountId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(1)
  const next = ((data ?? []) as { id: string }[])[0]
  if (next) await db.from('whatsapp_config').update({ is_default: true }).eq('id', next.id)
}
