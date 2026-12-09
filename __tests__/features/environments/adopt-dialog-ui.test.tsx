/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { framerMotionMock } from '../../helpers/framer-motion'
import type { UnmanagedProjectDto } from '@/features/environments/types'

/** Adotar (OPE-264): o repositório do cliente vem sugerido pelo git remote da pasta e vai junto na adoção. */

const mocks = vi.hoisted(() => ({ adopt: vi.fn() }))

vi.mock('framer-motion', () => framerMotionMock())
vi.mock('@/features/github/hooks/useGithub', () => ({
  useGithubLinks: () => ({ data: [{ id: 'p1', name: 'casaludica.mkt', repo: 'nandobfer/casaludica.mkt' }, { id: 'p2', name: 'casaludica.mkt.api', repo: 'nandobfer/casaludica.mkt.api' }], isLoading: false }),
}))
vi.mock('@/features/environments/hooks/useEnvironments', () => ({ useAdoptProject: () => ({ mutate: mocks.adopt, isPending: false }) }))

import { AdoptDialog } from '@/features/environments/components/AdoptDialog'

const project = (overrides: Partial<UnmanagedProjectDto> = {}): UnmanagedProjectDto => ({
  machine: 'server',
  serverId: 'b'.repeat(24),
  projectName: 'casaludicamkt',
  workingDir: '/home/casaludica/casaludica.mkt',
  configFiles: ['/home/casaludica/casaludica.mkt/docker-compose.yml'],
  git: true,
  gitRepo: 'nandobfer/casaludica.mkt',
  suggestedProjectId: 'p1',
  containers: 1,
  running: 1,
  services: ['app'],
  ports: [3000],
  ...overrides,
})

/** Adotar habilita depois da validação do formulário (assíncrona, pelo schema). */
async function adopt() {
  const button = screen.getByRole('button', { name: 'Adotar' })
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
  await act(async () => fireEvent.click(button))
}

beforeEach(() => mocks.adopt.mockReset())
afterEach(cleanup)

describe('Adotar', () => {
  it('abre com o repositório sugerido pelo git remote e adota com ele', async () => {
    render(<AdoptDialog project={project()} serverName="Agência Boz" onClose={vi.fn()} />)
    expect(screen.getByText('casaludica.mkt (nandobfer/casaludica.mkt)')).toBeTruthy()
    expect(screen.getByText(/Sugerido pelo git remote da pasta/)).toBeTruthy()
    await adopt()
    await waitFor(() => expect(mocks.adopt).toHaveBeenCalled())
    expect(mocks.adopt.mock.calls[0]![0]).toMatchObject({ projectName: 'casaludicamkt', serverId: 'b'.repeat(24), projectId: 'p1' })
  })

  it('sem sugestão: começa em Nenhum e adota sem vínculo', async () => {
    render(<AdoptDialog project={project({ gitRepo: null, suggestedProjectId: null })} onClose={vi.fn()} />)
    expect(screen.queryByText(/Sugerido pelo git remote/)).toBeNull()
    expect(screen.getByText(/Vazio = só você vê o ambiente/)).toBeTruthy()
    await adopt()
    await waitFor(() => expect(mocks.adopt).toHaveBeenCalled())
    expect(mocks.adopt.mock.calls[0]![0]).toMatchObject({ projectId: null })
  })

  it('o dono troca a sugestão por outro repositório', async () => {
    render(<AdoptDialog project={project()} onClose={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('Repositório do cliente'))
    fireEvent.click(await screen.findByText('casaludica.mkt.api'))
    expect(screen.queryByText(/Sugerido pelo git remote/)).toBeNull()
    await adopt()
    await waitFor(() => expect(mocks.adopt).toHaveBeenCalled())
    expect(mocks.adopt.mock.calls[0]![0]).toMatchObject({ projectId: 'p2' })
  })
})
