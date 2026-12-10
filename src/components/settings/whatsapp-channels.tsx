'use client';

// Lista de números (canais) da conta — multinúmero, parte 2.
// O número padrão continua sendo conectado pelo painel de cima (Meta, WAHA
// ou Uazapi); aqui se dá nome e cor a cada número, escolhe o padrão e
// adiciona/conecta números extras (Uazapi, QR Code).

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Plus, QrCode, Pencil, Star, Trash2, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import { CHANNEL_COLORS, CHANNEL_NAME_MAX } from '@/lib/whatsapp/channel-input';
import { cn } from '@/lib/utils';

type Channel = {
  id: string;
  name: string | null;
  color: string | null;
  is_default: boolean;
  provider: string | null;
  provider_phone: string | null;
  status: string | null;
  conversations: number;
};

async function errorCode(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.error === 'string' ? body.error : '';
  } catch {
    return '';
  }
}

/** QR Code de um canal extra; consulta o status a cada 3s até conectar. */
function ChannelQr({ id, onConnected }: { id: string; onConnected: () => void }) {
  const t = useTranslations('Settings.channels');
  const [qrcode, setQrcode] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/whatsapp/channels/${id}`);
        if (!res.ok || stop) return;
        const data = await res.json();
        if (stop) return;
        if (data.status === 'connected' && data.phone) {
          stop = true;
          onConnected();
          return;
        }
        setQrcode(data.qrcode ?? null);
      } catch {
        /* tenta de novo no próximo tick */
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 3000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [id, onConnected]);

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
      <p className="text-sm text-muted-foreground">{t('scanHint')}</p>
      {qrcode ? (
        <div className="inline-flex rounded-lg bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL vindo da rota de status */}
          <img src={qrcode} alt={t('scanHint')} width={240} height={240} />
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t('loadingQr')}
        </div>
      )}
    </div>
  );
}

export function WhatsAppChannels({ refreshKey = 0 }: { refreshKey?: number }) {
  const t = useTranslations('Settings.channels');
  const { canEditSettings } = useAuth();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [canAddUazapi, setCanAddUazapi] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; color: string } | null>(null);

  // Recarregar = mudar `tick`; a busca mora no efeito.
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    fetch('/api/whatsapp/channels')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data) return;
        setChannels(data.channels ?? []);
        setCanAddUazapi(Boolean(data.canAddUazapi));
      })
      .catch(() => {
        /* mantém a lista atual */
      });
    return () => {
      alive = false;
    };
  }, [tick, refreshKey]);

  const onConnected = useCallback(() => {
    setQrFor(null);
    toast.success(t('connected'));
    load();
  }, [load, t]);

  // Sem número nenhum ainda: o painel de cima conecta o primeiro.
  if (!channels || channels.length === 0) return null;

  const defaultChannel = channels.find((c) => c.is_default);
  const extrasAllowed = canAddUazapi && defaultChannel?.provider === 'uazapi';

  const add = async () => {
    setAdding(true);
    try {
      const res = await fetch('/api/whatsapp/channels', { method: 'POST', body: '{}' });
      if (!res.ok) {
        const code = await errorCode(res);
        toast.error(code === 'uazapi_unreachable' ? t('addUnreachable') : t('genericError'));
        return;
      }
      const { id } = await res.json();
      load();
      setQrFor(id);
    } catch {
      toast.error(t('genericError'));
    } finally {
      setAdding(false);
    }
  };

  const connect = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/whatsapp/channels/${id}`, { method: 'POST' });
      if (!res.ok) {
        toast.error(t('genericError'));
        return;
      }
      setQrFor(id);
    } catch {
      toast.error(t('genericError'));
    } finally {
      setBusyId(null);
    }
  };

  const patch = async (id: string, body: Record<string, unknown>) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/whatsapp/channels/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        toast.error(t('genericError'));
        return false;
      }
      load();
      return true;
    } catch {
      toast.error(t('genericError'));
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      toast.error(t('nameRequired'));
      return;
    }
    if (await patch(editing.id, { name: editing.name, color: editing.color })) setEditing(null);
  };

  const remove = async (channel: Channel) => {
    if (!confirm(t('removeConfirm', { name: channel.name ?? '' }))) return;
    setBusyId(channel.id);
    try {
      const res = await fetch(`/api/whatsapp/channels/${channel.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const code = await errorCode(res);
        toast.error(code === 'channel_has_conversations' ? t('removeHasConversations') : t('genericError'));
        return;
      }
      if (qrFor === channel.id) setQrFor(null);
      load();
    } catch {
      toast.error(t('genericError'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-foreground">{t('title')}</CardTitle>
        <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {channels.map((c) => {
          const connected = c.status === 'connected';
          const isEditing = editing?.id === c.id;
          const busy = busyId === c.id;
          return (
            <div key={c.id} className="rounded-lg border border-border p-3">
              {isEditing ? (
                <div className="space-y-3">
                  <Input
                    value={editing.name}
                    maxLength={CHANNEL_NAME_MAX}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder={t('namePlaceholder')}
                    autoFocus
                  />
                  <div className="flex flex-wrap gap-2">
                    {CHANNEL_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={color}
                        onClick={() => setEditing({ ...editing, color })}
                        className={cn(
                          'size-6 rounded-full border-2',
                          editing.color === color ? 'border-foreground' : 'border-transparent',
                        )}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={saveEdit} disabled={busy}>
                      {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                      {t('save')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      <X className="size-4" />
                      {t('cancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className="size-3 shrink-0 rounded-full"
                    style={{ backgroundColor: c.color ?? CHANNEL_COLORS[0] }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{c.name || t('unnamed')}</span>
                      {c.is_default && <Badge variant="secondary">{t('default')}</Badge>}
                      <Badge variant={connected ? 'default' : 'outline'}>
                        {connected ? t('statusConnected') : t('statusDisconnected')}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {c.provider_phone ? `+${c.provider_phone}` : t('noPhone')}
                      {' · '}
                      {t('conversations', { count: c.conversations })}
                    </p>
                  </div>
                  {canEditSettings && (
                    <div className="flex flex-wrap gap-1">
                      {!c.is_default && c.provider === 'uazapi' && !connected && qrFor !== c.id && (
                        <Button size="sm" variant="outline" onClick={() => connect(c.id)} disabled={busy}>
                          {busy ? <Loader2 className="size-4 animate-spin" /> : <QrCode className="size-4" />}
                          {t('connect')}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setEditing({ id: c.id, name: c.name ?? '', color: c.color ?? CHANNEL_COLORS[0] })
                        }
                      >
                        <Pencil className="size-4" />
                        {t('edit')}
                      </Button>
                      {!c.is_default && connected && (
                        <Button size="sm" variant="ghost" onClick={() => patch(c.id, { is_default: true })} disabled={busy}>
                          <Star className="size-4" />
                          {t('makeDefault')}
                        </Button>
                      )}
                      {!c.is_default && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => remove(c)}
                          disabled={busy}
                          className="text-red-400 hover:text-red-300"
                        >
                          <Trash2 className="size-4" />
                          {t('remove')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {qrFor === c.id && <ChannelQr id={c.id} onConnected={onConnected} />}
            </div>
          );
        })}

        {canEditSettings && extrasAllowed && (
          <Button variant="outline" onClick={add} disabled={adding}>
            {adding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            {t('add')}
          </Button>
        )}
        {canEditSettings && !extrasAllowed && (
          <p className="text-xs text-muted-foreground">{t('extrasUazapiOnly')}</p>
        )}
      </CardContent>
    </Card>
  );
}
