// Canais de WhatsApp da conta (multinúmero, parte 2).
//
//   GET  — lista os canais (sem tokens), com o número de conversas de cada.
//   POST — adiciona um número extra via Uazapi: cria a instância
//          `wacrm_<conta>_<canal>`, salva o canal e pede o QR Code. A tela
//          acompanha a conexão por GET /api/whatsapp/channels/<id>.
//
// O canal padrão (o primeiro número) continua sendo conectado pelas rotas
// antigas (config, uazapi/instance, waha/session). Números extras só pela
// Uazapi, e só quando o padrão também é Uazapi — é o caso da Anhembi; Meta e
// WAHA com vários números ficam para depois.
import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  uazapiEnabled,
  uazapiInstanceName,
  createInstance,
  connectInstance,
  deleteInstance,
  setInstanceWebhook,
  uazapiWebhookUrl,
} from '@/lib/whatsapp/uazapi-api'
import { CHANNEL_PUBLIC_COLUMNS } from '@/lib/whatsapp/channels'
import {
  cleanChannelName,
  cleanChannelColor,
  nextChannelColor,
  nextChannelPosition,
} from '@/lib/whatsapp/channel-input'

type ChannelRow = {
  id: string
  name: string | null
  color: string | null
  is_default: boolean
  position: number | null
  provider: string | null
  provider_phone: string | null
  status: string | null
  created_at: string
}

export async function GET() {
  let accountId: string
  try {
    ;({ accountId } = await getCurrentAccount())
  } catch (err) {
    return toErrorResponse(err)
  }

  const db = supabaseAdmin()
  const { data, error } = await db
    .from('whatsapp_config')
    .select(CHANNEL_PUBLIC_COLUMNS)
    .eq('account_id', accountId)
    .order('is_default', { ascending: false })
    .order('position', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) {
    console.error('[channels GET] falhou:', error)
    return NextResponse.json({ error: 'Failed to load channels' }, { status: 500 })
  }

  const rows = (data ?? []) as ChannelRow[]
  const channels = await Promise.all(
    rows.map(async (c) => {
      const { count } = await db
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('channel_id', c.id)
      return { ...c, conversations: count ?? 0 }
    }),
  )

  return NextResponse.json({ channels, canAddUazapi: uazapiEnabled() })
}

export async function POST(request: Request) {
  if (!uazapiEnabled()) return NextResponse.json({ error: 'uazapi_not_configured' }, { status: 501 })

  let accountId: string
  let userId: string
  try {
    ;({ accountId, userId } = await requireRole('admin'))
  } catch (err) {
    return toErrorResponse(err)
  }

  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    /* corpo vazio: usa nome/cor automáticos */
  }

  const db = supabaseAdmin()
  const { data: existing, error: listError } = await db
    .from('whatsapp_config')
    .select('id, provider, color, position, is_default')
    .eq('account_id', accountId)
  if (listError) {
    console.error('[channels POST] lista de canais falhou:', listError)
    return NextResponse.json({ error: 'Failed to load channels' }, { status: 500 })
  }
  const rows = (existing ?? []) as Pick<ChannelRow, 'id' | 'provider' | 'color' | 'position' | 'is_default'>[]
  const defaultChannel = rows.find((r) => r.is_default)
  // Primeiro conecte o número principal (pela tela de sempre).
  if (!defaultChannel) return NextResponse.json({ error: 'default_channel_required' }, { status: 409 })
  if (defaultChannel.provider !== 'uazapi') {
    return NextResponse.json({ error: 'extra_channels_uazapi_only' }, { status: 409 })
  }

  const webhookUrl = uazapiWebhookUrl()
  if (!webhookUrl) return NextResponse.json({ error: 'site_url_required' }, { status: 500 })

  const name = cleanChannelName(body.name) ?? `Número ${rows.length + 1}`
  const color = cleanChannelColor(body.color) ?? nextChannelColor(rows.map((r) => r.color))
  const channelId = crypto.randomUUID()

  let created: { token: string; id: string }
  try {
    created = await createInstance({ name: uazapiInstanceName(accountId, channelId) })
  } catch (err) {
    // Inclui o limite de instâncias do plano Uazapi.
    console.error('[channels POST] createInstance falhou:', err)
    return NextResponse.json({ error: 'uazapi_unreachable' }, { status: 502 })
  }

  let encryptedToken: string
  try {
    encryptedToken = encrypt(created.token)
  } catch (err) {
    console.error('[channels POST] encrypt falhou:', err)
    await deleteInstance({ token: created.token }).catch(() => {})
    return NextResponse.json({ error: 'encryption_failed' }, { status: 500 })
  }

  const { error: insertError } = await db.from('whatsapp_config').insert({
    id: channelId,
    account_id: accountId,
    user_id: userId,
    name,
    color,
    is_default: false,
    position: nextChannelPosition(rows.map((r) => r.position)),
    provider: 'uazapi',
    provider_session: created.id,
    provider_phone: null,
    phone_number_id: null,
    access_token: encryptedToken,
    status: 'disconnected',
  })
  if (insertError) {
    console.error('[channels POST] insert falhou:', insertError)
    await deleteInstance({ token: created.token }).catch(() => {})
    return NextResponse.json({ error: 'Failed to save channel' }, { status: 500 })
  }

  // Canal já salvo: falhas daqui em diante são recuperáveis pelo botão
  // "Conectar" do canal (POST /api/whatsapp/channels/<id>).
  try {
    await setInstanceWebhook({ token: created.token, url: webhookUrl })
  } catch (err) {
    console.error('[channels POST] setInstanceWebhook falhou (canal salvo):', err)
  }
  try {
    await connectInstance({ token: created.token })
  } catch (err) {
    console.error('[channels POST] connectInstance falhou (canal salvo):', err)
  }

  return NextResponse.json({ ok: true, id: channelId })
}
