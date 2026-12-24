import { describe, expect, it } from 'vitest'
import { buildChatItems, chatItemKey } from '@/features/opex-agent/chat-items'
import { joinDrafts } from '@/features/opex-agent/hooks/useComposerDraft'
import { reduceStream, type OpexStreamState } from '@/features/opex-agent/hooks/useOpexStream'
import { applyLiveLine, dropPendingSteers, partsText, startLiveMessage } from '@/features/opex-agent/live-message'
import { sendOpexMessageSchema } from '@/features/opex-agent/schemas'
import type { OpexLiveMessage, OpexMessageDto, OpexStreamLine } from '@/features/opex-agent/types'

/** OPE-280: mensagem enviada durante a execução — redutor da resposta e posição na conversa. */

const run = (lines: OpexStreamLine[], start: OpexLiveMessage | null = startLiveMessage('a1', 'agora')) => lines.reduce(applyLiveLine, start)!
const steer = (id: string, text: string, clientId?: string): OpexStreamLine => ({ type: 'steer', id, text, files: [], ...(clientId ? { clientId } : {}) })
const message = (id: string, over: Partial<OpexMessageDto> = {}) => ({ id, role: 'user', text: id, files: [], parts: [], ...over }) as unknown as OpexMessageDto

describe('redutor da resposta com mensagens no meio', () => {
  it('a pendente não corta o texto em andamento; depois da entrega o texto novo começa abaixo dela', () => {
    let live = run([{ type: 'text-delta', text: 'Vou ' }, steer('u2', 'só as abertas'), { type: 'text-delta', text: 'listar.' }])
    expect(live.parts).toEqual([{ type: 'text', text: 'Vou listar.' }, { type: 'steer', id: 'u2', text: 'só as abertas', files: [], state: 'pending' }])
    live = run([{ type: 'steer-state', id: 'u2', state: 'delivered' }, { type: 'text-delta', text: 'Certo.' }], live)
    expect(live.parts.map((part) => part.type)).toEqual(['text', 'steer', 'text'])
    expect(live.parts[1]).toMatchObject({ state: 'delivered' })
  })

  it('várias mensagens ficam na ordem do envio e a linha repetida não duplica', () => {
    const live = run([steer('u2', 'a'), steer('u3', 'b'), steer('u2', 'a')])
    expect(live.parts.map((part) => (part.type === 'steer' ? part.id : null))).toEqual(['u2', 'u3'])
  })

  it('o texto da resposta não inclui o que o usuário escreveu; a não entregue sai no fim do turno', () => {
    const live = run([{ type: 'text-delta', text: 'Oi' }, steer('u2', 'segredo do usuário'), { type: 'steer-state', id: 'u2', state: 'delivered' }, steer('u3', 'tarde demais')])
    expect(partsText(live.parts)).toBe('Oi')
    expect(dropPendingSteers(live.parts).map((part) => (part.type === 'steer' ? part.id : part.type))).toEqual(['text', 'u2'])
  })
})

describe('mensagens na conversa', () => {
  const pending = (id: string, turnId: string, over: Partial<OpexMessageDto> = {}) => message(id, { steer: { turnId, state: 'pending', error: null }, ...over })
  const keys = (...args: Parameters<typeof buildChatItems>) => buildChatItems(...args).map(chatItemKey)

  it('aparece uma vez só: a gravada e a otimista somem quando já estão dentro da resposta ao vivo', () => {
    const live = run([steer('u2', 'a', 'chave-01'), steer('u3', 'b', 'chave-02')])
    expect(keys([message('u1'), pending('u2', 'a1'), pending('optimistic-1', 'a1', { clientId: 'chave-02' })], live, null)).toEqual(['u1', 'a1'])
  })

  it('a otimista que ainda não chegou ao turno fica depois da resposta ao vivo', () => {
    expect(keys([message('u1'), pending('optimistic-1', 'a1', { clientId: 'chave-09' })], run([]), null)).toEqual(['u1', 'a1', 'optimistic-1'])
  })

  it('troca de turno: a pendente fica entre a resposta que terminou e a do turno que ela abriu', () => {
    let state: OpexStreamState = { live: null, settled: null, status: null, connected: true } as OpexStreamState
    const lines: OpexStreamLine[] = [
      { type: 'turn-start', messageId: 'a1', startedAt: 'x' },
      { type: 'text-delta', text: 'Fim.' },
      steer('u2', 'e as fechadas?'),
      { type: 'turn-end', messageId: 'a1', status: 'complete', error: null },
      { type: 'turn-start', messageId: 'a2', startedAt: 'y', absorbed: ['u2'] },
    ]
    for (const line of lines) state = reduceStream(state, line)
    const list = [message('u1'), pending('u2', 'a1')]
    expect(keys(list, state.live, state.settled)).toEqual(['u1', 'a1', 'u2', 'a2'])
    // A resposta gravada chegou: a mesma ordem, sem repetir.
    const saved = [message('u1'), message('a1', { role: 'assistant' }), message('u2', { steer: { turnId: 'a1', state: 'turn', error: null } })]
    expect(keys(saved, state.live, state.settled)).toEqual(['u1', 'a1', 'u2', 'a2'])
  })

  it('segunda aba (retrato no meio do turno) monta a mesma ordem', () => {
    const live = run([{ type: 'text-delta', text: 'Oi' }, steer('u2', 'a'), { type: 'steer-state', id: 'u2', state: 'delivered' }])
    const other = applyLiveLine(null, { type: 'snapshot', status: 'running', live })
    expect(other).toEqual(live)
    expect(keys([message('u1'), pending('u2', 'a1')], other, null)).toEqual(['u1', 'a1'])
  })
})

describe('envio', () => {
  it('texto devolvido por um envio que falhou fica antes do que foi digitado depois, sem repetir', () => {
    expect(joinDrafts('primeira', '')).toBe('primeira')
    expect(joinDrafts('primeira', 'segunda')).toBe('primeira\nsegunda')
    expect(joinDrafts('primeira', 'primeira')).toBe('primeira')
  })

  it('a chave de envio é opcional e tem formato restrito', () => {
    expect(sendOpexMessageSchema.safeParse({ text: 'oi' }).success).toBe(true)
    expect(sendOpexMessageSchema.safeParse({ text: 'oi', clientId: 'abcdef12-3456' }).success).toBe(true)
    expect(sendOpexMessageSchema.safeParse({ text: 'oi', clientId: { $ne: null } }).success).toBe(false)
    expect(sendOpexMessageSchema.safeParse({ text: 'oi', clientId: 'x y' }).success).toBe(false)
  })
})
