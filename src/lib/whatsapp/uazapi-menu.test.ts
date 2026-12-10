import { describe, expect, it } from 'vitest'
import { buildUazapiMenuBody } from './uazapi-menu'

describe('buildUazapiMenuBody', () => {
  it('botões viram type button com "Texto|id"', () => {
    const body = buildUazapiMenuBody('5511999999999', {
      kind: 'buttons',
      body: 'Qual curso?',
      footer: 'Campos Salles',
      buttons: [
        { id: 'direito', title: 'Direito' },
        { id: 'adm', title: 'Administração' },
      ],
    })
    expect(body).toEqual({
      number: '5511999999999',
      type: 'button',
      text: 'Qual curso?',
      footerText: 'Campos Salles',
      choices: ['Direito|direito', 'Administração|adm'],
    })
  })

  it('cabeçalho vira primeira linha em negrito; replyid repassado', () => {
    const body = buildUazapiMenuBody(
      '55',
      { kind: 'buttons', header: 'Matrícula', body: 'Vamos?', buttons: [{ id: 's', title: 'Sim' }] },
      'MSG1',
    )
    expect(body.text).toBe('*Matrícula*\n\nVamos?')
    expect(body.replyid).toBe('MSG1')
    expect(body).not.toHaveProperty('footerText')
  })

  it('lista: seções entre colchetes, descrição opcional, listButton', () => {
    const body = buildUazapiMenuBody('55', {
      kind: 'list',
      body: 'Escolha',
      button_label: 'Ver cursos',
      sections: [
        { title: 'Graduação', rows: [{ id: 'dir', title: 'Direito', description: 'Noturno' }, { id: 'adm', title: 'ADM' }] },
        { rows: [{ id: 'pos', title: 'Pós' }] },
      ],
    })
    expect(body.type).toBe('list')
    expect(body.listButton).toBe('Ver cursos')
    expect(body.choices).toEqual(['[Graduação]', 'Direito|dir|Noturno', 'ADM|adm', 'Pós|pos'])
  })

  it('"|" e quebras de linha não quebram o formato', () => {
    const body = buildUazapiMenuBody('55', {
      kind: 'buttons',
      body: 'x',
      buttons: [{ id: 'a|b', title: 'Sim | agora\njá' }],
    })
    expect(body.choices).toEqual(['Sim / agora já|a/b'])
  })
})
