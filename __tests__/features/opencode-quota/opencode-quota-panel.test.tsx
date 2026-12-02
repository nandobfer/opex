/** @vitest-environment happy-dom */

import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpencodeQuotaDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toastError: vi.fn(), toastSuccess: vi.fn() }))

vi.mock('framer-motion', async () => (await import("../../helpers/framer-motion")).framerMotionMock())
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { get: mocks.get, post: mocks.post } }))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }))

import type { OpencodeAccountDto, OpencodeAuthProviderDto } from "@/features/opencode-accounts/types"
import { OpencodeQuotaPanel } from "@/features/opencode-quota/components/OpencodeQuotaPanel"
import { OPENCODE_QUOTA_PANEL_KEY, OPENCODE_SETTINGS_HREF } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/constants"

const ok = (data: unknown) => ({ data: { success: true, data } })
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000 + 30_000).toISOString()

const quota = (overrides: Partial<OpencodeQuotaDto> = {}): OpencodeQuotaDto => ({
  state: 'ok',
  message: null,
  exportedAt: new Date().toISOString(),
  checkedAt: new Date().toISOString(),
  providers: [
    {
      id: 'anthropic',
      name: 'Anthropic',
      status: 'ok',
      errors: [],
      windows: [
        { id: 'a.5h', label: '5h', account: 'pro', usedPercent: 92, value: null, resetAt: inHours(2) },
        { id: 'a.weekly', label: 'Semanal', account: 'pro', usedPercent: 19, value: null, resetAt: null },
      ],
    },
    { id: 'opencode-go', name: 'OpenCode Go', status: 'partial', errors: ['Provider error 503'], windows: [{ id: 'g.monthly', label: 'Mensal', account: null, usedPercent: 70, value: null, resetAt: null }] },
  ],
  ...overrides,
})

/** Texto visível de cada janela da quota (sem os atributos title/aria-label). */
function visibleResetTexts() {
  return [...document.querySelectorAll('[data-quota-window]')].map((node) => node.textContent ?? '')
}

const ACCOUNTS_URL = '/ai/providers/opencode/accounts'

const credential = (id: string, label: string, active = false): OpencodeAccountDto => ({ id, label, method: 'oauth', active, needsAuth: null, inRotation: true, cooldown: null })

const anthropicAccounts = (accounts: OpencodeAccountDto[]): OpencodeAuthProviderDto[] => [
  { id: 'anthropic', name: 'Anthropic', providers: ['anthropic'], methods: [], envNames: [], accounts, envConnections: [], activeAccountId: accounts.find((item) => item.active)?.id ?? null, connected: true, rotation: { available: true, reason: null } },
]

/** Anthropic com duas contas (pro e max), cada uma com 5h e Semanal. */
function twoAccounts(): OpencodeQuotaDto {
  const data = quota()
  data.providers[0]!.windows = [
    { id: 'a.5h:pro', label: '5h', account: 'Pro (OAuth)', usedPercent: 70, value: null, resetAt: null },
    { id: 'a.weekly:pro', label: 'Semanal', account: 'Pro (OAuth)', usedPercent: 10, value: null, resetAt: null },
    { id: 'a.5h:max', label: '5h', account: 'Max (OAuth)', usedPercent: 30, value: null, resetAt: null },
    { id: 'a.weekly:max', label: 'Semanal', account: 'Max (OAuth)', usedPercent: 40, value: null, resetAt: null },
  ]
  return data
}

function renderPanel(data: OpencodeQuotaDto | Error, accounts: OpencodeAuthProviderDto[] | Error | (() => OpencodeAuthProviderDto[]) = []) {
  mocks.get.mockImplementation(async (url: string) => {
    if (url === ACCOUNTS_URL) {
      if (accounts instanceof Error) throw accounts
      return ok(typeof accounts === 'function' ? accounts() : accounts)
    }
    if (data instanceof Error) throw data
    return ok(data)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <OpencodeQuotaPanel />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
})

describe('OpencodeQuotaPanel', () => {
  it('mostra cada janela com barra, % usado, cor pelo consumo e o tempo até o reset', async () => {
    renderPanel(quota())
    const bars = await screen.findAllByRole('progressbar')
    expect(bars.map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['92', '19', '70'])
    expect(bars[0]!.getAttribute('aria-label')).toBe('Anthropic 5h: 92% usado, reinicia em 2 h 1 min')
    const levels = [...document.querySelectorAll('[data-quota-window]')].map((node) => node.getAttribute('data-level'))
    expect(levels).toEqual(['critical', 'ok', 'warning'])
    expect((bars[0]!.firstElementChild as HTMLElement).classList.contains('bg-destructive')).toBe(true)
    expect((bars[1]!.firstElementChild as HTMLElement).classList.contains('bg-success')).toBe(true)
    expect(screen.getByText('2 h 1 min')).toBeTruthy()
    // OPE-138: o texto visível perdeu o prefixo "reinicia em"; a dica mantém a explicação.
    expect(visibleResetTexts().some((text) => /reinicia em/i.test(text))).toBe(false)
    expect(screen.getByText('2 h 1 min').getAttribute('title')).toMatch(/^Reinicia em /)
    expect(screen.getByText('Provider error 503')).toBeTruthy()
  })

  it('recolher o card mostra a primeira janela de cada provedor e fica salvo no navegador', async () => {
    renderPanel(quota())
    await screen.findAllByRole('progressbar')
    fireEvent.click(screen.getByRole('button', { name: /Quota do OpenCode/ }))
    await waitFor(() => expect(screen.queryAllByRole('progressbar')).toHaveLength(2))
    const bars = screen.getAllByRole('progressbar')
    expect(bars.map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['92', '70'])
    expect(bars[0]!.getAttribute('aria-label')).toBe('Anthropic · 5h: 92% usado, reinicia em 2 h 1 min')
    expect(screen.getByText('2 h 1 min')).toBeTruthy()
    expect(visibleResetTexts().some((text) => /reinicia em/i.test(text))).toBe(false)
    expect(screen.getByText('OpenCode Go · Mensal')).toBeTruthy()
    expect(screen.queryByText('Provider error 503')).toBeNull()
    expect(JSON.parse(window.localStorage.getItem(OPENCODE_QUOTA_PANEL_KEY)!)).toEqual({ collapsed: true, collapsedProviders: [] })
  })

  it('a seta do card também recolhe e expande', async () => {
    renderPanel(quota())
    await screen.findAllByRole('progressbar')
    const collapse = screen.getByRole('button', { name: 'Recolher quota' })
    expect(collapse.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(collapse)
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    expect(JSON.parse(window.localStorage.getItem(OPENCODE_QUOTA_PANEL_KEY)!)).toMatchObject({ collapsed: true })
    const expand = screen.getByRole('button', { name: 'Expandir quota' })
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(expand)
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(3))
  })

  it('cada provedor recolhe sozinho: mostra só a primeira janela e some do card recolhido', async () => {
    renderPanel(quota())
    await screen.findAllByRole('progressbar')
    fireEvent.click(screen.getByRole('button', { name: 'Recolher Anthropic' }))
    await waitFor(() => expect(screen.getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['92', '70']))
    expect(screen.getByRole('button', { name: 'Expandir Anthropic' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Recolher OpenCode Go' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Provider error 503')).toBeTruthy()
    expect(JSON.parse(window.localStorage.getItem(OPENCODE_QUOTA_PANEL_KEY)!)).toEqual({ collapsed: false, collapsedProviders: ['anthropic'] })

    fireEvent.click(screen.getByRole('button', { name: /Quota do OpenCode/ }))
    await waitFor(() => expect(screen.getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['70']))
    expect(screen.queryByText(/Anthropic/)).toBeNull()
  })

  it('várias contas no mesmo provedor viram uma barra por conta no card recolhido', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: true, collapsedProviders: ['opencode-go'] }))
    const data = quota()
    data.providers[0]!.windows.push({ id: 'b.5h', label: '5h', account: 'max', usedPercent: 30, value: null, resetAt: null })
    renderPanel(data)
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    expect(screen.getByText('Anthropic (pro) · 5h')).toBeTruthy()
    expect(screen.getByText('Anthropic (max) · 5h')).toBeTruthy()
  })

  it('preferência antiga { collapsed } continua valendo', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: true }))
    renderPanel(quota())
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    expect(screen.getByTestId('quota-compact')).toBeTruthy()
  })

  it('plugin sem resposta explica o que fazer', async () => {
    renderPanel(quota({ state: 'missing', message: 'x', providers: [], exportedAt: null }))
    expect(await screen.findByText('Plugin opencode-quota não respondeu')).toBeTruthy()
  })

  it('erro ao carregar oferece tentar novamente (pede a quota de novo)', async () => {
    mocks.post.mockResolvedValue(ok(quota()))
    renderPanel(new Error('falhou'))
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/opencode/quota/refresh'))
    expect(await screen.findAllByRole('progressbar')).toHaveLength(3)
  })

  it('export antigo ganha o selo "Desatualizado"', async () => {
    renderPanel(quota({ exportedAt: new Date(Date.now() - 31 * 60_000).toISOString() }))
    expect(await screen.findByText('Desatualizado')).toBeTruthy()
  })

  it('OPE-161: atalho de configuração entre Atualizar e a seta, levando ao OpenCode no host', async () => {
    renderPanel(quota())
    await screen.findAllByRole('progressbar')
    const link = screen.getByTestId('opencode-quota-config')
    expect(link.tagName).toBe('A')
    expect(OPENCODE_SETTINGS_HREF).toBe('/integracoes/provedores-ia/opencode')
    expect(link.getAttribute('href')).toBe('/integracoes/provedores-ia/opencode')
    expect(link.getAttribute('aria-label')).toBe('Configurar OpenCode no host')
    expect(link.getAttribute('title')).toBe('Configurar OpenCode no host')
    expect(link.classList.contains('focus-visible:ring-2')).toBe(true)
    expect(link.classList.contains('h-6')).toBe(true)
    expect(link.classList.contains('w-6')).toBe(true)
    const refresh = screen.getByRole('button', { name: 'Atualizar quota do OpenCode' })
    const chevron = screen.getByRole('button', { name: 'Recolher quota' })
    expect(refresh.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(link.compareDocumentPosition(chevron) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(link.parentElement).toBe(chevron.parentElement)
  })

  it('OPE-161: clicar no atalho não recolhe o card nem pede a quota', async () => {
    renderPanel(quota())
    await screen.findAllByRole('progressbar')
    fireEvent.click(screen.getByTestId('opencode-quota-config'))
    expect(screen.getByRole('button', { name: 'Recolher quota' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('progressbar')).toHaveLength(3)
    expect(window.localStorage.getItem(OPENCODE_QUOTA_PANEL_KEY)).toBeNull()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('OPE-161: com o card recolhido o atalho continua visível e Atualizar continua pedindo a quota', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: true, collapsedProviders: [] }))
    mocks.post.mockResolvedValue(ok(quota()))
    renderPanel(quota())
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    expect(screen.getByTestId('opencode-quota-config').getAttribute('href')).toBe('/integracoes/provedores-ia/opencode')
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar quota do OpenCode' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/opencode/quota/refresh'))
  })

  it('OPE-234: a linha-resumo mostra o % semanal discreto depois do % da janela curta', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: true, collapsedProviders: [] }))
    renderPanel(quota())
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    const row = document.querySelector('[data-quota-window="a.5h"]')!
    const weekly = row.querySelector('[data-quota-weekly]') as HTMLElement
    expect(weekly.getAttribute('data-quota-weekly')).toBe('a.weekly')
    expect(row.textContent).toMatch(/92%│\s*19%$/)
    // OPE-236: sem tooltip nativo; o nome acessível traz o uso (sem reset no snapshot, sem "reinicia em").
    expect(weekly.tagName).toBe('BUTTON')
    expect(weekly.hasAttribute('title')).toBe(false)
    expect(weekly.getAttribute('aria-label')).toBe('Semanal: 19% usado')
    expect(weekly.classList.contains('text-muted-foreground')).toBe(true)
    expect(weekly.classList.contains('text-[10px]')).toBe(true)
    expect(weekly.querySelector('.text-destructive, .text-success, .text-warning')).toBeNull()
    // O % principal mantém a cor do próprio nível; a Semanal (ok) não o muda.
    expect(row.getAttribute('data-level')).toBe('critical')
    expect(row.querySelector('.text-destructive')?.textContent).toBe('92%')
    // Sem janela semanal, nada é acrescentado.
    expect(document.querySelector('[data-quota-window="g.monthly"] [data-quota-weekly]')).toBeNull()
  })

  it('OPE-236: no card recolhido, o hover no % semanal abre o tooltip do app com o uso e o tempo até o reset', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: true, collapsedProviders: [] }))
    const data = quota()
    data.providers[0]!.windows[1] = { ...data.providers[0]!.windows[1]!, resetAt: inHours(76) }
    renderPanel(data)
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    const weekly = document.querySelector('[data-quota-window="a.5h"] [data-quota-weekly]') as HTMLElement
    expect(weekly.getAttribute('aria-label')).toBe('Semanal: 19% usado, reinicia em 3 d 4 h')
    await act(async () => {
      fireEvent.pointerMove(weekly)
      fireEvent.focus(weekly)
    })
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip.textContent).toBe('Semanal: 19% usado, reinicia em 3 d 4 h')
    const content = document.querySelector('[data-quota-weekly-tooltip="a.weekly"]')!
    expect(content.textContent).toMatch(/Reinicia em 3 d 4 h · \d{2}\/\d{2} às \d{2}:\d{2}/)
    // Sem janela semanal (OpenCode Go · Mensal), nenhum gatilho.
    expect(document.querySelector('[data-quota-window="g.monthly"] [data-quota-weekly]')).toBeNull()
  })

  it('OPE-234: o provedor recolhido dentro do card expandido também mostra o % semanal', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: false, collapsedProviders: ['anthropic'] }))
    renderPanel(quota())
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(2))
    expect(document.querySelector('[data-quota-window="a.5h"] [data-quota-weekly]')?.textContent).toMatch(/19%$/)
  })

  it('OPE-234: expandido com várias contas mostra o nome de cada conta; com uma, nenhum cabeçalho', async () => {
    renderPanel(twoAccounts())
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(5))
    const headers = [...document.querySelectorAll('[data-quota-account]')]
    expect(headers.map((node) => node.getAttribute('data-quota-account'))).toEqual(['Pro (OAuth)', 'Max (OAuth)'])
    expect(screen.getByText('Pro (OAuth)')).toBeTruthy()
    expect(headers[0]!.querySelectorAll('[data-quota-window]')).toHaveLength(2)
    // Expandido não tem o resumo semanal: a Semanal já é uma barra.
    expect(document.querySelector('[data-quota-weekly]')).toBeNull()
    // OpenCode Go (uma conta) segue sem cabeçalho.
    expect(document.querySelector('[data-quota-provider="opencode-go"] [data-quota-account]')).toBeNull()
  })

  it('OPE-234: provedor de uma conta só não ganha cabeçalho de conta no expandido', async () => {
    renderPanel(quota(), anthropicAccounts([credential('c1', 'pro', true)]))
    await screen.findAllByRole('progressbar')
    expect(document.querySelector('[data-quota-account]')).toBeNull()
    expect(screen.queryByText('pro')).toBeNull()
  })

  it('OPE-234: a conta ativa tem o ícone de ativa; as outras ativam pelo botão revelado no hover/foco', async () => {
    let activeId = 'c-pro'
    mocks.post.mockImplementation(async (url: string) => {
      activeId = url.split('/').at(-2)!
      return ok(null)
    })
    renderPanel(twoAccounts(), () => anthropicAccounts([credential('c-pro', 'Pro', activeId === 'c-pro'), credential('c-max', 'Max', activeId === 'c-max')]))
    const active = await screen.findByRole('button', { name: 'Conta Pro ativa' })
    expect(active.getAttribute('aria-pressed')).toBe('true')
    expect((active as HTMLButtonElement).disabled).toBe(true)
    const use = screen.getByRole('button', { name: 'Usar a conta Max' }) as HTMLButtonElement
    expect(use.tagName).toBe('BUTTON')
    expect(use.disabled).toBe(false)
    for (const name of ['opacity-0', 'group-hover:opacity-100', 'group-focus-within:opacity-100', 'focus-visible:opacity-100']) expect(use.classList.contains(name)).toBe(true)
    // No cabeçalho de cada conta, o nome vem antes do botão (à direita do nome).
    for (const [name, buttonName] of [['Pro (OAuth)', 'Conta Pro ativa'], ['Max (OAuth)', 'Usar a conta Max']] as const) {
      const header = document.querySelector(`[data-quota-account="${name}"]`)!
      const nameNode = [...header.querySelectorAll('span.truncate')].find((node) => node.textContent === name)!
      const button = screen.getByRole('button', { name: buttonName })
      expect(header.contains(button)).toBe(true)
      expect(nameNode.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    // O hover em qualquer parte do grupo da conta (nome e barras) revela o botão.
    const group = use.closest('.group')!
    expect(group.hasAttribute('data-quota-account')).toBe(true)
    expect(group.querySelectorAll('[data-quota-window]')).toHaveLength(2)
    use.focus()
    expect(document.activeElement).toBe(use)

    fireEvent.click(use)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${ACCOUNTS_URL}/credentials/c-max/activate`))
    expect(await screen.findByRole('button', { name: 'Conta Max ativa' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Usar a conta Pro' })).toBeTruthy()
  })

  it('OPE-234: o card recolhido também tem o botão de ativar em cada conta', async () => {
    window.localStorage.setItem(OPENCODE_QUOTA_PANEL_KEY, JSON.stringify({ collapsed: true, collapsedProviders: ['opencode-go'] }))
    mocks.post.mockResolvedValue(ok(null))
    renderPanel(twoAccounts(), anthropicAccounts([credential('c-pro', 'Pro', true), credential('c-max', 'Max')]))
    await screen.findByRole('button', { name: 'Conta Pro ativa' })
    const row = document.querySelector('[data-quota-window="a.5h:max"]')!
    expect(row.textContent).toMatch(/30%│\s*40%$/)
    expect(row.querySelector('[data-quota-weekly]')!.getAttribute('aria-label')).toBe('Semanal: 40% usado')
    // O botão fica à direita do nome: depois do rótulo e antes do % e do semanal.
    const button = screen.getByRole('button', { name: 'Usar a conta Max' })
    const label = [...row.querySelectorAll('span.truncate')].find((node) => node.textContent === 'Anthropic (Max (OAuth)) · 5h')!
    expect(row.contains(button)).toBe(true)
    expect(label.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(button.compareDocumentPosition(row.querySelector('.font-semibold')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(button.compareDocumentPosition(row.querySelector('[data-quota-weekly]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(button)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${ACCOUNTS_URL}/credentials/c-max/activate`))
  })

  it('OPE-234: enquanto uma ativação está em andamento, todos os botões de ativar ficam desabilitados', async () => {
    let finish: () => void = () => undefined
    mocks.post.mockImplementation(() => new Promise((resolve) => (finish = () => resolve(ok(null)))))
    const data = twoAccounts()
    data.providers[0]!.windows.push({ id: 'a.5h:team', label: '5h', account: 'Team (OAuth)', usedPercent: 5, value: null, resetAt: null })
    renderPanel(data, anthropicAccounts([credential('c-pro', 'Pro', true), credential('c-max', 'Max'), credential('c-team', 'Team')]))
    fireEvent.click(await screen.findByRole('button', { name: 'Usar a conta Max' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    const buttons = [...document.querySelectorAll('[data-quota-activate]')] as HTMLButtonElement[]
    expect(buttons).toHaveLength(3)
    expect(buttons.every((button) => button.disabled)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Usar a conta Team' }))
    expect(mocks.post).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() => expect((screen.getByRole('button', { name: 'Usar a conta Team' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('OPE-234: falha ao ativar avisa e devolve o ícone para a conta anterior', async () => {
    mocks.post.mockRejectedValue(new Error('recusado'))
    renderPanel(twoAccounts(), anthropicAccounts([credential('c-pro', 'Pro', true), credential('c-max', 'Max')]))
    fireEvent.click(await screen.findByRole('button', { name: 'Usar a conta Max' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(await screen.findByRole('button', { name: 'Conta Pro ativa' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Usar a conta Max' })).toBeTruthy()
  })

  it('OPE-234: sem correspondência segura ou com falha nas contas, a quota aparece sem botões', async () => {
    const { unmount } = renderPanel(twoAccounts(), anthropicAccounts([credential('c1', 'OAuth', true), credential('c2', 'OAuth')]))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(ACCOUNTS_URL))
    await screen.findAllByRole('progressbar')
    expect(document.querySelector('[data-quota-activate]')).toBeNull()
    unmount()
    renderPanel(twoAccounts(), new Error('opencode fora'))
    await waitFor(() => expect(screen.getAllByRole('progressbar')).toHaveLength(5))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(ACCOUNTS_URL))
    expect(document.querySelector('[data-quota-activate]')).toBeNull()
  })

  it('sem provedores com dados mostra o estado vazio', async () => {
    renderPanel(quota({ providers: [] }))
    expect(await screen.findByText('Nenhum provedor com quota')).toBeTruthy()
  })
})
