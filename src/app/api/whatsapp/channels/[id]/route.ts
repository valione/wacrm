// Um canal de WhatsApp (multinúmero, parte 2).
//
//   GET    — status da conexão + QR Code (canais Uazapi). Quando o número
//            conecta, grava telefone e status no canal.
//   POST   — (re)conecta: reaproveita a instância; se ela sumiu da Uazapi,
//            cria outra com o mesmo nome e troca o token.
//   PATCH  — { name?, color?, is_default?: true }.
//   DELETE — remove um canal extra (nunca o padrão) que ainda não tem
//            conversas; desconecta e apaga a instância na Uazapi.
import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import {
  uazapiEnabled,
  uazapiInstanceName,
  uazapiWebhookUrl,
  createInstance,
  connectInstance,
  getInstanceStatus,
  disconnectInstance,
  deleteInstance,
  setInstanceWebhook,
  isGoneError,
} from '@/lib/whatsapp/uazapi-api'
import { CHANNEL_PUBLIC_COLUMNS } from '@/lib/whatsapp/channels'
import { parseChannelPatch } from '@/lib/whatsapp/channel-input'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type FullChannel = {
  id: string
  is_default: boolean
  provider: string | null
  access_token: string | null
}

async function loadOwnChannel(accountId: string, id: string) {
  if (!UUID_RE.test(id)) return { channel: null, error: null }
  const { data, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('id, is_default, provider, access_token')
    .eq('account_id', accountId)
    .eq('id', id)
    .maybeSingle()
  return { channel: (data as FullChannel | null) ?? null, error }
}

function normalizeQrcode(qrcode: string | null): string | null {
  if (!qrcode) return null
  return qrcode.startsWith('data:') ? qrcode : `data:image/png;base64,${qrcode}`
}

function tokenOf(channel: FullChannel): string | null {
  if (!channel.access_token) return null
  try {
    return decrypt(channel.access_token)
  } catch {
    return null
  }
}

export async function GET(_req: Request, context: Ctx) {
  const { id } = await context.params
  let accountId: string
  try {
    ;({ accountId } = await getCurrentAccount())
  } catch (err) {
    return toErrorResponse(err)
  }

  const { channel, error } = await loadOwnChannel(accountId, id)
  if (error) return NextResponse.json({ error: 'Failed to load channel' }, { status: 500 })
  if (!channel) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  if (channel.provider !== 'uazapi' || !uazapiEnabled()) {
    const { data } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('status, provider_phone')
      .eq('id', channel.id)
      .single()
    return NextResponse.json({ status: data?.status ?? 'disconnected', qrcode: null, phone: data?.provider_phone ?? null })
  }

  const token = tokenOf(channel)
  if (!token) return NextResponse.json({ status: 'disconnected', qrcode: null, phone: null })

  let info
  try {
    info = await getInstanceStatus({ token })
  } catch (err) {
    console.error('[channels/:id GET] getInstanceStatus falhou:', err)
    return NextResponse.json({ status: 'disconnected', qrcode: null, phone: null })
  }

  const connected = info.status === 'connected' && info.loggedIn && info.phone
  const { error: updateError } = await supabaseAdmin()
    .from('whatsapp_config')
    .update(
      connected
        ? { provider_phone: info.phone, status: 'connected', connected_at: new Date().toISOString() }
        : { status: info.status === 'connecting' ? 'connecting' : 'disconnected' },
    )
    .eq('id', channel.id)
  if (updateError) console.error('[channels/:id GET] update falhou:', updateError)

  return NextResponse.json({ status: info.status, qrcode: normalizeQrcode(info.qrcode), phone: info.phone })
}

export async function POST(_req: Request, context: Ctx) {
  if (!uazapiEnabled()) return NextResponse.json({ error: 'uazapi_not_configured' }, { status: 501 })
  const { id } = await context.params
  let accountId: string
  try {
    ;({ accountId } = await requireRole('admin'))
  } catch (err) {
    return toErrorResponse(err)
  }

  const { channel, error } = await loadOwnChannel(accountId, id)
  if (error) return NextResponse.json({ error: 'Failed to load channel' }, { status: 500 })
  if (!channel) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  if (channel.provider !== 'uazapi') return NextResponse.json({ error: 'not_uazapi' }, { status: 409 })

  const webhookUrl = uazapiWebhookUrl()
  if (!webhookUrl) return NextResponse.json({ error: 'site_url_required' }, { status: 500 })

  let token = tokenOf(channel)
  if (token) {
    try {
      await getInstanceStatus({ token })
    } catch (err) {
      // Só 401/404 = instância morta. Rede/5xx: não mexe em nada.
      if (!isGoneError(err)) {
        console.error('[channels/:id POST] Uazapi indisponível:', err)
        return NextResponse.json({ error: 'uazapi_unreachable' }, { status: 502 })
      }
      await deleteInstance({ token }).catch(() => {})
      token = null
    }
  }

  if (!token) {
    // Instância nova, com o mesmo nome (o primeiro canal mantém o nome antigo).
    const name = channel.is_default ? uazapiInstanceName(accountId) : uazapiInstanceName(accountId, channel.id)
    let created: { token: string; id: string }
    try {
      created = await createInstance({ name })
    } catch (err) {
      console.error('[channels/:id POST] createInstance falhou:', err)
      return NextResponse.json({ error: 'uazapi_unreachable' }, { status: 502 })
    }
    let encryptedToken: string
    try {
      encryptedToken = encrypt(created.token)
    } catch (err) {
      console.error('[channels/:id POST] encrypt falhou:', err)
      await deleteInstance({ token: created.token }).catch(() => {})
      return NextResponse.json({ error: 'encryption_failed' }, { status: 500 })
    }
    const { error: updateError } = await supabaseAdmin()
      .from('whatsapp_config')
      .update({
        provider_session: created.id,
        access_token: encryptedToken,
        provider_phone: null,
        status: 'disconnected',
      })
      .eq('id', channel.id)
    if (updateError) {
      console.error('[channels/:id POST] update do token falhou:', updateError)
      await deleteInstance({ token: created.token }).catch(() => {})
      return NextResponse.json({ error: 'Failed to save channel' }, { status: 500 })
    }
    token = created.token
  }

  try {
    await setInstanceWebhook({ token, url: webhookUrl })
  } catch (err) {
    console.error('[channels/:id POST] setInstanceWebhook falhou:', err)
  }
  try {
    await connectInstance({ token })
  } catch (err) {
    console.error('[channels/:id POST] connectInstance falhou:', err)
  }
  return NextResponse.json({ ok: true })
}

export async function PATCH(request: Request, context: Ctx) {
  const { id } = await context.params
  let accountId: string
  try {
    ;({ accountId } = await requireRole('admin'))
  } catch (err) {
    return toErrorResponse(err)
  }

  let body: unknown = null
  try {
    body = await request.json()
  } catch {
    /* tratado abaixo como patch vazio */
  }
  const { patch, error: patchError } = parseChannelPatch(body)
  if (patchError) return NextResponse.json({ error: patchError }, { status: 400 })

  const { channel, error } = await loadOwnChannel(accountId, id)
  if (error) return NextResponse.json({ error: 'Failed to load channel' }, { status: 500 })
  if (!channel) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const db = supabaseAdmin()
  const { is_default: makeDefault, ...fields } = patch

  if (Object.keys(fields).length > 0) {
    const { error: updateError } = await db.from('whatsapp_config').update(fields).eq('id', channel.id)
    if (updateError) {
      console.error('[channels/:id PATCH] update falhou:', updateError)
      return NextResponse.json({ error: 'Failed to update channel' }, { status: 500 })
    }
  }

  if (makeDefault && !channel.is_default) {
    // O índice único permite um só padrão por conta: tira o atual antes.
    const { data: previous } = await db
      .from('whatsapp_config')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_default', true)
      .maybeSingle()
    if (previous) {
      const { error: unsetError } = await db
        .from('whatsapp_config')
        .update({ is_default: false })
        .eq('id', previous.id)
      if (unsetError) {
        console.error('[channels/:id PATCH] desmarcar padrão falhou:', unsetError)
        return NextResponse.json({ error: 'Failed to update channel' }, { status: 500 })
      }
    }
    const { error: setError } = await db.from('whatsapp_config').update({ is_default: true }).eq('id', channel.id)
    if (setError) {
      console.error('[channels/:id PATCH] marcar padrão falhou:', setError)
      if (previous) await db.from('whatsapp_config').update({ is_default: true }).eq('id', previous.id)
      return NextResponse.json({ error: 'Failed to update channel' }, { status: 500 })
    }
  }

  const { data } = await db.from('whatsapp_config').select(CHANNEL_PUBLIC_COLUMNS).eq('id', channel.id).single()
  return NextResponse.json({ ok: true, channel: data })
}

export async function DELETE(_req: Request, context: Ctx) {
  const { id } = await context.params
  let accountId: string
  try {
    ;({ accountId } = await requireRole('admin'))
  } catch (err) {
    return toErrorResponse(err)
  }

  const { channel, error } = await loadOwnChannel(accountId, id)
  if (error) return NextResponse.json({ error: 'Failed to load channel' }, { status: 500 })
  if (!channel) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  // O padrão sai pela tela de sempre (Desconectar); antes, torne outro padrão.
  if (channel.is_default) return NextResponse.json({ error: 'cannot_delete_default' }, { status: 409 })

  const db = supabaseAdmin()
  // Conversas guardam o canal; apagar o canal as deixaria sem número
  // (e podia colidir com a regra de uma conversa por contato e canal).
  const { count, error: countError } = await db
    .from('conversations')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('channel_id', channel.id)
  if (countError) return NextResponse.json({ error: 'Failed to check conversations' }, { status: 500 })
  if ((count ?? 0) > 0) {
    return NextResponse.json({ error: 'channel_has_conversations', conversations: count }, { status: 409 })
  }

  const token = channel.provider === 'uazapi' ? tokenOf(channel) : null
  if (token) {
    try {
      await disconnectInstance({ token })
      await deleteInstance({ token })
    } catch (err) {
      // Best-effort, como o DELETE da instância padrão.
      console.error('[channels/:id DELETE] limpeza na Uazapi falhou, seguindo:', err)
    }
  }

  const { error: deleteError } = await db.from('whatsapp_config').delete().eq('id', channel.id)
  if (deleteError) {
    console.error('[channels/:id DELETE] delete falhou:', deleteError)
    return NextResponse.json({ error: 'Failed to delete channel' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
