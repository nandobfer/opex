import { describe, expect, it } from 'vitest'
import { archiveCommand, centralResolveCommand, originCleanupCommand, parseFullCommit, remoteCentralCloneCommand, removeRemoteCentralCommand, repoUrlProblem, transferApplyCommand, transferReceiveCommand } from '@/features/environments/commands'
import { DEFAULT_ENVIRONMENTS_SETTINGS } from '@/features/environments/schemas'
import { executionSteps, moveOrder, type OriginServerPlan } from '@/features/environments/pipeline'
import { wrapCommand } from '@/features/environments/server/ssh-runner'

/** OPE-242: comandos da Central num servidor remoto (clonar, transferir, manifesto), a limpeza da origem e o `secretEnv`. */

const SHA = 'd'.repeat(40)
const settings = DEFAULT_ENVIRONMENTS_SETTINGS

describe('clonar no servidor', () => {
  it('init/remote add na primeira vez (inclusive pasta vinda de transferência), fetch com a credencial pela variável e checkout da ref', () => {
    const command = remoteCentralCloneCommand(settings, 'loja', 'https://github.com/acme/loja.git', 'main')
    expect(command).toContain('git -C "$HOME/opex-envs/loja" init -q')
    expect(command).toContain("remote add origin 'https://github.com/acme/loja.git'")
    expect(command).toContain('GIT_TERMINAL_PROMPT=0')
    expect(command).toContain('$OPEX_GIT_TOKEN')
    expect(command).toContain('checkout -q --detach -f "$sha"')
    expect(command).toContain('rev-parse --short=12 HEAD')
  })

  it('a URL do repositório precisa ser https sem credencial embutida', () => {
    expect(repoUrlProblem('https://github.com/acme/loja.git')).toBeNull()
    expect(repoUrlProblem('https://user:pass@github.com/acme/loja.git')).not.toBeNull()
    expect(repoUrlProblem('git@github.com:acme/loja.git')).not.toBeNull()
  })
})

describe('transferir pelo Opex', () => {
  it('resolve a ref no repositório da central e imprime o commit inteiro', () => {
    const command = centralResolveCommand('/home/u/loja', 'feat/x')
    expect(command).toContain("git -C '/home/u/loja' fetch origin")
    expect(command).toContain("'origin/feat/x^{commit}'")
    expect(parseFullCommit(`From github\n${SHA}\n`)).toBe(SHA)
    expect(parseFullCommit('abc123')).toBeNull()
  })

  it('git archive só com commit inteiro', () => {
    expect(archiveCommand('/home/u/loja', SHA)).toBe(`git -C '/home/u/loja' archive --format=tar.gz ${SHA}`)
    expect(() => archiveCommand('/home/u/loja', 'main; rm -rf /')).toThrow()
  })

  it('recebe numa pasta de preparo e aplica pelo manifesto: remove só o que saiu da ref, copia o novo e grava o commit', () => {
    expect(transferReceiveCommand('env1')).toContain('tar -xzf - -C "$s/incoming"')
    const apply = transferApplyCommand(settings, 'loja', 'env1', SHA)
    expect(apply).toContain('s="$HOME/.opex/environments-code/env1"')
    expect(apply).toContain('comm -23 "$s/files" "$s/files.new"')
    expect(apply).toContain('rm -f "$d/$f"')
    expect(apply).toContain('cp -a "$s/incoming/." "$d/"')
    expect(apply).toContain(`printf %s ${SHA} > "$s/commit"`)
    expect(apply).not.toContain('rm -rf "$d"')
  })
})

describe('limpeza da origem', () => {
  it('down -v, a pasta do ambiente e as pastas só do Opex daquele ambiente (nenhuma outra)', () => {
    const command = originCleanupCommand({ down: 'docker compose -p loja down --remove-orphans -v', removeFiles: removeRemoteCentralCommand(settings, 'loja', 'env1'), environmentId: 'env1' })
    expect(command.startsWith('docker compose -p loja down --remove-orphans -v; rc=$?;')).toBe(true)
    expect(command).toContain('rm -rf "$HOME/opex-envs/loja" "$HOME/.opex/environments-code/env1"')
    expect(command).toContain('"$HOME/.opex/environments-deployed/env1"')
    expect(command).not.toMatch(/rm -rf "\$HOME\/opex-envs"( |;|$)/)
    expect(command.endsWith('exit $rc')).toBe(true)
  })

  it('o passo de limpeza vem no fim, na origem e tolerante; com Manter não há passo', () => {
    const plan = { dir: '"$HOME/opex-envs/loja"', composeFiles: ['docker-compose.yml'], projectName: 'loja', services: [], filesOn: 'server' as const }
    const target = { machine: 'server' as const, context: '', builder: '' }
    const base = { settings, plan, buildOn: 'server' as const, runOn: 'server' as const, targets: { server: target, pc: { machine: 'pc' as const, context: '', builder: '' } }, buildServices: [], ports: [], healthUrl: null, skipBuild: true, pullServices: [], from: 'server' as const, down: () => 'down' }
    const origin: OriginServerPlan = { name: 'Produção', plan, target, cleanup: 'limpar' }
    const steps = executionSteps({ ...base, origin } as Parameters<typeof executionSteps>[0])
    const last = steps.at(-1)!
    expect(last).toMatchObject({ host: 'origin', tolerant: true, command: 'limpar' })
    expect(steps.filter((step) => step.host === 'origin').map((step) => step.label)).toEqual(['Derruba no Produção', 'Limpando a origem (Produção): volumes e pasta'])
    const kept = executionSteps({ ...base, origin: { ...origin, cleanup: null } } as Parameters<typeof executionSteps>[0])
    expect(kept.some((step) => step.tolerant)).toBe(false)
  })

  it('moveOrder: mesma máquina em outro servidor também é mover', () => {
    expect(moveOrder({ fromRun: 'server', toRun: 'server', ports: [] })).toBe('redeploy')
    expect(moveOrder({ fromRun: 'server', toRun: 'server', ports: [], serverChange: true })).toBe('up-first')
    expect(moveOrder({ fromRun: 'server', toRun: 'server', ports: [4100], serverChange: true })).toBe('down-first')
  })
})

describe('secretEnv do executor', () => {
  it('o valor vai na entrada padrão antes do script, lido para uma variável exportada; nunca no comando', () => {
    const wrapped = wrapCommand('git fetch', 60_000, { OPEX_GIT_TOKEN: 'ghp_x' })
    expect(wrapped.command).not.toContain('ghp_x')
    expect(wrapped.command).toContain('IFS= read -r OPEX_GIT_TOKEN || exit 125; export OPEX_GIT_TOKEN')
    expect(wrapped.command.indexOf('read -r OPEX_GIT_TOKEN')).toBeLessThan(wrapped.command.indexOf('cat > "$f"'))
    expect(wrapped.stdin).toBe('ghp_x\ngit fetch')
  })

  it('valor com quebra de linha ou nome inválido é recusado', () => {
    expect(() => wrapCommand('x', 1000, { OPEX_GIT_TOKEN: 'a\nb' })).toThrow()
    expect(() => wrapCommand('x', 1000, { 'bad-name': 'a' })).toThrow()
  })
})
