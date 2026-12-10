import { describe, it, expect } from 'vitest'
import {
  CHANNEL_COLORS,
  cleanChannelName,
  cleanChannelColor,
  nextChannelColor,
  nextChannelPosition,
  parseChannelPatch,
} from './channel-input'

describe('cleanChannelName', () => {
  it('limpa espaços e corta em 40', () => {
    expect(cleanChannelName('  Vendas   SP ')).toBe('Vendas SP')
    expect(cleanChannelName('x'.repeat(60))).toHaveLength(40)
  })
  it('vazio ou não-texto vira null', () => {
    expect(cleanChannelName('   ')).toBeNull()
    expect(cleanChannelName(42)).toBeNull()
  })
})

describe('cleanChannelColor', () => {
  it('aceita hex de 6 dígitos', () => {
    expect(cleanChannelColor('#22C55E')).toBe('#22c55e')
  })
  it('recusa o resto', () => {
    expect(cleanChannelColor('red')).toBeNull()
    expect(cleanChannelColor('#fff')).toBeNull()
    expect(cleanChannelColor(null)).toBeNull()
  })
})

describe('nextChannelColor / nextChannelPosition', () => {
  it('pega a primeira cor livre', () => {
    expect(nextChannelColor([])).toBe(CHANNEL_COLORS[0])
    expect(nextChannelColor([CHANNEL_COLORS[0].toUpperCase(), null])).toBe(CHANNEL_COLORS[1])
  })
  it('cicla quando todas estão em uso', () => {
    expect(CHANNEL_COLORS).toContain(nextChannelColor([...CHANNEL_COLORS]))
  })
  it('posição vai para o fim', () => {
    expect(nextChannelPosition([])).toBe(1)
    expect(nextChannelPosition([0, 3, null])).toBe(4)
  })
})

describe('parseChannelPatch', () => {
  it('aceita nome, cor e tornar padrão', () => {
    expect(parseChannelPatch({ name: ' Suporte ', color: '#3B82F6', is_default: true })).toEqual({
      patch: { name: 'Suporte', color: '#3b82f6', is_default: true },
      error: null,
    })
  })
  it('recusa campos inválidos ou vazio', () => {
    expect(parseChannelPatch({ name: '' }).error).toBe('invalid_name')
    expect(parseChannelPatch({ color: 'azul' }).error).toBe('invalid_color')
    expect(parseChannelPatch({ is_default: false }).error).toBe('invalid_default')
    expect(parseChannelPatch({}).error).toBe('empty_patch')
    expect(parseChannelPatch(null).error).toBe('empty_patch')
  })
})
