// Validação do que a tela de canais manda para a API (multinúmero, parte 2).
// Funções puras — sem banco — para serem testadas isoladamente.

/** Cores oferecidas na tela; o canal guarda o hex. */
export const CHANNEL_COLORS = [
  '#22c55e', // verde
  '#3b82f6', // azul
  '#a855f7', // roxo
  '#f97316', // laranja
  '#ec4899', // rosa
  '#eab308', // amarelo
  '#14b8a6', // turquesa
  '#64748b', // cinza
] as const

export const CHANNEL_NAME_MAX = 40

const HEX = /^#[0-9a-f]{6}$/i

/** Nome limpo (espaços colapsados, até 40 caracteres) ou null se vazio. */
export function cleanChannelName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/\s+/g, ' ').trim().slice(0, CHANNEL_NAME_MAX).trim()
  return name || null
}

/** Cor em hex `#rrggbb` (minúscula) ou null se inválida. */
export function cleanChannelColor(value: unknown): string | null {
  if (typeof value !== 'string' || !HEX.test(value.trim())) return null
  return value.trim().toLowerCase()
}

/** Primeira cor da paleta que nenhum canal usa ainda (ou cicla). */
export function nextChannelColor(used: (string | null | undefined)[]): string {
  const taken = new Set(used.map((c) => c?.toLowerCase()))
  return CHANNEL_COLORS.find((c) => !taken.has(c)) ?? CHANNEL_COLORS[used.length % CHANNEL_COLORS.length]
}

/** Próxima posição na lista (fim). */
export function nextChannelPosition(positions: (number | null | undefined)[]): number {
  return positions.reduce<number>((max, p) => Math.max(max, p ?? 0), 0) + 1
}

export type ChannelPatch = { name?: string; color?: string; is_default?: true }

/**
 * Corpo do PATCH de um canal → campos válidos. `error` quando algo foi
 * enviado inválido (para a API responder 400 em vez de ignorar).
 */
export function parseChannelPatch(body: unknown): { patch: ChannelPatch; error: string | null } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const patch: ChannelPatch = {}
  if ('name' in b) {
    const name = cleanChannelName(b.name)
    if (!name) return { patch, error: 'invalid_name' }
    patch.name = name
  }
  if ('color' in b) {
    const color = cleanChannelColor(b.color)
    if (!color) return { patch, error: 'invalid_color' }
    patch.color = color
  }
  if ('is_default' in b) {
    if (b.is_default !== true) return { patch, error: 'invalid_default' }
    patch.is_default = true
  }
  if (Object.keys(patch).length === 0) return { patch, error: 'empty_patch' }
  return { patch, error: null }
}
