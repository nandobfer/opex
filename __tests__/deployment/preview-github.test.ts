import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const mocks = vi.hoisted(() => ({ exec: vi.fn(), busy: false }))
vi.mock('node:child_process', () => ({ execFileSync: mocks.exec }))
vi.mock('node:net', () => ({ createServer: () => {
  let fail: () => void
  const server = { once: (_event: string, cb: () => void) => { fail = cb; return server }, listen: (_port: number, _host: string, cb: () => void) => { if (mocks.busy) fail(); else cb() }, close: (cb: () => void) => cb() }
  return server
} }))
import { runPreview, validateState, validateManifest, type PreviewState } from '../../scripts/preview-github'

let dir: string
let statePath: string
let state: PreviewState
let conclusion = 'success'
const sha = 'a'.repeat(40)

beforeEach(() => {
  vi.clearAllMocks()
  dir = mkdtempSync(join(tmpdir(), 'opex-preview-test-'))
  statePath = join(dir, 'state.json')
  state = { attempt: 'one', currentPath: join(dir, 'current'), active: true, repo: 'org/app', branch: 'feat/task', worktreePath: dir, composeProject: 'app-task', composeFile: 'docker-compose.yml', service: 'app', portEnvVar: 'PORT', port: 4010, min: 4001, max: 4098, workflow: 'preview.yml', timeoutMinutes: 20, healthPath: '/', previewHost: 'localhost', backupPath: join(dir, 'backup') }
  writeFileSync(state.currentPath, 'one')
  writeFileSync(statePath, JSON.stringify(state))
  writeFileSync(state.backupPath, 'backup')
  conclusion = 'success'
  mocks.busy = false
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200 })))
  mocks.exec.mockImplementation((name: string, args: string[]) => {
    if (name === 'git') {
      if (args[0] === 'status') return ''
      if (args[0] === 'rev-parse') return sha
      if (args[0] === 'branch') return state.branch
      return ''
    }
    if (name === 'gh') {
      if (args[0] === 'repo') return state.repo
      if (args[0] === 'api') return args[1]?.includes('/jobs')?'success':'main'
      if (args[1] === 'list') return JSON.stringify([{ databaseId: 9, displayTitle: 'preview-one' }])
      if (args[1] === 'view') return JSON.stringify({ status: 'completed', conclusion })
      if (args[1] === 'download') {
        const target = args[args.indexOf('--dir') + 1]
        const archive = Buffer.from('image')
        writeFileSync(join(target, 'image.tar.gz'), archive)
        writeFileSync(join(target, 'manifest.json'), JSON.stringify({ attempt: 'one', sha, image: 'opex-preview:one', checksum: createHash('sha256').update(archive).digest('hex') }))
      }
      return ''
    }
    if (args[0] === 'image') return 'image-id'
    if (args[0] === 'inspect') return 'image-id'
    if (args.includes('ps')) return mocks.busy ? '' : 'container'
    return ''
  })
})
afterEach(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }) })

describe('prévia remota', () => {
  it.each(['falha','expirado','ausente','expirou durante o download','disponível','recusa','rede','ausente após reexecução'])('sem image_only recupera somente a imagem: %s',async(caso)=>{
    writeFileSync(state.currentPath,'two')
    writeFileSync(statePath,JSON.stringify({...state,attempt:'two'}))
    const base=mocks.exec.getMockImplementation()!
    let retried=false
    let downloads=0
    mocks.exec.mockImplementation((name:string,args:string[])=>{
      if(args[1]==='repos/org/app/actions/runs/9')return JSON.stringify({event:'workflow_dispatch',path:'.github/workflows/preview.yml',display_title:'preview-one'})
      if(args[1]==='repos/org/app/actions/jobs/17/rerun'){
        if(caso==='recusa') throw Object.assign(new Error('erro'),{stderr:'gh: indisponível (HTTP 403)'})
        retried=true;return ''
      }
      if(args[1]?.includes('/jobs?'))return JSON.stringify({jobs:[{id:16,name:'Vitest',conclusion:'success'},{id:retried?18:17,name:'Build e artefato',conclusion:!retried&&caso==='falha'?'failure':'success'}]})
      if(args[1]?.includes('/runs/9/artifacts?name=preview-one')){
        const missing=caso==='ausente após reexecução'||(!retried&&caso==='ausente')
        const expired=!retried && (caso==='expirado'||caso==='recusa'||(caso==='expirou durante o download'&&downloads>0))
        return JSON.stringify({artifacts:missing?[]:[{name:'preview-one',expired}]})
      }
      if(args[1]==='download'){
        downloads++
        if(caso==='rede'||(!retried&&caso==='expirou durante o download'))throw new Error('falha de download')
        expect(retried).toBe(caso!=='disponível')
      }
      return base(name,args)
    })
    const result=runPreview(statePath,'two',`recover:9:one:${sha}`)
    if(caso==='recusa')await expect(result).rejects.toThrow(/HTTP 403.*outro commit/)
    else if(caso==='rede')await expect(result).rejects.toThrow('falha de download')
    else if(caso==='ausente após reexecução')await expect(result).rejects.toThrow('ausente ou expirado após a reexecução')
    else {
      await result
      expect(JSON.parse(readFileSync(statePath,'utf8'))).toMatchObject({attempt:'two',runId:9,published:true})
    }
    expect(mocks.exec.mock.calls.filter(([,args])=>args.includes('POST')).map(([,args])=>args[1])).toEqual(['disponível','rede'].includes(caso)?[]:['repos/org/app/actions/jobs/17/rerun'])
    expect(mocks.exec).not.toHaveBeenCalledWith('gh',expect.arrayContaining(['workflow','run']),expect.anything())
  })
  it('espera o CI quando a imagem falha antes do TypeScript',async()=>{
    const original=mocks.exec.getMockImplementation()!
    let reads=0
    mocks.exec.mockImplementation((name:string,args:string[],options:unknown)=>{
      if(name==='gh' && args[0]==='run' && args[1]==='view') return JSON.stringify({status:++reads===1?'in_progress':'completed',conclusion:'failure'})
      if(name==='gh' && args[1]?.includes('/jobs')) return 'failure'
      return original(name,args,options)
    })
    vi.useFakeTimers({toFake:['setTimeout']})
    try {
      await Promise.all([expect(runPreview(statePath,'one','integrated')).rejects.toThrow('Falha no job da imagem (failure)'),vi.advanceTimersByTimeAsync(10000)])
      expect(reads).toBe(2)
    } finally { vi.useRealTimers() }
  })
  it('recupera o disparo sem confirmação e não repete ao retomar', async () => {
    const original = mocks.exec.getMockImplementation()!
    mocks.exec.mockImplementation((name: string, args: string[], options: unknown) => {
      if (name === 'gh' && args[0] === 'workflow') throw new Error('timeout')
      return original(name, args, options)
    })
    await runPreview(statePath, 'one', 'integrated')
    expect(JSON.parse(readFileSync(statePath, 'utf8'))).toMatchObject({ dispatched: true, runId: 9, published: true })
    writeFileSync(statePath, JSON.stringify({ ...state, sha, dispatched: true }))
    await runPreview(statePath, 'one', 'integrated')
    expect(mocks.exec.mock.calls.filter(([name, args]) => name === 'gh' && args[0] === 'workflow')).toHaveLength(1)
  })
  it('publica a imagem validada mesmo com falha da suíte integrada',async()=>{
    conclusion='failure'
    await runPreview(statePath,'one','integrated')
    expect(JSON.parse(readFileSync(statePath,'utf8')).published).toBe(true)
  })
  it('reconstrói só a imagem quando o commit já foi verificado',async()=>{
    await runPreview(statePath,'one','image')
    expect(mocks.exec).toHaveBeenCalledWith('gh',expect.arrayContaining(['image_only=true']),expect.anything())
  })
  it('testa/builda via dispatch e publica somente a imagem validada na porta reservada', async () => {
    await runPreview(statePath, 'one')
    const saved = JSON.parse(readFileSync(statePath, 'utf8'))
    expect(saved).toMatchObject({ sha, runId: 9, published: true })
    expect(mocks.exec).toHaveBeenCalledWith('gh', expect.arrayContaining(['workflow', 'run', 'preview.yml', '--ref', 'main']), expect.anything())
    const up = mocks.exec.mock.calls.find(([name]) => name === 'flock')!
    expect(JSON.parse(up[1].at(-1))).toEqual(expect.arrayContaining(['--no-build', '--pull', 'never']))
    expect(up[2].env.PORT).toBe('4010')
    // Marcação de prévia (OPE-147): o container sabe que é uma prévia e o endereço da prévia.
    expect(up[2].env.OPEX_PREVIEW).toBe('1')
    expect(up[2].env.OPEX_PREVIEW_URL).toBe('http://localhost:4010')
  })

  it('OPE-245: download e docker load do artefato (~120 MB) têm limite acima de 120 s, sem matar a transferência', async () => {
    await runPreview(statePath, 'one')
    const download = mocks.exec.mock.calls.find(([name, args]) => name === 'gh' && (args as string[]).includes('download'))!
    const load = mocks.exec.mock.calls.find(([name, args]) => name === 'docker' && (args as string[]).includes('load'))!
    expect(download[2].timeout).toBeGreaterThanOrEqual(10 * 60_000)
    expect(load[2].timeout).toBeGreaterThanOrEqual(10 * 60_000)
  })

  it('testes falhando impedem download e publicação', async () => {
    conclusion = 'failure'
    await expect(runPreview(statePath, 'one')).rejects.toThrow('Testes/build remoto falharam')
    expect(mocks.exec.mock.calls.some(([name, args]) => args.includes('download') || name === 'flock')).toBe(false)
  })

  it('porta ocupada por outro processo impede publicação', async () => {
    mocks.busy = true
    await expect(runPreview(statePath, 'one')).rejects.toThrow('Porta reservada ocupada')
    expect(mocks.exec.mock.calls.some(([name]) => name === 'flock')).toBe(false)
  })

  it('estado invalidado não dispara workflow', async () => {
    writeFileSync(statePath, JSON.stringify({ ...state, active: false }))
    await expect(runPreview(statePath, 'one')).rejects.toThrow('cancelada')
    expect(mocks.exec).not.toHaveBeenCalled()
  })

  it('estado da tentativa apagado no meio da execução: falha com mensagem clara, sem publicar', async () => {
    mocks.exec.mockImplementation((name: string, args: string[]) => {
      if (name === 'git') {
        if (args[0] === 'status') return ''
        if (args[0] === 'rev-parse') return sha
        if (args[0] === 'branch') return state.branch
        return ''
      }
      if (name === 'gh' && args[0] === 'repo') return state.repo
      if (name === 'gh' && args[0] === 'api') return 'main'
      // A reserva some enquanto o workflow roda (o app invalidou a tentativa).
      if (name === 'gh' && args[1] === 'view') {
        rmSync(statePath, { force: true })
        return JSON.stringify({ status: 'completed', conclusion: 'success' })
      }
      if (name === 'gh' && args[1] === 'list') return JSON.stringify([{ databaseId: 9, displayTitle: 'preview-one' }])
      if (name === 'gh' && args[1] === 'download') {
        const target = args[args.indexOf('--dir') + 1]
        const archive = Buffer.from('image')
        writeFileSync(join(target, 'image.tar.gz'), archive)
        writeFileSync(join(target, 'manifest.json'), JSON.stringify({ attempt: 'one', sha, image: 'opex-preview:one', checksum: createHash('sha256').update(archive).digest('hex') }))
        return ''
      }
      return ''
    })
    await expect(runPreview(statePath, 'one')).rejects.toThrow('Tentativa cancelada ou substituída')
    expect(mocks.exec.mock.calls.some(([name, args]) => name === 'docker' && (args as string[]).includes('load'))).toBe(false)
  })

  it('tentativa substituída não publica nem sobrescreve a nova reserva', async () => {
    writeFileSync(state.currentPath, 'new-attempt')
    await expect(runPreview(statePath, 'one')).rejects.toThrow('substituída')
    expect(mocks.exec).not.toHaveBeenCalled()
    expect(readFileSync(state.currentPath, 'utf8')).toBe('new-attempt')
  })

  it('backup vazio impede publicação mesmo com build aprovado', async () => {
    writeFileSync(state.backupPath, '')
    await expect(runPreview(statePath, 'one')).rejects.toThrow('Backup MongoDB')
    expect(mocks.exec.mock.calls.some(([name]) => name === 'flock')).toBe(false)
  })

  it('backup desligado na central publica sem o arquivo de dump (OPE-72)', async () => {
    writeFileSync(state.backupPath, '')
    writeFileSync(statePath, JSON.stringify({ ...state, dumpRequired: false }))
    await runPreview(statePath, 'one')
    expect(JSON.parse(readFileSync(statePath, 'utf8')).published).toBe(true)
  })

  it('reconexão reutiliza o run registrado, sem novo push/dispatch', async () => {
    writeFileSync(statePath, JSON.stringify({ ...state, sha, runId: 9 }))
    await runPreview(statePath, 'one')
    expect(mocks.exec.mock.calls.some(([, args]) => args.includes('push') || args.includes('workflow'))).toBe(false)
  })

  it('rejeita porta fora da janela, outro SHA e checksum adulterado', () => {
    expect(() => validateState({ ...state, port: 7000 }, 'one')).toThrow('faixa')
    const manifest = { attempt: 'one', sha: 'b'.repeat(40), image: 'opex-preview:one', checksum: 'valid' }
    expect(() => validateManifest(manifest, { ...state, sha }, 'valid')).toThrow('Artefato')
    expect(() => validateManifest({ ...manifest, sha }, { ...state, sha }, 'bad')).toThrow('checksum')
  })
})
