import { describe, expect, it } from 'vitest'
import { classifySshError, dockerProblem } from '@/lib/ssh/errors'

/** OPE-241: erros do SSH e do Docker viram mensagens que dizem o que fazer. */

const target = { host: '10.0.0.5', port: 2222, username: 'deploy', auth: 'key' as const }
const err = (message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), extra)

describe('classifySshError', () => {
  it('porta fechada', () => {
    expect(classifySshError(err('connect ECONNREFUSED', { code: 'ECONNREFUSED' }), target)).toMatchObject({ code: 'SSH_PORT_CLOSED', message: expect.stringContaining('porta 2222') })
  })

  it('host inalcançável (DNS, rede e handshake sem resposta)', () => {
    expect(classifySshError(err('getaddrinfo ENOTFOUND x', { code: 'ENOTFOUND' }), target).code).toBe('SSH_UNREACHABLE')
    expect(classifySshError(err('connect EHOSTUNREACH', { code: 'EHOSTUNREACH' }), target).code).toBe('SSH_UNREACHABLE')
    expect(classifySshError(err('Timed out while waiting for handshake', { level: 'client-timeout' }), target).code).toBe('SSH_UNREACHABLE')
  })

  it('chave não autorizada manda adicionar ao authorized_keys do usuário; senha recusada fala da senha', () => {
    const auth = err('All configured authentication methods failed', { level: 'client-authentication' })
    expect(classifySshError(auth, target)).toMatchObject({ code: 'SSH_AUTH_KEY', message: expect.stringContaining('~/.ssh/authorized_keys do usuário deploy') })
    expect(classifySshError(auth, { ...target, auth: 'password' })).toMatchObject({ code: 'SSH_AUTH_PASSWORD', message: expect.stringContaining('senha') })
  })

  it('passphrase errada ou ausente e chave ilegível', () => {
    expect(classifySshError(err('Cannot parse privateKey: Encrypted private OpenSSH key detected, but no passphrase given'), target).code).toBe('SSH_PASSPHRASE')
    expect(classifySshError(err('Cannot parse privateKey: OpenSSH key integrity check failed -- bad passphrase?'), target).code).toBe('SSH_PASSPHRASE')
    expect(classifySshError(err('Cannot parse privateKey: Unsupported key format'), target)).toMatchObject({ code: 'SSH_KEY_INVALID', message: expect.stringContaining('não a .pub') })
  })
})

describe('dockerProblem', () => {
  it('Docker ausente, sem permissão e fora do ar', () => {
    expect(dockerProblem('docker', { exitCode: 127, output: 'bash: docker: command not found' }, 'deploy')).toMatchObject({ code: 'DOCKER_MISSING', message: expect.stringContaining('instale o Docker') })
    expect(dockerProblem('docker', { exitCode: 1, output: 'permission denied while trying to connect to the Docker daemon socket' }, 'deploy')).toMatchObject({ code: 'DOCKER_PERMISSION', message: expect.stringContaining('usermod -aG docker deploy') })
    expect(dockerProblem('docker', { exitCode: 1, output: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?' }, 'deploy')?.code).toBe('DOCKER_DOWN')
  })

  it('compose v2 ausente; sucesso não é problema', () => {
    expect(dockerProblem('compose', { exitCode: 1, output: "docker: 'compose' is not a docker command." }, 'deploy')).toMatchObject({ code: 'COMPOSE_MISSING', message: expect.stringContaining('docker-compose-plugin') })
    expect(dockerProblem('docker', { exitCode: 0, output: '27.3.1' }, 'deploy')).toBeNull()
  })
})
