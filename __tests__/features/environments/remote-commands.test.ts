import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { archiveCommand, centralResolveCommand, composeCollisions, composeOwnersCommand, foreignComposeOwners, mountedVolumesCommand, parseMountedVolumes, originCleanupCommand, parseFullCommit, remoteCentralCloneCommand, removeEnvDirCommand, removeRemoteCentralCommand, repoUrlProblem, snapshotCommand, snapshotFailure, transferApplyCommand, transferReceiveCommand } from '@/features/environments/commands'
import { DEFAULT_ENVIRONMENTS_SETTINGS } from '@/features/environments/schemas'
import { composeVolumeDefinitions, overrideYaml } from '@/features/environments/compose-config'
import { executionSteps, moveOrder, type OriginServerPlan } from '@/features/environments/pipeline'
import { wrapCommand } from '@/features/environments/server/ssh-runner'

/** OPE-242: comandos da Central num servidor remoto (clonar, transferir, manifesto), a limpeza da origem e o `secretEnv`. */

const SHA = 'd'.repeat(40)
const settings = DEFAULT_ENVIRONMENTS_SETTINGS

describe('clonar no servidor', () => {
  it('init/remote add na primeira vez (inclusive pasta vinda de transferência), fetch com a credencial pela variável e checkout da ref', () => {
    const command = remoteCentralCloneCommand(settings, 'loja', 'https://github.com/acme/loja.git', 'main', 'env1')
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
    expect(apply).toContain('comm -z -23 "$s/files0" "$s/files0.new"')
    expect(apply).toContain('rm -f -- "$d/$f"')
    expect(apply).toContain('cp -a "$s/incoming/." "$d/"')
    expect(apply).toContain(`printf %s ${SHA} > "$s/commit"`)
    expect(apply).not.toContain('rm -rf "$d"')
  })
})

describe('projeto do Compose homônimo (F4)', () => {
  it('marca os volumes gerenciados na criação, inclusive sem ajustes de serviços, e preserva os externos', () => {
    const definitions = composeVolumeDefinitions('aviso\n{"services":{},"volumes":{"db":{},"shared":{"external":true}}}')
    const yaml = overrideYaml({ services: [], images: {}, withEnvFile: false, volumeOwner: { id: 'env1', definitions } })
    expect(yaml).toContain('volumes:\n  "db":\n    labels:\n      dev.opex.environment.id: "env1"')
    expect(yaml).not.toContain('shared')
  })
  it('imprime a pasta esperada e as dos containers de mesmo nome; só outra pasta é colisão', () => {
    const command = composeOwnersCommand({ projectName: 'loja', dir: '"$HOME/opex-envs/loja"' }, 'env1')
    expect(command).toContain("'label=com.docker.compose.project=loja'")
    expect(command).toContain('{{.Label "com.docker.compose.project.working_dir"}}')
    expect(foreignComposeOwners('@@opex-want /home/u/opex-envs/loja\n/home/u/opex-envs/loja\n')).toEqual([])
    expect(foreignComposeOwners('@@opex-want /home/u/opex-envs/loja\n/srv/loja\n/srv/loja/\n')).toEqual(['/srv/loja'])
    expect(foreignComposeOwners('@@opex-want /home/u/opex-envs/loja\n')).toEqual([])
    // Mesmo um container do ambiente não comprova a propriedade dos volumes homônimos.
    expect(command).toContain("docker volume ls -q --filter 'label=com.docker.compose.project=loja'")
    expect(foreignComposeOwners('@@opex-want /home/u/opex-envs/loja\n@@opex-volume loja_db\n')).toEqual(['volume loja_db'])
    expect(foreignComposeOwners('@@opex-want /home/u/opex-envs/loja\n/home/u/opex-envs/loja\n@@opex-volume loja_db\n')).toEqual(['volume loja_db'])
  })
})

describe('limpeza da origem', () => {
  it('down -v, a pasta do ambiente e as pastas só do Opex daquele ambiente (nenhuma outra)', () => {
    const command = originCleanupCommand({ down: 'docker compose -p loja down --remove-orphans -v', removeFiles: removeRemoteCentralCommand(settings, 'loja', 'env1'), environmentId: 'env1', dir: '"$HOME/opex-envs/loja"' })
    expect(command).toContain('{ docker compose -p loja down --remove-orphans -v; } || { rc=1;')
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

/**
 * Os comandos de verdade num `bash` com `$HOME` tempor\u00e1rio (OPE-242, revis\u00e3o F5/F9): o invent\u00e1rio do c\u00f3digo entre os
 * modos Clonar e Transferir e a limpeza da origem que n\u00e3o consegue apagar a pasta.
 */
describe('no shell', () => {
  let home: string
  const sh = (command: string, input?: Buffer) => {
    try {
      return { code: 0, output: execFileSync('bash', ['-c', command], { env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }) }
    } catch (error) {
      const failed = error as { status?: number; stdout?: string; stderr?: string }
      return { code: failed.status ?? 1, output: `${failed.stdout ?? ''}${failed.stderr ?? ''}` }
    }
  }
  const dir = () => join(home, 'opex-envs', 'loja')

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'opex-ope242-'))
    // Reposit\u00f3rio de origem: v1 tem old.txt; v2 n\u00e3o.
    const repo = join(home, 'repo')
    sh(`set -e; git init -q -b main ${repo}; cd ${repo}; echo a > a.txt; echo old > old.txt; git add .; git commit -qm v1; git branch v1; git rm -q old.txt; git commit -qm v2; git branch v2`)
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('F4: preparação de transferência abandonada não dá posse de um volume homônimo sem container', () => {
    mkdirSync(join(home, '.opex', 'environments-code', 'env1', 'incoming'), { recursive: true })
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'docker'), `#!/bin/bash
case "$1:$2" in
  ps:-a) exit 0 ;;
  volume:ls) printf 'loja_db\nloja_cache\n' ;;
  volume:inspect)
    [[ "$3" = --format && "$4" = *dev.opex.environment.id* ]] || exit 1
    if [[ "$5" = loja_cache ]]; then echo 'env1|2026-01-01T00:00:00Z'; else echo 'env2|2026-01-01T00:00:00Z'; fi ;;
  *) exit 1 ;;
esac`, { mode: 0o755 })
    const command = composeOwnersCommand({ projectName: 'loja', dir: '"$HOME/opex-envs/loja"' }, 'env1')
    const result = sh(`PATH=${bin}:$PATH; ${command}`)
    expect(result.code).toBe(0)
    expect(foreignComposeOwners(result.output)).toEqual(['volume loja_db'])
    // O volume de outro ambiente não vira do ambiente nem com o mesmo nome registrado.
    expect(foreignComposeOwners(result.output, [{ name: 'loja_db', createdAt: '2026-01-01T00:00:00Z' }])).toEqual(['volume loja_db'])
  })

  it('F10: ida com "Manter" registra o volume legado montado pelo ambiente; na volta ele é reconhecido (e só ele)', () => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    // Origem: o container do ambiente (c1, a pasta dele) monta loja_db, sem o label do Opex (de antes da OPE-242); c2 é de
    // outra pasta com o mesmo nome de projeto e não conta.
    writeFileSync(join(bin, 'docker'), `#!/bin/bash
case "$1" in
  ps)
    if [[ "$3" = -q ]]; then printf 'c1\\nc2\\n'; else printf '%s\\n' "$HOME/opex-envs/loja"; fi ;;
  inspect)
    if [[ "$3" = *working_dir* ]]; then if [[ "$4" = c1 ]]; then echo "$HOME/opex-envs/loja"; else echo /srv/loja; fi
    elif [[ "$4" = c1 ]]; then printf 'loja_db\\n'; else printf 'alheio_db\\n'; fi ;;
  volume)
    case "$2" in
      ls) printf 'loja_db\\nloja_novo\\n' ;;
      inspect)
        if [[ "$4" = *dev.opex.environment.id* ]]; then
          if [[ "$5" = loja_db ]]; then echo '|2025-01-01T00:00:00Z'; else echo '|2027-01-01T00:00:00Z'; fi
        else echo 2025-01-01T00:00:00Z; fi ;;
    esac ;;
  *) exit 1 ;;
esac`, { mode: 0o755 })
    const plan = { projectName: 'loja', dir: '"$HOME/opex-envs/loja"' }
    const mounted = sh(`PATH=${bin}:$PATH; ${mountedVolumesCommand(plan, { machine: 'server', context: '' })}`)
    expect(mounted.code).toBe(0)
    const known = parseMountedVolumes(mounted.output)
    expect(known).toEqual([{ name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }])
    // A volta: loja_db é o mesmo volume (mesmo nome e criação); loja_novo não foi registrado.
    const owners = sh(`PATH=${bin}:$PATH; ${composeOwnersCommand(plan, 'env1')}`)
    expect(owners.code).toBe(0)
    expect(foreignComposeOwners(owners.output, known)).toEqual(['volume loja_novo'])
    // Sem registro, a idade não prova nada (F13): os dois ficam como volumes sem dono, que só o vínculo do dono resolve.
    expect(foreignComposeOwners(owners.output)).toEqual(['volume loja_db', 'volume loja_novo'])
    expect(composeCollisions(owners.output)).toEqual({ dirs: [], labeled: [], unclaimed: [{ name: 'loja_db', createdAt: '2025-01-01T00:00:00Z' }, { name: 'loja_novo', createdAt: '2027-01-01T00:00:00Z' }] })
    // Recriado por outro projeto depois (outra criação): não vale.
    expect(foreignComposeOwners(owners.output, [{ name: 'loja_db', createdAt: '2024-01-01T00:00:00Z' }])).toEqual(['volume loja_db', 'volume loja_novo'])
  })

  it('F10: o Docker da origem falhando ao listar os volumes: saída não zero', () => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    expect(sh(`PATH=${bin}:$PATH; ${mountedVolumesCommand({ projectName: 'loja', dir: '"$HOME/opex-envs/loja"' }, { machine: 'server', context: '' })}`).code).not.toBe(0)
  })

  const clone = (ref: string) => sh(remoteCentralCloneCommand(settings, 'loja', join(home, 'repo'), ref, 'env1'))
  const transfer = (ref: string) => {
    const archive = execFileSync('git', ['-C', join(home, 'repo'), 'archive', '--format=tar.gz', ref])
    expect(sh(transferReceiveCommand('env1'), archive).code).toBe(0)
    const sha = execFileSync('git', ['-C', join(home, 'repo'), 'rev-parse', ref], { encoding: 'utf8' }).trim()
    return sh(transferApplyCommand(settings, 'loja', 'env1', sha))
  }

  it('F5: Clonar e depois Transferir uma ref sem o arquivo: ele sai da pasta (e o gerado pelo Opex fica)', () => {
    expect(clone('v1').code).toBe(0)
    expect(existsSync(join(dir(), 'old.txt'))).toBe(true)
    writeFileSync(join(dir(), '.env.opex'), 'X=1')
    expect(transfer('v2').code).toBe(0)
    expect(existsSync(join(dir(), 'old.txt'))).toBe(false)
    expect(existsSync(join(dir(), 'a.txt'))).toBe(true)
    expect(existsSync(join(dir(), '.env.opex'))).toBe(true)
    expect(existsSync(join(dir(), '.git'))).toBe(false)
  })

  it('F5: Transferir e depois Clonar uma ref sem o arquivo: ele tamb\u00e9m sai', () => {
    expect(transfer('v1').code).toBe(0)
    expect(existsSync(join(dir(), 'old.txt'))).toBe(true)
    expect(clone('v2').code).toBe(0)
    expect(existsSync(join(dir(), 'old.txt'))).toBe(false)
    expect(readFileSync(join(home, '.opex', 'environments-code', 'env1', 'files0'), 'utf8')).toBe('a.txt\0')
  })

  it('F5 (rodada 2): nomes com aspas e quebra de linha saem da pasta ao trocar de modo (inventário por NUL)', () => {
    const repo = join(home, 'repo')
    const odd = ['com "aspas".txt', 'quebra\nde linha.txt', 'acento ção.txt']
    for (const name of odd) writeFileSync(join(repo, name), 'x')
    sh(`set -e; cd ${repo}; git checkout -q v2; git add -A; git commit -qm v3; git branch v3; git rm -q -- *.txt; echo a > a.txt; git add a.txt; git commit -qm v4; git branch v4`)
    expect(clone('v3').code).toBe(0)
    for (const name of odd) expect(existsSync(join(dir(), name))).toBe(true)
    expect(transfer('v4').code).toBe(0)
    for (const name of odd) expect(existsSync(join(dir(), name))).toBe(false)
    expect(existsSync(join(dir(), 'a.txt'))).toBe(true)
    // E no sentido contrário: Transferir v3, Clonar v4.
    rmSync(join(home, 'opex-envs'), { recursive: true, force: true })
    rmSync(join(home, '.opex'), { recursive: true, force: true })
    expect(transfer('v3').code).toBe(0)
    for (const name of odd) expect(existsSync(join(dir(), name))).toBe(true)
    expect(clone('v4').code).toBe(0)
    for (const name of odd) expect(existsSync(join(dir(), name))).toBe(false)
  })

  it('F9: a pasta n\u00e3o sai com o down ok: falha, diz o que ficou e guarda as pastas do Opex para repetir', () => {
    mkdirSync(dir(), { recursive: true })
    mkdirSync(join(home, '.opex', 'environments-code', 'env1'), { recursive: true })
    mkdirSync(join(home, '.opex', 'environments-deployed', 'env1'), { recursive: true })
    // A remo\u00e7\u00e3o "passa" sem apagar (como o worktree com `|| rm -rf ...; true`) ou falha de vez.
    for (const removeFiles of ['true', 'false']) {
      const result = sh(originCleanupCommand({ down: 'true', removeFiles, environmentId: 'env1', dir: '"$HOME/opex-envs/loja"' }))
      expect(result.code).not.toBe(0)
      expect(result.output).toContain('Ficou na origem: a pasta do ambiente')
      expect(existsSync(join(home, '.opex', 'environments-code', 'env1'))).toBe(true)
      expect(existsSync(join(home, '.opex', 'environments-deployed', 'env1'))).toBe(true)
    }
    const ok = sh(originCleanupCommand({ down: 'true', removeFiles: removeEnvDirCommand(settings, 'loja'), environmentId: 'env1', dir: '"$HOME/opex-envs/loja"' }))
    expect(ok.code).toBe(0)
    expect(existsSync(dir())).toBe(false)
    expect(existsSync(join(home, '.opex', 'environments-code', 'env1'))).toBe(false)
  })

  it('F10: o docker ps falha (daemon parado ou sem acesso ao socket): o snapshot marca a falha com o motivo', () => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\nif [ "$1" = ps ]; then echo "permission denied while trying to connect to the Docker daemon socket" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 })
    const failed = sh(`PATH=${bin}:$PATH; ${snapshotCommand('server', '')}`)
    expect(failed.code).toBe(0)
    expect(snapshotFailure(failed.output)).toContain('permission denied')
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    expect(snapshotFailure(sh(`PATH=${bin}:$PATH; ${snapshotCommand('server', '')}`).output)).toBeNull()
  })

  it('F9: o down -v falha: sai com falha e diz que os containers e os volumes ficaram', () => {
    const result = sh(originCleanupCommand({ down: 'false', removeFiles: 'true', environmentId: 'env1' }))
    expect(result.code).not.toBe(0)
    expect(result.output).toContain('os containers e os volumes do projeto')
  })
})
