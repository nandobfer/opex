import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { createFakeCollection } from '../../helpers/fake-collection'

/**
 * Arquivos de referência do bootstrap (OPE-231): envio em duas fases ao Storage S3, vínculo ao bootstrap
 * no envio da etapa 1 e o link pré-assinado que vai nas instruções do agente. Decisões do dono
 * (30/11/2026, plano v1): qualquer tipo (D1), sem teto de quantidade (D2), entrega por link do S3 (D3).
 */

const mocks = vi.hoisted(() => ({
    store: null as unknown,
    recordAudit: vi.fn<(input: unknown) => Promise<void>>(async () => {}),
    head: { contentLength: 1024 as number | undefined, contentType: 'application/pdf' as string | undefined },
    headFails: null as null | 'not_found',
    deleted: [] as string[],
    linkFails: false,
    links: 0,
    bootstraps: new Set<string>(),
    afterExists: null as null | (() => Promise<void>),
    object: null as null | { body: ReadableStream<Uint8Array>; contentLength: number; contentRange?: string; acceptRanges?: string },
    objectError: null as null | 'not_found' | 'unavailable',
    objectCalls: [] as { key: string; options: unknown }[],
}))

vi.mock('@/lib/db', () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { CRIAR: 'CRIAR', EXCLUIR: 'EXCLUIR', ATUALIZAR: 'ATUALIZAR' } }))
vi.mock('@/lib/logger', () => ({ loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/storage/s3', () => ({
    getUploadUrl: vi.fn(async (key: string) => `https://s3.local/put/${key}`),
    getFileUrl: vi.fn(async (key: string) => {
        if (mocks.linkFails) throw new Error('storage fora do ar')
        mocks.links += 1
        return `https://s3.local/get/${key}?sig=${mocks.links}`
    }),
    getFileObject: vi.fn(async (key: string, options: unknown) => {
        mocks.objectCalls.push({ key, options })
        if (mocks.objectError) throw new Error(mocks.objectError)
        return { contentType: 'application/pdf', lastModified: undefined, etag: undefined, contentRange: undefined, acceptRanges: undefined, ...mocks.object }
    }),
    headFile: vi.fn(async () => {
        if (mocks.headFails) throw Object.assign(new Error('NotFound'), { name: 'NotFound' })
        return mocks.head
    }),
    copyFile: vi.fn(async () => {}),
    deleteFile: vi.fn(async (key: string) => {
        mocks.deleted.push(key)
    }),
    storageErrorInfo: () => ({ kind: mocks.objectError ?? mocks.headFails ?? 'unavailable', httpStatus: 404, code: 'NotFound' }),
}))
vi.mock('@/features/project-bootstrap/server/models', () => ({
    get ProjectBootstrapFile() {
        return mocks.store
    },
    ProjectBootstrap: {
        exists: async (filter: { _id: string }) => {
            const found = mocks.bootstraps.has(String(filter._id)) ? { _id: filter._id } : null
            // O que acontece logo depois de a reconciliação observar (ex.: o envio suspenso cria o bootstrap agora).
            await mocks.afterExists?.()
            return found
        },
    },
}))

import { bootstrapFileContent, claimBootstrapFiles, commitBootstrapFiles, reconcileOrphanBootstrapFiles, cleanupPendingBootstrapFiles, completeBootstrapFile, deletePendingBootstrapFile, loadClaimableBootstrapFiles, referenceFilesForAgent, releaseBootstrapFiles, reserveBootstrapFile } from '@/features/project-bootstrap/server/files'
import { BOOTSTRAP_FILES_LIMITS } from '@/features/project-bootstrap/files'
import { checkFiles } from '@/hooks/useChatUploads'

type Row = Record<string, unknown>
const rows = () => (mocks.store as ReturnType<typeof createFakeCollection>).docs as unknown as Row[]

/** Arquivo já confirmado (pronto), opcionalmente com dono. */
function readyFile(name: string, extra: Row = {}): string {
    const _id = new Types.ObjectId()
    ;(mocks.store as ReturnType<typeof createFakeCollection>).insert({ _id, bootstrapId: null, claimedAt: null, name, mediaType: 'application/pdf', size: 2048, key: `project-bootstrap/files/${_id}/${name}`, uploadKey: null, ready: true, ...extra })
    return _id.toString()
}

beforeEach(() => {
    mocks.store = createFakeCollection()
    mocks.head = { contentLength: 1024, contentType: 'application/pdf' }
    mocks.headFails = null
    mocks.deleted = []
    mocks.linkFails = false
    mocks.links = 0
    mocks.bootstraps = new Set()
    mocks.afterExists = null
    mocks.object = null
    mocks.objectError = null
    mocks.objectCalls = []
    vi.clearAllMocks()
})

describe('envio em duas fases', () => {
    it('D1: aceita qualquer tipo e recusa acima de 100 MB com mensagem clara', async () => {
        const reservation = await reserveBootstrapFile({ name: 'instalador.exe', size: 5000, mediaType: 'application/x-msdownload' })
        expect(reservation.url).toContain('project-bootstrap/tmp/')
        await expect(reserveBootstrapFile({ name: 'video.mp4', size: 101 * 1024 * 1024, mediaType: 'video/mp4' })).rejects.toMatchObject({ status: 413, code: 'BOOTSTRAP_FILE_TOO_LARGE', message: expect.stringContaining('"video.mp4"') })
    })

    it('D2: não há teto de quantidade (reservas e fila da tela)', async () => {
        for (let index = 0; index < 150; index++) await reserveBootstrapFile({ name: `ref-${index}.md`, size: 10, mediaType: 'text/markdown' })
        expect(rows()).toHaveLength(150)
        const files = Array.from({ length: 150 }, (_, index) => ({ name: `f${index}`, size: 10 }) as File)
        expect(checkFiles(files, 300, BOOTSTRAP_FILES_LIMITS)).toMatchObject({ overflow: 0, tooLarge: [] })
        expect(checkFiles(files, 300, BOOTSTRAP_FILES_LIMITS).accepted).toHaveLength(150)
    })

    it('confirma, audita só nome, tamanho e tipo; arquivo vazio não fica pronto', async () => {
        const { id } = await reserveBootstrapFile({ name: 'manual-da-marca.pdf', size: 1024, mediaType: 'application/pdf' })
        const dto = await completeBootstrapFile(id, 'local')
        expect(dto).toMatchObject({ id, name: 'manual-da-marca.pdf', kind: 'pdf', url: `/api/project-bootstraps/files/${id}` })
        expect(mocks.recordAudit).toHaveBeenCalledWith({ userId: 'local', entidade: 'ArquivoBootstrapProjeto', entidadeId: id, acao: 'CRIAR', depois: { nome: 'manual-da-marca.pdf', tamanho: 1024, tipo: 'application/pdf' } })
        mocks.head = { contentLength: 0, contentType: undefined }
        const empty = await reserveBootstrapFile({ name: 'vazio.txt', size: 1, mediaType: 'text/plain' })
        await expect(completeBootstrapFile(empty.id, 'local')).rejects.toMatchObject({ status: 400, code: 'BOOTSTRAP_FILE_EMPTY' })
        expect(rows().find((row) => String(row._id) === empty.id)?.ready).toBe(false)
        mocks.headFails = 'not_found'
        await expect(completeBootstrapFile(empty.id, 'local')).rejects.toMatchObject({ status: 400, code: 'BOOTSTRAP_FILE_NOT_UPLOADED' })
    })

    it('remover antes do envio apaga e audita a remoção; depois de vinculado, 409', async () => {
        const pending = readyFile('rascunho.md')
        await deletePendingBootstrapFile(pending, 'local')
        expect(rows()).toHaveLength(0)
        expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ acao: 'EXCLUIR', antes: { nome: 'rascunho.md', tamanho: 2048 } }))
        const sent = readyFile('enviado.md', { bootstrapId: 'b'.repeat(24) })
        await expect(deletePendingBootstrapFile(sent, 'local')).rejects.toMatchObject({ status: 409, code: 'BOOTSTRAP_FILE_SENT' })
    })
})

describe('vínculo ao bootstrap', () => {
    it('limpa reservas antigas sem tocar nas referências já vinculadas', async () => {
        const now = new Date()
        const createdAt = new Date(now.getTime() - 25 * 60 * 60 * 1000)
        const stale = readyFile('rascunho.pdf', { createdAt })
        const bound = readyFile('manual.pdf', { createdAt, bootstrapId: 'b'.repeat(24) })
        expect(await cleanupPendingBootstrapFiles(now)).toEqual({ removed: 1, failed: 0 })
        expect(rows().map((row) => String(row._id))).toEqual([bound])
        expect(mocks.deleted).toEqual([`project-bootstrap/files/${stale}/rascunho.pdf`])
    })

    it('só aceita arquivos confirmados e sem dono', async () => {
        const free = readyFile('a.pdf')
        const notReady = readyFile('b.pdf', { ready: false })
        const owned = readyFile('c.pdf', { bootstrapId: 'b'.repeat(24) })
        expect(await loadClaimableBootstrapFiles([free])).toEqual([{ id: free, name: 'a.pdf', mediaType: 'application/pdf', size: 2048 }])
        await expect(loadClaimableBootstrapFiles([free, notReady])).rejects.toMatchObject({ status: 400, code: 'BOOTSTRAP_FILE_NOT_FOUND' })
        await expect(loadClaimableBootstrapFiles([owned])).rejects.toMatchObject({ status: 400 })
        expect(await loadClaimableBootstrapFiles([])).toEqual([])
    })

    it('vincula; se algum foi levado no meio do caminho, desfaz e recusa (409); release volta para sem dono', async () => {
        const a = readyFile('a.pdf')
        const b = readyFile('b.pdf')
        const files = await loadClaimableBootstrapFiles([a, b])
        await claimBootstrapFiles(files, 'x'.repeat(24))
        expect(rows().every((row) => row.bootstrapId === 'x'.repeat(24))).toBe(true)
        await releaseBootstrapFiles('x'.repeat(24))
        expect(rows().every((row) => row.bootstrapId === null)).toBe(true)
        // Corrida: outro envio levou o `b` depois da conferência.
        rows().find((row) => String(row._id) === b)!.bootstrapId = 'y'.repeat(24)
        await expect(claimBootstrapFiles(files, 'z'.repeat(24))).rejects.toMatchObject({ status: 409, code: 'BOOTSTRAP_FILE_CONFLICT' })
        expect(rows().find((row) => String(row._id) === a)!.bootstrapId).toBeNull()
    })
})

describe('entrega ao agente (D3)', () => {
    it('cada arquivo ganha um link novo e um caminho fora do repositório, sem colisão de nomes', async () => {
        const bootstrapId = 'f'.repeat(24)
        const a = readyFile('logo final.png', { bootstrapId, mediaType: 'image/png' })
        const b = readyFile('logo final.png', { bootstrapId, mediaType: 'image/png' })
        const refs = [a, b].map((id) => ({ id, name: 'logo final.png', mediaType: 'image/png', size: 2048 }))
        const first = await referenceFilesForAgent(bootstrapId, refs)
        expect(first.downloadDir).toBe(`/tmp/opex-bootstrap/${bootstrapId}`)
        expect(first.entries.map((entry) => entry.path)).toEqual([`/tmp/opex-bootstrap/${bootstrapId}/01-logo-final.png`, `/tmp/opex-bootstrap/${bootstrapId}/02-logo-final.png`])
        expect(first.entries[0]).toMatchObject({ kind: 'image', url: expect.stringContaining('sig=1') })
        const second = await referenceFilesForAgent(bootstrapId, refs)
        expect(second.entries[0]!.url).toContain('sig=3')
    })

    it('falha fechada: sem o link de algum arquivo, lança (o agente precisa de todos)', async () => {
        const bootstrapId = 'f'.repeat(24)
        const a = readyFile('a.pdf', { bootstrapId })
        mocks.linkFails = true
        await expect(referenceFilesForAgent(bootstrapId, [{ id: a, name: 'a.pdf', mediaType: 'application/pdf', size: 2048 }])).rejects.toMatchObject({ status: 502, code: 'BOOTSTRAP_FILE_LINK_FAILED' })
        expect(await referenceFilesForAgent(bootstrapId, [])).toEqual({ entries: [], downloadDir: `/tmp/opex-bootstrap/${bootstrapId}` })
    })
})

describe('envio interrompido entre o vínculo e a criação do bootstrap (F1)', () => {
    const lost = '9'.repeat(24)
    const old = () => new Date(Date.now() - 11 * 60 * 1000)

    it('a limpeza libera o vínculo vencido sem bootstrap; os arquivos voltam a ser usáveis e removíveis', async () => {
        // O envio vincula e o processo cai antes do `ProjectBootstrap.create` (nenhum bootstrap com esse id).
        const a = readyFile('a.pdf')
        await claimBootstrapFiles(await loadClaimableBootstrapFiles([a]), lost)
        await expect(deletePendingBootstrapFile(a, 'local')).rejects.toMatchObject({ status: 409 })
        rows().find((row) => String(row._id) === a)!.claimedAt = old()
        const live = readyFile('b.pdf', { bootstrapId: 'c'.repeat(24), claimedAt: old() })
        mocks.bootstraps.add('c'.repeat(24))
        await cleanupPendingBootstrapFiles()
        expect(rows().find((row) => String(row._id) === a)).toMatchObject({ bootstrapId: null, claimedAt: null })
        expect(rows().find((row) => String(row._id) === live)!.bootstrapId).toBe('c'.repeat(24))
        expect(await loadClaimableBootstrapFiles([a])).toHaveLength(1)
        await deletePendingBootstrapFile(a, 'local')
        expect(rows().some((row) => String(row._id) === a)).toBe(false)
    })

    it('órfão antigo (mais de 24 h) é liberado e apagado na mesma limpeza', async () => {
        const createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000)
        const orphan = readyFile('velho.pdf', { bootstrapId: lost, claimedAt: old(), createdAt })
        expect(await cleanupPendingBootstrapFiles()).toEqual({ removed: 1, failed: 0 })
        expect(rows().some((row) => String(row._id) === orphan)).toBe(false)
    })

    it('reenviar com o mesmo arquivo depois do lease reaproveita o órfão; dentro do lease, o vínculo é respeitado', async () => {
        const recent = readyFile('recente.pdf', { bootstrapId: lost, claimedAt: new Date() })
        await expect(loadClaimableBootstrapFiles([recent])).rejects.toMatchObject({ status: 400 })
        rows().find((row) => String(row._id) === recent)!.claimedAt = old()
        expect(await loadClaimableBootstrapFiles([recent])).toEqual([{ id: recent, name: 'recente.pdf', mediaType: 'application/pdf', size: 2048 }])
    })
})

describe('download do arquivo (F2)', () => {
    const body = () => new ReadableStream<Uint8Array>({ start: (controller) => (controller.enqueue(new TextEncoder().encode('conteúdo do manual')), controller.close()) })

    it('arquivo inteiro: 200, sempre como anexo, com tamanho e o corpo do storage', async () => {
        const id = readyFile('manual da marca.pdf')
        mocks.object = { body: body(), contentLength: 19 }
        const response = await bootstrapFileContent(id)
        expect(response.status).toBe(200)
        expect(mocks.objectCalls).toEqual([{ key: `project-bootstrap/files/${id}/manual da marca.pdf`, options: {} }])
        expect(response.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('manual da marca.pdf')}`)
        expect(response.headers.get('content-type')).toBe('application/octet-stream')
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        expect(response.headers.get('content-length')).toBe('19')
        expect(response.headers.get('accept-ranges')).toBe('bytes')
        expect(await response.text()).toBe('conteúdo do manual')
    })

    it('com Range: repassa o pedido e responde 206 com Content-Range', async () => {
        const id = readyFile('video.mp4')
        mocks.object = { body: body(), contentLength: 5, contentRange: 'bytes 0-4/19', acceptRanges: 'bytes' }
        const response = await bootstrapFileContent(id, 'bytes=0-4')
        expect(mocks.objectCalls[0]!.options).toEqual({ range: 'bytes=0-4' })
        expect(response.status).toBe(206)
        expect(response.headers.get('content-range')).toBe('bytes 0-4/19')
        expect(response.headers.get('content-length')).toBe('5')
    })

    it('objeto ausente vira 404; storage indisponível vira 502; arquivo não confirmado ou id inválido, 404', async () => {
        const id = readyFile('a.pdf')
        mocks.objectError = 'not_found'
        await expect(bootstrapFileContent(id)).rejects.toMatchObject({ status: 404, code: 'BOOTSTRAP_FILE_NOT_FOUND' })
        mocks.objectError = 'unavailable'
        await expect(bootstrapFileContent(id)).rejects.toMatchObject({ status: 502, code: 'BOOTSTRAP_FILE_STORAGE_UNAVAILABLE' })
        mocks.objectError = null
        const pending = readyFile('b.pdf', { ready: false })
        await expect(bootstrapFileContent(pending)).rejects.toMatchObject({ status: 404 })
        await expect(bootstrapFileContent('nao-e-id')).rejects.toMatchObject({ status: 404 })
        expect(mocks.objectCalls).toHaveLength(2)
    })
})

describe('corrida entre a reconcilia\u00e7\u00e3o e a cria\u00e7\u00e3o do bootstrap (F3)', () => {
    const id = '8'.repeat(24)
    const old = () => new Date(Date.now() - 11 * 60 * 1000)

    async function claimedLongAgo(name: string): Promise<{ fileId: string; files: Awaited<ReturnType<typeof loadClaimableBootstrapFiles>> }> {
        const fileId = readyFile(name)
        const files = await loadClaimableBootstrapFiles([fileId])
        await claimBootstrapFiles(files, id)
        rows().find((row) => String(row._id) === fileId)!.claimedAt = old()
        return { fileId, files }
    }

    it('bootstrap criado (e v\u00ednculo confirmado) entre o `exists` e a libera\u00e7\u00e3o: o v\u00ednculo \u00e9 preservado', async () => {
        const { fileId, files } = await claimedLongAgo('manual.pdf')
        mocks.afterExists = async () => {
            mocks.bootstraps.add(id)
            await commitBootstrapFiles(files, id)
        }
        expect(await reconcileOrphanBootstrapFiles()).toBe(0)
        expect(rows().find((row) => String(row._id) === fileId)).toMatchObject({ bootstrapId: id, committed: true })
        expect(await referenceFilesForAgent(id, files)).toMatchObject({ entries: [{ name: 'manual.pdf' }] })
    })

    it('liberado antes da confirma\u00e7\u00e3o: a confirma\u00e7\u00e3o retoma o arquivo; se outro envio o levou, recusa (409)', async () => {
        const { fileId, files } = await claimedLongAgo('a.pdf')
        expect(await reconcileOrphanBootstrapFiles()).toBe(1)
        await commitBootstrapFiles(files, id)
        expect(rows().find((row) => String(row._id) === fileId)).toMatchObject({ bootstrapId: id, committed: true })

        const other = await claimedLongAgo('b.pdf')
        await reconcileOrphanBootstrapFiles()
        await claimBootstrapFiles(other.files, '7'.repeat(24))
        await expect(commitBootstrapFiles(other.files, id)).rejects.toMatchObject({ status: 409, code: 'BOOTSTRAP_FILE_CONFLICT' })
        expect(rows().find((row) => String(row._id) === other.fileId)!.bootstrapId).toBe('7'.repeat(24))
    })

    it('v\u00ednculo confirmado nunca \u00e9 liberado, mesmo vencido e sem o bootstrap', async () => {
        const { fileId, files } = await claimedLongAgo('c.pdf')
        await commitBootstrapFiles(files, id)
        expect(await reconcileOrphanBootstrapFiles()).toBe(0)
        expect(rows().find((row) => String(row._id) === fileId)!.bootstrapId).toBe(id)
    })
})
