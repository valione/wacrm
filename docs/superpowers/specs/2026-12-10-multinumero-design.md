# Multinúmero: vários WhatsApps por CRM

Data: 2026-12-10 · Status: **plano aprovado, decisões tomadas em 2026-12-10**

## Objetivo

Cada instalação pode ter **vários números de WhatsApp**, chamados de **canais** (ex.: "Comercial",
"Secretaria", "Pós"). Todos caem na **mesma Caixa de entrada**, e dá para **ver cada canal
isoladamente** com um filtro. A resposta sai sempre pelo número em que a conversa chegou.

## Como é hoje

- O banco aceita **uma** configuração de WhatsApp por conta (`whatsapp_config`, único por `account_id`).
- Existe **uma** conversa por contato (`idx_conversations_account_contact`).
- 36 arquivos leem "a" configuração da conta: o envio da conversa, os fluxos, as automações, a IA,
  os Disparos, os webhooks, o "digitando…", as reações, a mídia, o health check e as Configurações.
- A instância da Uazapi se chama `wacrm_<conta>`, então hoje só cabe uma por conta.

## Como fica

### Modelo

- `whatsapp_config` passa a ser a tabela de **canais**. Ela ganha `name` (nome do canal), `color`,
  `is_default` (canal padrão para envios que não nascem de uma conversa) e `position`.
  Sai a trava de um por conta.
- `conversations` ganha `channel_id`, e a trava passa a ser **uma conversa por contato por canal**.
- `broadcasts` ganha `channel_id` (por qual número o Disparo sai).
- Um contato continua único na conta. Se a mesma pessoa falar com dois números, ela tem uma
  ficha só, com duas conversas (igual ao WhatsApp: cada número é um chat separado). O pipeline,
  as tags e o histórico do contato continuam unificados.
- Cada canal pode ter um provedor diferente (um na Meta e outro na Uazapi, por exemplo).
- As instâncias da Uazapi passam a se chamar `wacrm_<conta>_<canal>`, e as antigas continuam valendo.

### Por qual número sai cada mensagem

| Situação | Número usado |
|---|---|
| Resposta na conversa (agente, IA, fluxo, automação disparada por mensagem) | o canal da conversa |
| Nova conversa iniciada pelo agente | escolhido na hora (vem marcado o padrão) |
| Disparo | escolhido no assistente (vem marcado o padrão) |
| Automação sem conversa (ex.: tag adicionada, negócio criado) | canal da última conversa do contato; se não houver, o padrão |
| API v1 (Make etc.) | parâmetro opcional `channel`; se faltar, o padrão |

### Telas

- **Configurações → WhatsApp** vira uma lista de canais. Cada canal tem nome, cor, status
  (conectado ou não), QR Code e um botão "tornar padrão". O botão **"+ Adicionar número"** cria um canal.
- **Caixa de entrada:** cada conversa ganha uma etiqueta com o nome e a cor do canal. Também entra um
  filtro **Canal** (ao lado de Pipeline e Tags). O filtro escolhido fica lembrado por usuário, e é isso
  que faz a "visão isolada" de cada canal.
- **Contato:** a ficha mostra as conversas de cada canal.
- **Disparos:** seletor de canal no primeiro passo.
- **Health check:** passa a cobrar o status de cada canal marcado como obrigatório.

## Entrega em partes (cada uma vai ao ar sozinha)

1. **Base no banco (sem mudança visível).** A migração 051 cria as colunas, faz o *backfill* com o
   canal único que já existe e troca as travas. O código passa a buscar o canal pela conversa, com
   fallback para o padrão. Com um canal só, nada muda para o usuário. É a parte de maior risco: dump
   antes, migração aplicada em ordem (Anhembi → Display4 → Campos Salles) e só então o push.
2. **Envio e recebimento por canal.** Webhooks (Uazapi, Meta, WAHA) identificam o canal pela instância
   ou pelo `phone_number_id`. Envio da conversa, fluxos, automações, IA, "digitando…", reações e mídia
   usam o canal da conversa.
3. **Configurações com vários canais.** Lista, adicionar, conectar por QR, renomear, padrão e remover.
   Remover só é permitido se não houver conversa, ou então o canal é arquivado.
4. **Caixa de entrada.** Etiqueta, filtro de canal e escolha do canal ao iniciar uma conversa.
5. **Disparos e API.** Seletor de canal nos Disparos (junto com os botões nos Disparos, que estão
   pendentes) e parâmetro `channel` na API v1.
6. **Monitoramento por canal.**

Cada parte passa por testes, build, teste ao vivo na Anhembi e só depois vai para as outras.
As partes 1 e 2 vão juntas para produção, porque a 1 sozinha não muda nada para o usuário.

## Riscos e cuidados

- **Migração da trava de conversa:** precisa de dump e de contagem antes. A troca da trava não apaga
  nada, porque hoje cada conversa já tem um único canal possível.
- **Uazapi:** cada número é uma instância. Conferir o limite e o custo do plano do servidor
  compartilhado (`display4.uazapi.com`) antes de conectar números novos.
- **Banimento:** cada número em QR tem o mesmo risco de sempre. Números de disparo em massa devem ir
  para a Meta.
- **Hostinger e Supabase:** não muda nada de infraestrutura, porque continua sendo um app e um banco
  por instalação.

## Decisões do Miguel (2026-12-10)

1. Mesma pessoa em dois números: **conversas separadas por canal**, com ficha, tags e pipeline únicos.
2. Restrição de agentes por canal: **depois**. Na primeira versão todos veem todos os canais e usam o filtro.
3. Primeira instalação com mais de um número: **Anhembi Morumbi**.

## Fora do escopo agora

- Transferir uma conversa de um canal para outro.
- Relatórios por canal (vêm depois, com o filtro pronto).
