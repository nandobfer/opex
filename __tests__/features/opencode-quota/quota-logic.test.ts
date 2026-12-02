import { describe, expect, it } from 'vitest'
import type { QuotaProviderDto, QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"
import type { OpencodeAccountDto, OpencodeAuthProviderDto } from "@/features/opencode-accounts/types"
import { formatResetAt, groupWindowsByAccount, matchQuotaAccount, weeklyTooltipInfo, weeklyWindowFor } from "@/features/opencode-quota/logic"

const win = (id: string, label: string, account: string | null, usedPercent: number | null = 10): QuotaWindowDto => ({ id, label, account, usedPercent, value: usedPercent === null ? '$5' : null, resetAt: null })

const provider = (windows: QuotaWindowDto[]): QuotaProviderDto => ({ id: 'anthropic', name: 'Anthropic', status: 'ok', errors: [], windows })

const account = (id: string, label: string, active = false): OpencodeAccountDto => ({ id, label, method: 'oauth', active, needsAuth: null, inRotation: true, cooldown: null })

const auth = (accounts: OpencodeAccountDto[], overrides: Partial<OpencodeAuthProviderDto> = {}): OpencodeAuthProviderDto => ({
  id: 'anthropic',
  name: 'Anthropic',
  providers: ['anthropic'],
  methods: [],
  envNames: [],
  accounts,
  envConnections: [],
  activeAccountId: accounts.find((item) => item.active)?.id ?? null,
  connected: true,
  rotation: { available: true, reason: null },
  ...overrides,
})

describe('weeklyWindowFor', () => {
  it('acha a Semanal da mesma conta e ignora a de outra conta', () => {
    const fiveH = win('a.5h:pro', '5h', 'pro')
    const p = provider([fiveH, win('b.weekly:max', 'Semanal', 'max', 50), win('a.weekly:pro', 'Semanal', 'pro', 12)])
    expect(weeklyWindowFor(p, fiveH)?.id).toBe('a.weekly:pro')
  })

  it('sem Semanal, só com valor ou quando o resumo já é a Semanal, nada', () => {
    const fiveH = win('a.5h', '5h', null)
    expect(weeklyWindowFor(provider([fiveH, win('a.monthly', 'Mensal', null)]), fiveH)).toBeNull()
    expect(weeklyWindowFor(provider([fiveH, win('a.weekly', 'Semanal', null, null)]), fiveH)).toBeNull()
    const weekly = win('a.weekly', 'Semanal', null)
    expect(weeklyWindowFor(provider([weekly, win('a.weekly2', 'Semanal', null)]), weekly)).toBeNull()
  })
})

describe('weeklyTooltipInfo / formatResetAt (OPE-236)', () => {
  const now = new Date(2026, 11, 2, 12, 0).getTime()
  const resetAt = new Date(2026, 11, 5, 16, 30, 30).toISOString()

  it('formata o horário exato do reset como na dica das barras', () => {
    expect(formatResetAt(resetAt)).toBe('05/12 às 16:30')
  })

  it('com reset: uso, tempo restante, horário e nome acessível com o reinício', () => {
    expect(weeklyTooltipInfo({ ...win('a.weekly', 'Semanal', 'pro', 19), resetAt }, now)).toEqual({
      used: 19,
      resetIn: '3 d 4 h',
      resetAt: '05/12 às 16:30',
      ariaLabel: 'Semanal: 19% usado, reinicia em 3 d 4 h',
    })
  })

  it('sem reset: só o uso', () => {
    expect(weeklyTooltipInfo(win('a.weekly', 'Semanal', 'pro', 40), now)).toEqual({ used: 40, resetIn: null, resetAt: null, ariaLabel: 'Semanal: 40% usado' })
  })
})

describe('groupWindowsByAccount', () => {
  it('agrupa por conta na ordem do snapshot', () => {
    const groups = groupWindowsByAccount([win('1', '5h', 'pro'), win('2', '5h', 'max'), win('3', 'Semanal', 'pro')])
    expect(groups.map((group) => [group.account, group.windows.map((item) => item.id)])).toEqual([
      ['pro', ['1', '3']],
      ['max', ['2']],
    ])
  })
})

describe('matchQuotaAccount', () => {
  const p = { id: 'anthropic', name: 'Anthropic' }

  it('casa pelo rótulo igual ou seguido da categoria', () => {
    const rows = [auth([account('c1', 'Sipal Fernando', true), account('c2', 'Pessoal')])]
    expect(matchQuotaAccount(p, 'Sipal Fernando', rows)).toEqual({ integrationId: 'anthropic', accountId: 'c1', label: 'Sipal Fernando', active: true })
    expect(matchQuotaAccount(p, 'Sipal Fernando (OAuth)', rows)?.accountId).toBe('c1')
    expect(matchQuotaAccount(p, 'Pessoal • OAuth', rows)).toEqual({ integrationId: 'anthropic', accountId: 'c2', label: 'Pessoal', active: false })
    expect(matchQuotaAccount(p, 'pessoal (oauth) (active)', rows)?.accountId).toBe('c2')
  })

  it('acha a integração pela lista de providers e aceita o rótulo com o nome do provedor', () => {
    // `providers` vem com os nomes dos providers, como `mergeAuthProviders` devolve.
    const rows = [auth([account('c1', 'Claude Pro'), account('c2', 'Outra')], { id: 'claude', name: 'Claude', providers: ['Anthropic'] })]
    expect(matchQuotaAccount(p, 'Pro (OAuth)', rows)?.accountId).toBe('c1')
    expect(matchQuotaAccount({ id: 'copilot', name: 'GitHub Copilot' }, 'Pro', [auth([account('c3', 'Pro')], { id: 'github-copilot', name: 'GitHub', providers: ['GitHub Copilot'] })])?.accountId).toBe('c3')
    expect(matchQuotaAccount({ id: 'openai', name: 'OpenAI' }, 'Pro', rows)).toBeNull()
  })

  it('conta nula só casa com integração de credencial única', () => {
    expect(matchQuotaAccount(p, null, [auth([account('c1', 'OAuth', true)])])?.accountId).toBe('c1')
    expect(matchQuotaAccount(p, null, [auth([account('c1', 'A'), account('c2', 'B')])])).toBeNull()
  })

  it('rótulo genérico ou duplicado não ganha vínculo', () => {
    expect(matchQuotaAccount(p, 'OAuth', [auth([account('c1', 'OAuth'), account('c2', 'Pessoal')])])).toBeNull()
    expect(matchQuotaAccount(p, 'Conta (OAuth)', [auth([account('c1', 'Conta'), account('c2', 'Conta')])])).toBeNull()
  })

  it('vence o rótulo mais longo quando um é prefixo do outro', () => {
    const rows = [auth([account('c1', 'Conta'), account('c2', 'Conta 2')])]
    expect(matchQuotaAccount(p, 'Conta 2 (OAuth)', rows)?.accountId).toBe('c2')
    expect(matchQuotaAccount(p, 'Conta (OAuth)', rows)?.accountId).toBe('c1')
  })
})
