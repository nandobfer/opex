/** @vitest-environment happy-dom */

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { muralSdkSource } from '@/features/routine-agents/murals/sdk'
import { MURAL_ERRORS_PER_LOAD, MURAL_MAX_PENDING_UPDATES } from '@/features/routine-agents/murals/limits'

/**
 * SDK `window.opex` do mural (OPE-255), rodando num window do happy-dom (aqui a página e o "iframe" são a mesma
 * janela: `window.parent === window`). O SDK cria o `MessageChannel` e entrega uma ponta com o `ready` (só para a
 * origem exata do Opex); tudo vai por ela e dados recebidos pela janela são ignorados. Confere o `onChange`, o token
 * em toda mensagem, a resposta do `update` (inclusive quando o envio falha), o relato de erros com limite e os links.
 */

type Opex = {
  data: unknown
  revision: number
  onChange: (fn: (data: unknown, info: { revision: number; source: string }) => void) => () => void
  update: (ops: unknown[]) => Promise<unknown>
}
const viaWindow: { message: Record<string, unknown>; origin: string }[] = []
const viaPort: Record<string, unknown>[] = []
const opex = () => (window as unknown as { opex: Opex }).opex
let page: MessagePort
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
const deliver = async (data: Record<string, unknown>) => {
  page.postMessage(data)
  await tick()
}

beforeAll(async () => {
  vi.spyOn(window, 'postMessage').mockImplementation(((message: Record<string, unknown>, origin: string, transfer?: MessagePort[]) => {
    viaWindow.push({ message, origin })
    page = transfer![0]!
  }) as never)
  // O que o mural manda antes de a página ligar a porta fica guardado nela (ex.: a primeira medida de altura).
  new Function(muralSdkSource({ token: 'tok', parentOrigin: 'https://opex.test' }))()
  opex().resize()
  page.onmessage = (event) => void viaPort.push(event.data as Record<string, unknown>)
})

describe('SDK do mural', () => {
  it('avisa ready pela janela, só para a origem do Opex, com a ponta da porta; o que saiu antes chega por ela', async () => {
    expect(viaWindow).toEqual([{ message: { type: 'ready', token: 'tok' }, origin: 'https://opex.test' }])
    await tick()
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

  it(`rajada: até ${MURAL_MAX_PENDING_UPDATES} em voo; as excedentes resolvem na hora com erro acionável e, respondidas as anteriores, volta a enviar`, async () => {
    const before = viaPort.length
    const promises = Array.from({ length: 150 }, (_, index) => opex().update([{ op: 'add', path: `/k${index}`, value: index }]))
    const settled = await Promise.race([Promise.all(promises.slice(MURAL_MAX_PENDING_UPDATES)), tick().then(() => null)])
    expect(settled).toHaveLength(150 - MURAL_MAX_PENDING_UPDATES)
    expect(settled!.every((result) => (result as { ok: boolean; error: string }).ok === false && (result as { error: string }).error.includes('opex.update'))).toBe(true)
    await tick()
    const requests = viaPort.slice(before).filter((message) => message.type === 'update')
    expect(requests).toHaveLength(MURAL_MAX_PENDING_UPDATES)
    for (const request of requests) page.postMessage({ type: 'result', token: 'tok', requestId: request.requestId, result: { ok: true, revision: 9 } })
    await tick()
    await expect(Promise.all(promises.slice(0, MURAL_MAX_PENDING_UPDATES))).resolves.toHaveLength(MURAL_MAX_PENDING_UPDATES)
    // Respondidas, há vaga de novo.
    const again = opex().update([{ op: 'add', path: '/de-novo', value: 1 }])
    await tick()
    expect(viaPort.at(-1)).toMatchObject({ type: 'update', ops: [{ op: 'add', path: '/de-novo', value: 1 }] })
    page.postMessage({ type: 'result', token: 'tok', requestId: viaPort.at(-1)!.requestId, result: { ok: true, revision: 10 } })
    await expect(again).resolves.toEqual({ ok: true, revision: 10 })
    // Operação que não é clonável (função): o envio falha e a Promise resolve com o erro.
    await expect(opex().update([{ op: 'add', path: '/f', value: () => 1 }])).resolves.toMatchObject({ ok: false, error: expect.stringContaining('JSON simples') })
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
