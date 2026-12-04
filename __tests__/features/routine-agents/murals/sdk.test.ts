/** @vitest-environment happy-dom */

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { muralSdkSource } from '@/features/routine-agents/murals/sdk'
import { MURAL_ERRORS_PER_LOAD } from '@/features/routine-agents/murals/limits'

/**
 * SDK `window.opex` do mural (OPE-255), rodando num window do happy-dom (aqui a página e o "iframe" são a mesma
 * janela: `window.parent === window`). Confere a inicialização pelo `onChange`, o token em toda mensagem, a resposta
 * do `update`, o relato de erros com limite e os links em nova aba.
 */

type Opex = {
  data: unknown
  revision: number
  onChange: (fn: (data: unknown, info: { revision: number; source: string }) => void) => () => void
  update: (ops: unknown[]) => Promise<unknown>
}
const posted: Record<string, unknown>[] = []
const opex = () => (window as unknown as { opex: Opex }).opex
const deliver = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent('message', { data, source: window as unknown as MessageEventSource }))

beforeAll(() => {
  vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => void posted.push(message as Record<string, unknown>))
  new Function(muralSdkSource({ token: 'tok', parentOrigin: window.location.origin }))()
})

describe('SDK do mural', () => {
  it('avisa ready com o token e entrega os dados ao onChange, inclusive a quem assina depois', () => {
    expect(posted[0]).toEqual({ type: 'ready', token: 'tok' })
    const seen: unknown[] = []
    opex().onChange((data, info) => seen.push([data, info]))
    deliver({ type: 'data', token: 'tok', data: { a: 1 }, revision: 3, source: 'init' })
    expect(seen).toEqual([[{ a: 1 }, { revision: 3, source: 'init' }]])
    expect(opex().revision).toBe(3)
    const late: unknown[] = []
    opex().onChange((data, info) => late.push([data, info.source]))
    expect(late).toEqual([[{ a: 1 }, 'init']])
  })

  it('ignora mensagens com outro token', () => {
    deliver({ type: 'data', token: 'outro', data: { hack: true }, revision: 99 })
    expect(opex().data).toEqual({ a: 1 })
  })

  it('update envia as operações com o token e resolve com a resposta da página', async () => {
    const promise = opex().update([{ op: 'add', path: '/b', value: 2 }])
    const request = posted.at(-1)!
    expect(request).toMatchObject({ type: 'update', token: 'tok', ops: [{ op: 'add', path: '/b', value: 2 }] })
    deliver({ type: 'result', token: 'tok', requestId: request.requestId, result: { ok: true, revision: 4 } })
    await expect(promise).resolves.toEqual({ ok: true, revision: 4 })
  })

  it('erros no onChange e no window são relatados sem repetir e com limite por carregamento', () => {
    opex().onChange(() => {
      throw new Error('quebrou no render')
    })
    deliver({ type: 'data', token: 'tok', data: { a: 2 }, revision: 5, source: 'agent' })
    expect(posted.filter((message) => message.type === 'error' && message.message === 'quebrou no render')).toHaveLength(1)
    deliver({ type: 'data', token: 'tok', data: { a: 3 }, revision: 6, source: 'agent' })
    expect(posted.filter((message) => message.type === 'error' && message.message === 'quebrou no render')).toHaveLength(1)
    for (let index = 0; index < MURAL_ERRORS_PER_LOAD + 5; index++) window.dispatchEvent(new ErrorEvent('error', { message: `erro ${index}`, lineno: index, colno: 1 }))
    expect(posted.filter((message) => message.type === 'error')).toHaveLength(MURAL_ERRORS_PER_LOAD)
    expect(posted.filter((message) => message.type === 'error').every((message) => message.token === 'tok')).toBe(true)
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
