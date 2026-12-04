/** @vitest-environment happy-dom */

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { muralSdkSource } from '@/features/routine-agents/murals/sdk'
import { MURAL_ERRORS_PER_LOAD } from '@/features/routine-agents/murals/limits'

/**
 * SDK `window.opex` do mural (OPE-255), rodando num window do happy-dom (aqui a página e o "iframe" são a mesma
 * janela: `window.parent === window`). O `ready` sai pela janela; depois do `connect` (com a `MessagePort`), tudo vai
 * pela porta — o que saiu antes fica na fila — e dados recebidos pela janela são ignorados. Confere o `onChange`, o
 * token em toda mensagem, a resposta do `update`, o relato de erros com limite e os links em nova aba.
 */

type Opex = {
  data: unknown
  revision: number
  onChange: (fn: (data: unknown, info: { revision: number; source: string }) => void) => () => void
  update: (ops: unknown[]) => Promise<unknown>
}
const viaWindow: Record<string, unknown>[] = []
const viaPort: Record<string, unknown>[] = []
const opex = () => (window as unknown as { opex: Opex }).opex
const channel = new MessageChannel()
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
const deliver = async (data: Record<string, unknown>) => {
  channel.port1.postMessage(data)
  await tick()
}

beforeAll(async () => {
  vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => void viaWindow.push(message as Record<string, unknown>))
  channel.port1.onmessage = (event) => void viaPort.push(event.data as Record<string, unknown>)
  new Function(muralSdkSource({ token: 'tok', parentOrigin: window.location.origin }))()
  // Antes da porta: o que o mural manda fica na fila (ex.: a primeira medida de altura).
  opex().resize()
})

describe('SDK do mural', () => {
  it('avisa ready pela janela; só o connect com o token certo entrega a porta, e a fila sai por ela', async () => {
    expect(viaWindow).toEqual([{ type: 'ready', token: 'tok' }])
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'connect', token: 'outro' }, source: window as unknown as MessageEventSource, ports: [new MessageChannel().port2] }))
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'connect', token: 'tok' }, source: window as unknown as MessageEventSource, ports: [channel.port2] }))
    await tick()
    expect(viaWindow).toHaveLength(1)
    expect(viaPort.some((message) => message.type === 'resize')).toBe(true)
    expect(viaPort.every((message) => message.token === 'tok')).toBe(true)
  })

  it('entrega os dados da porta ao onChange, inclusive a quem assina depois', async () => {
    const seen: unknown[] = []
    opex().onChange((data, info) => seen.push([data, info]))
    await deliver({ type: 'data', token: 'tok', data: { a: 1 }, revision: 3, source: 'init' })
    expect(seen).toEqual([[{ a: 1 }, { revision: 3, source: 'init' }]])
    expect(opex().revision).toBe(3)
    const late: unknown[] = []
    opex().onChange((data, info) => late.push([data, info.source]))
    expect(late).toEqual([[{ a: 1 }, 'init']])
  })

  it('ignora dados com outro token e dados que cheguem pela janela', async () => {
    await deliver({ type: 'data', token: 'outro', data: { hack: true }, revision: 99 })
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'data', token: 'tok', data: { janela: true }, revision: 100 }, source: window as unknown as MessageEventSource }))
    await tick()
    expect(opex().data).toEqual({ a: 1 })
  })

  it('update envia as operações pela porta com o token e resolve com a resposta da página', async () => {
    const promise = opex().update([{ op: 'add', path: '/b', value: 2 }])
    await tick()
    const request = viaPort.at(-1)!
    expect(request).toMatchObject({ type: 'update', token: 'tok', ops: [{ op: 'add', path: '/b', value: 2 }] })
    await deliver({ type: 'result', token: 'tok', requestId: request.requestId, result: { ok: false, error: 'Operações inválidas' } })
    await expect(promise).resolves.toEqual({ ok: false, error: 'Operações inválidas' })
  })

  it('erros no onChange e no window são relatados sem repetir e com limite por carregamento', async () => {
    opex().onChange(() => {
      throw new Error('quebrou no render')
    })
    await deliver({ type: 'data', token: 'tok', data: { a: 2 }, revision: 5, source: 'agent' })
    await deliver({ type: 'data', token: 'tok', data: { a: 3 }, revision: 6, source: 'agent' })
    expect(viaPort.filter((message) => message.type === 'error' && message.message === 'quebrou no render')).toHaveLength(1)
    for (let index = 0; index < MURAL_ERRORS_PER_LOAD + 5; index++) window.dispatchEvent(new ErrorEvent('error', { message: `erro ${index}`, lineno: index, colno: 1 }))
    await tick()
    expect(viaPort.filter((message) => message.type === 'error')).toHaveLength(MURAL_ERRORS_PER_LOAD)
  })

  it('links http(s) abrem em nova aba; javascript: e âncoras não', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => ({}) as Window)
    document.body.innerHTML = '<a id="ext" href="https://www.linkedin.com/jobs/1">Vaga</a><a id="js" href="javascript:alert(1)">x</a><a id="hash" href="#topo">topo</a>'
    document.getElementById('ext')!.click()
    expect(open).toHaveBeenCalledWith('https://www.linkedin.com/jobs/1', '_blank', 'noopener,noreferrer')
    open.mockClear()
    document.getElementById('js')!.click()
    document.getElementById('hash')!.click()
    expect(open).not.toHaveBeenCalled()
  })
})
