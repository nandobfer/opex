/** @vitest-environment happy-dom */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { framerMotionMock } from '../../helpers/framer-motion'

/**
 * Arquivos de referência do bootstrap (OPE-231) na tela: a seção da etapa 1 (vários arquivos, nome/tipo/
 * tamanho, remover, envio bloqueado com upload pendente, `fileIds` no envio) e a lista só leitura na página.
 */

const mocks = vi.hoisted(() => ({
    reserves: [] as { name: string }[],
    completes: [] as string[],
    deletes: [] as string[],
    putGate: null as Promise<void> | null,
    start: vi.fn(async (values: unknown) => ({ id: 'b'.repeat(24), values })),
    clearSent: vi.fn(),
}))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('axios', () => ({ default: { put: vi.fn(async () => (mocks.putGate ? mocks.putGate : undefined)) } }))
vi.mock('@/lib/api', () => ({
    unwrapApi: (body: { data: unknown }) => body.data,
    apiErrorMessage: (_error: unknown, fallback: string) => fallback,
    api: {
        post: vi.fn(async (url: string, body: { name: string; size: number; mediaType: string }) => {
            if (url === '/project-bootstraps/files') {
                mocks.reserves.push(body)
                const id = String(mocks.reserves.length).padStart(24, '0')
                return { data: { data: { id, method: 'PUT', url: `https://s3.local/${id}`, headers: {}, expiresIn: 900, meta: body } } }
            }
            const id = url.split('/')[3]!
            mocks.completes.push(id)
            const reserved = mocks.reserves[Number(id) - 1]!
            return { data: { data: { id, name: reserved.name, mediaType: 'application/pdf', size: 2048, kind: 'pdf', url: `/api/project-bootstraps/files/${id}` } } }
        }),
        delete: vi.fn(async (url: string) => {
            mocks.deletes.push(url)
        }),
    },
}))
vi.mock('@/features/project-bootstrap/hooks/useProjectBootstrap', () => ({
    useStartProjectBootstrap: () => ({ mutateAsync: mocks.start, isPending: false }),
    useProjectBootstrapAction: () => ({ mutate: vi.fn(), isPending: false }),
    useProjectBootstrapStream: () => ({ timeline: { items: [] }, connected: true }),
    useSendBootstrapMessage: () => ({ mutate: vi.fn(), isPending: false }),
    useTechCatalog: () => ({ data: { groups: [] } }),
}))
vi.mock('@/features/tasks/hooks/useTaskBoard', () => ({ useTaskBoard: () => ({ columns: [] }) }))
vi.mock('@/features/agentic/components/workbench/Timeline', () => ({ Timeline: () => <div data-testid="timeline" /> }))
vi.mock('@/components/agent-reply/ReplyTargetProvider', () => ({ ReplyTargetProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/features/project-bootstrap/components/page/BootstrapRequests', () => ({ BootstrapRequests: () => null }))

import { ReferenceFilesField } from '@/features/project-bootstrap/components/new/ReferenceFilesField'
import { ReferenceFilesList } from '@/features/project-bootstrap/components/ReferenceFilesList'
import { ProvisionPanel } from '@/features/project-bootstrap/components/page/ProvisionPanel'
import { DonePanel } from '@/features/project-bootstrap/components/page/DonePanel'
import { InfoPanel } from '@/features/project-bootstrap/components/page/InfoPanel'
import { ProjectBootstrapUploadsProvider, useBootstrapFiles } from '@/features/project-bootstrap/hooks/useBootstrapFiles'
import { submitBlockReason } from '@/features/project-bootstrap/form-state'
import type { ChatFileDto } from '@/lib/chat-files/kind'
import type { ProjectBootstrapDto } from '@/features/project-bootstrap/types'

function Harness() {
    const field = useBootstrapFiles()
    return (
        <>
            <ReferenceFilesField field={field} />
            <output data-testid="reason">{field.blockReason ?? 'livre'}</output>
            <output data-testid="ids">{field.fileIds.join(',')}</output>
        </>
    )
}

const pick = (files: File[]) => fireEvent.change(screen.getByTestId('bootstrap-files-input'), { target: { files } })
const pdf = (name: string) => new File(['%PDF-1.4 conteúdo'], name, { type: 'application/pdf' })

afterEach(() => cleanup())
beforeEach(() => {
    vi.clearAllMocks()
    mocks.reserves = []
    mocks.completes = []
    mocks.deletes = []
    mocks.putGate = null
})

describe('seção da etapa 1', () => {
    it('envia vários arquivos de uma vez, lista nome, tipo e tamanho e devolve os ids prontos', async () => {
        render(
            <ProjectBootstrapUploadsProvider>
                <Harness />
            </ProjectBootstrapUploadsProvider>,
        )
        await act(async () => pick([pdf('manual-da-marca.pdf'), pdf('produto.pdf'), new File(['x'], 'logo.svg', { type: 'image/svg+xml' })]))
        await waitFor(() => expect(screen.getByTestId('ids').textContent!.split(',')).toHaveLength(3))
        expect(screen.getByText('manual-da-marca.pdf')).toBeTruthy()
        expect(screen.getByText('3 arquivos')).toBeTruthy()
        // Tipo antes do tamanho (D1: qualquer tipo, inclusive SVG).
        expect(screen.getAllByText(/^PDF · /)).toHaveLength(2)
        expect(screen.getByText(/^arquivo · /)).toBeTruthy()
        expect(screen.getByTestId('reason').textContent).toBe('livre')
    })

    it('upload pendente bloqueia o envio; remover apaga a reserva e tira da lista', async () => {
        let release: () => void = () => {}
        mocks.putGate = new Promise<void>((resolve) => (release = resolve))
        render(
            <ProjectBootstrapUploadsProvider>
                <Harness />
            </ProjectBootstrapUploadsProvider>,
        )
        await act(async () => pick([pdf('a.pdf')]))
        expect(screen.getByTestId('reason').textContent).toBe('Aguarde o envio dos arquivos')
        await act(async () => release())
        await waitFor(() => expect(screen.getByTestId('reason').textContent).toBe('livre'))
        fireEvent.click(screen.getByRole('button', { name: 'Remover a.pdf' }))
        await waitFor(() => expect(screen.queryByText('a.pdf')).toBeNull())
        expect(mocks.deletes).toEqual([`/project-bootstraps/files/${'1'.padStart(24, '0')}`])
        expect(screen.getByTestId('ids').textContent).toBe('')
    })

    it('o motivo do upload pendente entra no bloqueio do envio, depois dos motivos que já existiam; sem arquivos, nada muda', () => {
        const ready = { blockers: 0, repo: { loading: false, check: { blocked: false, message: 'Nome livre' }, error: null }, directory: { loading: false, check: { kind: 'free' as const, reason: null }, error: null } }
        expect(submitBlockReason(ready)).toBeNull()
        expect(submitBlockReason({ ...ready, uploads: null })).toBeNull()
        expect(submitBlockReason({ ...ready, uploads: 'Aguarde o envio dos arquivos' })).toBe('Aguarde o envio dos arquivos')
        expect(submitBlockReason({ ...ready, blockers: 1, uploads: 'Aguarde o envio dos arquivos' })).toBe('Resolva os itens acima para enviar.')
    })
})

describe('página do bootstrap (só leitura)', () => {
    const FILES: ChatFileDto[] = [{ id: 'f1', name: 'manual.pdf', mediaType: 'application/pdf', size: 2048, kind: 'pdf', url: '/api/project-bootstraps/files/f1' }]
    const dto = (extra: Partial<ProjectBootstrapDto>) =>
        ({ id: 'b1', repo: 'org/app', visibility: 'private', branch: 'main', directory: '/d', step: 'provision', status: 'running', phase: 'turn', withEnvironment: true, created: { repoUrl: null, projectId: null, centralId: null, environmentId: null, deployId: null, port: null }, deploys: [], result: null, error: null, notice: null, missing: [], pendingForms: [], pendingPermissions: [], running: true, files: FILES, ...extra }) as unknown as ProjectBootstrapDto

    it('a lista baixa cada arquivo e mostra tipo e tamanho, sem remover; vazia mostra o texto', () => {
        const { rerender } = render(<ReferenceFilesList files={FILES} emptyText="Nenhum arquivo de referência enviado." />)
        expect(screen.getByRole('link', { name: /manual\.pdf/ }).getAttribute('href')).toContain('/api/project-bootstraps/files/f1?download=1')
        expect(screen.getByText(/PDF · 2/)).toBeTruthy()
        expect(screen.queryByRole('button')).toBeNull()
        rerender(<ReferenceFilesList files={[]} emptyText="Nenhum arquivo de referência enviado." />)
        expect(screen.getByText('Nenhum arquivo de referência enviado.')).toBeTruthy()
    })

    it('aparece na etapa 2 e nos resumos de conclusão e de cancelamento', () => {
        render(<ProvisionPanel bootstrap={dto({})} />)
        expect(screen.getByTestId('bootstrap-provision-files').textContent).toContain('manual.pdf')
        cleanup()
        render(<DonePanel bootstrap={dto({ status: 'cancelled' })} />)
        expect(screen.getByTestId('bootstrap-done-files').textContent).toContain('manual.pdf')
        cleanup()
        render(<DonePanel bootstrap={dto({ status: 'done', step: 'done' })} />)
        expect(screen.getByTestId('bootstrap-done-files').textContent).toContain('manual.pdf')
        cleanup()
        render(<ProvisionPanel bootstrap={dto({ files: [] })} />)
        expect(screen.queryByTestId('bootstrap-provision-files')).toBeNull()
    })

    it('mostra os anexos em Informações depois de enviar, só para download', () => {
        render(<InfoPanel bootstrap={dto({ technologies: [], context: 'API' })} />)
        expect(screen.getByText('Arquivos de referência')).toBeTruthy()
        expect(screen.getByRole('link', { name: /manual\.pdf/ }).hasAttribute('download')).toBe(true)
        expect(screen.queryByRole('button', { name: /remover/i })).toBeNull()
    })
})
