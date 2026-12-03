import { beforeEach, describe, expect, it, vi } from 'vitest'

/** OPE-242: `run_server_command` — o comando roda pelo executor SSH do Opex, a saída sai limpa e mascarada e a auditoria não leva a saída. */

const h = vi.hoisted(() => ({
  audit: vi.fn<(entry: { depois?: Record<string, unknown> }) => Promise<void>>(async () => {}),
  run: vi.fn(),
}))

vi.mock('@/features/environments/server/models', async () => {
  const { memoryModel } = await import('../../helpers/memory-model')
  return { Environment: memoryModel(), EnvironmentServer: memoryModel(), environmentsDb: async () => {} }
})
vi.mock('@/lib/db', () => ({ recordAudit: h.audit, recordAuditStrict: h.audit, AcaoAuditoria: { ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/crypto/secretBox', () => ({ encryptSecret: (plain: string) => ({ c: plain }), decryptSecret: (box: { c: string }) => box.c }))
vi.mock('@/lib/pusher/channels', () => ({ publishAppEvent: vi.fn() }))
vi.mock('@/lib/db/migrations/seed-opex-environment-server', () => ({ seedOpexEnvironmentServer: async () => 'exists' }))
vi.mock('@/features/environments/server/settings', () => ({ envLog: { info: vi.fn(), warn: vi.fn() }, publishEnvironment: vi.fn() }))
vi.mock('@/features/environments/server/ssh-client', () => ({ connectSsh: vi.fn(), execOnClient: vi.fn(), probeHostFingerprint: vi.fn(), HostConnectionLostError: class extends Error {}, HostKeyMismatchError: class extends Error {} }))
vi.mock('@/features/environments/server/ssh-runner', () => ({ createSshRunner: () => h.run, invalidateSshConnection: vi.fn(), wrapCommand: vi.fn() }))

import { EnvironmentServer } from '@/features/environments/server/models'
import { runServerCommand, SERVER_COMMAND_OUTPUT_MAX } from '@/features/environments/server/servers'

const servers = EnvironmentServer as unknown as { docs: Record<string, unknown>[] }
const PROD = 'a'.repeat(24)

beforeEach(() => {
  vi.clearAllMocks()
  servers.docs.length = 0
  servers.docs.push(
    { _id: 'o'.repeat(24).replace(/o/g, '1'), kind: 'opex', name: 'Servidor do Opex', host: '10.0.0.1', port: 22, username: 'burgos', authKind: 'key', privateKey: { c: 'k' }, password: null, passphrase: null, hostFingerprint: 'SHA256:x', hostKeyMismatch: null, settings: {} },
    { _id: PROD, kind: 'custom', name: 'Produção', host: 'prod.example', port: 22, username: 'deploy', authKind: 'password', privateKey: null, password: { c: 'senha-super' }, passphrase: null, hostFingerprint: 'SHA256:y', hostKeyMismatch: null, settings: {} },
  )
})

describe('runServerCommand', () => {
  it('pelo nome (sem acento/maiúsculas): roda no servidor, sem ANSI e com a senha mascarada; auditoria sem a saída', async () => {
    h.run.mockResolvedValue({ exitCode: 0, output: '\u001b[32mok\u001b[0m senha-super\n' })
    const result = await runServerCommand('producao', 'docker ps', 30, 'local')
    expect(h.run).toHaveBeenCalledWith('docker ps', 30_000, expect.objectContaining({ redactedAs: expect.any(String) }))
    expect(result).toMatchObject({ servidor: 'Produção', codigo: 0, saida: 'ok [valor oculto]\n', cortada: false })
    const entry = h.audit.mock.calls[0]![0]
    expect(entry.depois).toMatchObject({ servidor: 'Produção', codigo: 0, comando: 'docker ps' })
    expect(JSON.stringify(entry)).not.toContain('senha-super')
    expect(JSON.stringify(entry)).not.toContain('ok')
  })

  it('saída longa é cortada (fica o fim) e o comando auditado vai só até 200 caracteres', async () => {
    h.run.mockResolvedValue({ exitCode: 1, output: 'x'.repeat(SERVER_COMMAND_OUTPUT_MAX + 50) })
    const result = await runServerCommand('opex', `echo ${'y'.repeat(400)}`, 900, 'local')
    expect(result.cortada).toBe(true)
    expect(result.saida.length).toBe(SERVER_COMMAND_OUTPUT_MAX)
    expect(h.run.mock.calls[0]![1]).toBe(600_000)
    expect(String(h.audit.mock.calls[0]![0].depois?.comando).length).toBe(200)
  })

  it('servidor sem prontidão: recusa sem rodar', async () => {
    servers.docs[1]!.hostFingerprint = null
    await expect(runServerCommand(PROD, 'ls', 10, 'local')).rejects.toMatchObject({ status: 409 })
    expect(h.run).not.toHaveBeenCalled()
  })
})
