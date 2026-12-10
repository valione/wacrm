// Converte o payload interativo do CRM (o mesmo formato da Meta, ver
// interactive.ts) no corpo do POST /send/menu da Uazapi.
//
// Formato da Uazapi (docs.uazapi.com, /send/menu):
//   botões → type "button",  choices ["Texto|id", ...]
//   lista  → type "list",    choices ["[Seção]", "Título|id|descrição", ...],
//            listButton = rótulo do botão que abre a lista
// O `|` separa os campos, então ele não pode aparecer dentro de um texto
// ou id: trocamos por "/". A Uazapi não tem cabeçalho de texto: o header
// vira uma primeira linha em negrito.
import type { InteractiveMessagePayload } from './interactive'

export interface UazapiMenuBody {
  number: string
  type: 'button' | 'list'
  text: string
  choices: string[]
  footerText?: string
  listButton?: string
  replyid?: string
}

const clean = (s: string) => s.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ').trim()

export function buildUazapiMenuBody(
  number: string,
  payload: InteractiveMessagePayload,
  replyId?: string,
): UazapiMenuBody {
  const header = payload.header?.trim()
  const text = header ? `*${header}*\n\n${payload.body}` : payload.body
  const footer = payload.footer?.trim()

  const base = {
    number,
    text,
    ...(footer ? { footerText: footer } : {}),
    ...(replyId ? { replyid: replyId } : {}),
  }

  if (payload.kind === 'buttons') {
    return {
      ...base,
      type: 'button',
      choices: payload.buttons.map((b) => `${clean(b.title)}|${clean(b.id)}`),
    }
  }

  const choices: string[] = []
  for (const section of payload.sections) {
    if (section.title?.trim()) choices.push(`[${clean(section.title)}]`)
    for (const row of section.rows) {
      const desc = row.description?.trim()
      choices.push(
        desc
          ? `${clean(row.title)}|${clean(row.id)}|${clean(desc)}`
          : `${clean(row.title)}|${clean(row.id)}`,
      )
    }
  }
  return { ...base, type: 'list', listButton: payload.button_label, choices }
}
