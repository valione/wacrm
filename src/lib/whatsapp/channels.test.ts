import { describe, expect, it } from 'vitest'
import { loadChannelConfig, loadConversationChannel, saveDefaultChannel } from './channels'

type Row = Record<string, unknown>

/** Banco falso: filtra por eq/or e responde single/maybeSingle/limit. */
function fakeDb(tables: Record<string, Row[]>) {
  const writes: { table: string; op: string; row?: Row; where?: Row }[] = []
  return {
    writes,
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      const where: Row = {}
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          where[c] = v
          rows = rows.filter((r) => r[c] === v)
          return b
        },
        single: async () =>
          rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { message: 'PGRST116' } },
        maybeSingle: async () =>
          rows.length <= 1 ? { data: rows[0] ?? null, error: null } : { data: null, error: { message: 'multi' } },
        update: (row: Row) => {
          writes.push({ table, op: 'update', row, where })
          return b
        },
        insert: async (row: Row) => {
          writes.push({ table, op: 'insert', row })
          return { error: null }
        },
        then: (resolve: (r: { error: null }) => unknown) => resolve({ error: null }),
      }
      return b
    },
  }
}

const A = 'acc-1'
const channels = [
  { id: 'ch-default', account_id: A, is_default: true, provider: 'uazapi' },
  { id: 'ch-2', account_id: A, is_default: false, provider: 'meta' },
  { id: 'ch-other', account_id: 'acc-2', is_default: true },
]

describe('loadChannelConfig', () => {
  it('sem canal → padrão da conta', async () => {
    const r = await loadChannelConfig(fakeDb({ whatsapp_config: channels }), A)
    expect(r.data?.id).toBe('ch-default')
  })
  it('com canal → o próprio canal', async () => {
    const r = await loadChannelConfig(fakeDb({ whatsapp_config: channels }), A, 'ch-2')
    expect(r.data?.id).toBe('ch-2')
  })
  it('canal de outra conta ou apagado → cai no padrão', async () => {
    const db = fakeDb({ whatsapp_config: channels })
    expect((await loadChannelConfig(db, A, 'ch-other')).data?.id).toBe('ch-default')
    expect((await loadChannelConfig(db, A, 'sumiu')).data?.id).toBe('ch-default')
  })
  it('conta sem WhatsApp → erro, como o .single() de antes', async () => {
    const r = await loadChannelConfig(fakeDb({ whatsapp_config: [] }), A)
    expect(r.data).toBeNull()
    expect(r.error).not.toBeNull()
  })
})

describe('loadConversationChannel', () => {
  it('usa o canal da conversa', async () => {
    const db = fakeDb({
      whatsapp_config: channels,
      conversations: [{ id: 'cv-1', account_id: A, channel_id: 'ch-2' }],
    })
    expect((await loadConversationChannel(db, A, 'cv-1')).data?.id).toBe('ch-2')
  })
  it('conversa sem canal → padrão', async () => {
    const db = fakeDb({
      whatsapp_config: channels,
      conversations: [{ id: 'cv-1', account_id: A, channel_id: null }],
    })
    expect((await loadConversationChannel(db, A, 'cv-1')).data?.id).toBe('ch-default')
  })
})

describe('saveDefaultChannel', () => {
  it('atualiza o padrão existente pelo id', async () => {
    const db = fakeDb({ whatsapp_config: channels })
    await saveDefaultChannel(db, A, { status: 'connected' })
    expect(db.writes).toEqual([
      { table: 'whatsapp_config', op: 'update', row: { status: 'connected' }, where: { id: 'ch-default' } },
    ])
  })
  it('sem canal → cria o primeiro já como padrão', async () => {
    const db = fakeDb({ whatsapp_config: [] })
    await saveDefaultChannel(db, A, { provider: 'uazapi' })
    expect(db.writes[0]).toMatchObject({
      op: 'insert',
      row: { account_id: A, is_default: true, name: 'Principal', provider: 'uazapi' },
    })
  })
})
