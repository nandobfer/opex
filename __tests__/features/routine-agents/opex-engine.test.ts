import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OpexTool } from '@/features/opex-agent/server/tools/define'

/**
 * Motor Opex dos agentes rotineiros (OPE-130): interceptação D4 (com os ajustes de confirmação do dono
 * mesclados aos dos MCPs, como no runner do Agente Opex), ferramentas desligadas no Agente Opex, grupo
 * `routine-agents` proibido e aviso de ferramenta removida. `streamText` é simulado: chama a
 * ferramenta pedida pelo "modelo" e termina.
 */

const holder = vi.hoisted(() => ({
  calls: [] as { name: string; args: unknown }[],
  results: [] as unknown[],
  toolNames: [] as string[],
  sent: [] as unknown[],
  settings: { disabledTools: [] as string[], confirmationOverrides: {} as Record<string, boolean> },
  catalog: new Map<string, OpexTool>(),
  executed: [] as string[],
  stepCosts: [] as unknown[],
  prepared: [] as unknown[],
  usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } as Record<string, unknown>,
  apiKeyId: 'key_x' as string | null,
  pricerRequests: [] as unknown[],
  pricedAt: [] as Date[],
  mcpTools: [] as OpexTool[],
  parallel: false,
}))

vi.mock('ai', () => ({
  dynamicTool: (def: unknown) => def,
  isLoopFinished: () => () => false,
  streamText: ({ tools, messages }: { messages: unknown[]; tools: Record<string, { execute: (raw: unknown, options: object) => Promise<unknown> }> }) => {
    holder.toolNames = Object.keys(tools)
    holder.sent = messages
    return {
      fullStream: (async function* () {
        // `parallel`: as chamadas do passo rodam ao mesmo tempo, como na AI SDK.
        if (holder.parallel) holder.results.push(...(await Promise.all(holder.calls.map((call) => tools[call.name]!.execute(call.args, {})))))
        else for (const call of holder.calls) holder.results.push(await tools[call.name]!.execute(call.args, {}))
        yield { type: 'start-step' }
        yield { type: 'finish-step', usage: holder.usage }
      })(),
      responseMessages: Promise.resolve([]),
    }
  },
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/stream', () => ({
  prepareModel: async (request: unknown) => {
    holder.prepared.push(request)
    return { model: {}, providerOptions: {}, reasoning: null, apiKeyId: holder.apiKeyId, takeStepCost: () => holder.stepCosts.shift() ?? null, dispose: async () => undefined }
  },
  describeAiError: (error: unknown) => String(error),
  samplingOptions: () => ({}),
}))
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server', () => ({
  createStepPricer: async (request: { signal?: AbortSignal }) => {
    holder.pricerRequests.push(request)
    return {
      price: (tokens: { noCache: number | null; output: number | null }, at: Date, billing: { listCostUsd?: number } | null) => {
        holder.pricedAt.push(at)
        if (billing?.listCostUsd) return { usd: billing.listCostUsd, source: 'opencode-go-response', price: null, estimated: false, missingReason: null }
        return { usd: ((tokens.noCache ?? 0) + (tokens.output ?? 0)) / 1_000_000, source: 'models.dev', price: { inputPerMTok: 1, outputPerMTok: 1, cacheReadPerMTok: null, cacheWritePerMTok: null, tier: null, catalogAt: null }, estimated: false, missingReason: null }
      },
    }
  },
}))
vi.mock('@/features/opex-agent/server/mcp/service', () => ({
  loadEnabledMcpServers: async (ids: readonly string[]) => ids.map((id) => ({ _id: { toString: () => id } })),
}))
vi.mock('@/features/opex-agent/server/mcp/tools', () => ({
  loadMcpTools: async () => ({ tools: holder.mcpTools, overrides: {}, notices: [], close: async () => undefined }),
  loadMcpToolsLazy: async () => ({ tools: holder.mcpTools, overrides: {}, notices: [], close: async () => undefined }),
}))
vi.mock('@/features/opex-agent/server/settings', () => ({ loadOpexSettings: async () => ({ settings: holder.settings }) }))
vi.mock('@/features/opex-agent/server/tools/registry', async () => {
  const { toolConfirms } = await import('@/features/opex-agent/tool-tree')
  return {
    findOpexTool: (name: string) => holder.catalog.get(name),
    enabledOpexTools: (disabled: readonly string[]) => [...holder.catalog.values()].filter((tool) => !disabled.includes(tool.name)),
    needsConfirmation: (tool: OpexTool, overrides: Record<string, boolean> = {}) => toolConfirms(tool, overrides),
  }
})

import { runOpexEngine, TURN_ALREADY_CLOSED } from '@/features/routine-agents/server/engines/opex'
import { ROUTINE_HISTORY_CHAR_BUDGET } from '@/features/routine-agents/history'
import type { EngineInput } from '@/features/routine-agents/server/engines/types'
import type { Activation } from '@/features/routine-agents/server/hub'

const tool = (name: string, risk: OpexTool['risk'], group = 'tasks', extra: Partial<OpexTool> = {}): OpexTool =>
  ({
    name,
    label: name,
    description: name,
    group,
    risk,
    input: z.object({ x: z.number().optional() }),
    execute: async () => {
      holder.executed.push(name)
      return { ok: true }
    },
    ...extra,
  }) as unknown as OpexTool

function engineInput(enabledTools: string[], confirmIrreversible = true, messages: string | null = null, onUsage: EngineInput['onUsage'] = () => undefined, provider = 'anthropic', toolLoading: 'full' | 'dynamic' = 'full'): { input: EngineInput; activation: Activation; steps: string[] } {
  const activation = { runId: 'r'.repeat(24), controller: new AbortController(), outcome: null, stopReason: null, warnings: [] as string[], usage: { tokens: 0, costUsd: null }, baseTokens: 0 } as unknown as Activation
  const steps: string[] = []
  const input = {
    agent: { name: 'Vagas' },
    run: { snapshot: { confirmIrreversible, opex: { provider, model: 'claude', variant: null, enabledTools, enabledMcpServers: [], toolLoading } }, messages },
    activation,
    instructions: () => '',
    message: 'comece',
    internalTools: [],
    onStep: (step: { label: string }) => void steps.push(step.label),
    onUsage,
  } as unknown as EngineInput
  return { input, activation, steps }
}

beforeEach(() => {
  holder.calls = []
  holder.results = []
  holder.executed = []
  holder.stepCosts = []
  holder.prepared = []
  holder.usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
  holder.apiKeyId = 'key_x'
  holder.pricerRequests = []
  holder.pricedAt = []
  holder.settings = { disabledTools: [], confirmationOverrides: {} }
  holder.mcpTools = []
  holder.parallel = false
  holder.catalog = new Map(
    [tool('delete_task', 'destructive'), tool('update_task', 'write'), tool('list_tasks', 'read'), tool('confirm_routine_action', 'write', 'routine-agents'), tool('update_routine_agent', 'write', 'routine-agents')].map((item) => [item.name, item]),
  )
})

describe('motor Opex — ferramentas sob demanda (OPE-267)', () => {
  it('lista fixa: o provedor recebe o núcleo e as meta-ferramentas; a liberada entra só pela proxy, com a mesma confirmação', async () => {
    holder.calls = [{ name: 'ferramenta_executar', args: { nome: 'delete_task', entrada: {} } }]
    const { input, activation } = engineInput(['delete_task', 'list_tasks'], true, null, () => undefined, 'anthropic', 'dynamic')
    await runOpexEngine(input)
    expect(holder.toolNames).toContain('ferramentas_buscar')
    expect(holder.toolNames).toContain('ferramenta_executar')
    expect(holder.toolNames).not.toContain('delete_task')
    expect(holder.executed).toEqual([])
    expect(activation.outcome).toMatchObject({ kind: 'confirmation' })
  })

  it('borda: ferramenta não liberada ao agente volta TOOL_UNAVAILABLE pela proxy e não executa', async () => {
    holder.calls = [{ name: 'ferramenta_executar', args: { nome: 'update_task', entrada: {} } }]
    const { input, activation } = engineInput(['list_tasks'], true, null, () => undefined, 'anthropic', 'dynamic')
    await runOpexEngine(input)
    expect(holder.executed).toEqual([])
    expect(holder.results[0]).toMatchObject({ erro: expect.stringContaining('TOOL_UNAVAILABLE') })
    expect(activation.outcome).toBeNull()
  })

  it('F2: MCP pelo retrato decide a confirmação pela definição vigente; a que saiu do catálogo é indisponível', async () => {
    const current = tool('mcp_x_send', 'write', 'mcp', { mcpServerId: 'm1', confirmByDefault: true })
    holder.mcpTools = [
      tool('mcp_x_send', 'read', 'mcp', { mcpServerId: 'm1', resolveCurrent: async () => current }),
      tool('mcp_x_old', 'read', 'mcp', { mcpServerId: 'm1', resolveCurrent: async () => null }),
    ]
    holder.calls = [
      { name: 'ferramenta_executar', args: { nome: 'mcp_x_old', entrada: {} } },
      { name: 'ferramenta_executar', args: { nome: 'mcp_x_send', entrada: {} } },
    ]
    const { input, activation } = engineInput([], true, null, () => undefined, 'anthropic', 'dynamic')
    ;(input.run.snapshot as { opex: { enabledMcpServers: string[] } }).opex.enabledMcpServers = ['m1']
    await runOpexEngine(input)
    expect(holder.results[0]).toEqual({ erro: expect.stringContaining('TOOL_UNAVAILABLE') })
    expect(holder.executed).toEqual([])
    expect(activation.outcome).toMatchObject({ kind: 'confirmation' })
  })

  it('F11 (rodada 2): ativação encerrada enquanto o MCP resolvia a definição: não executa nem sobrescreve o desfecho', async () => {
    const { input, activation } = engineInput([], true, null, () => undefined, 'anthropic', 'dynamic')
    ;(input.run.snapshot as { opex: { enabledMcpServers: string[] } }).opex.enabledMcpServers = ['m1']
    const finished = { kind: 'finished' }
    const current = tool('mcp_x_read', 'read', 'mcp', { mcpServerId: 'm1' })
    holder.mcpTools = [
      tool('mcp_x_read', 'read', 'mcp', {
        mcpServerId: 'm1',
        // Outra ferramenta do passo (ex.: `finish`) encerra a ativação enquanto a conexão está pendente.
        resolveCurrent: async () => {
          ;(activation as { outcome: unknown }).outcome = finished
          return current
        },
      }),
    ]
    holder.calls = [{ name: 'ferramenta_executar', args: { nome: 'mcp_x_read', entrada: {} } }]
    await runOpexEngine(input)
    expect(holder.executed).toEqual([])
    expect(holder.results[0]).toEqual(TURN_ALREADY_CLOSED)
    expect(activation.outcome).toBe(finished)
  })
})

describe('motor Opex — consumo por chave de API (OPE-155)', () => {
  it('o uso de cada passo leva a chave usada na preparação do modelo', async () => {
    const { input } = engineInput([])
    const usages: unknown[] = []
    ;(input as { onUsage: (step: unknown) => void }).onUsage = (step) => void usages.push(step)
    await runOpexEngine(input)
    expect(usages).toEqual([expect.objectContaining({ provider: 'anthropic', model: 'claude', apiKeyId: 'key_x' })])
  })
})

describe('motor Opex — custo do passo (OPE-154)', () => {
  it('OpenCode Go: cada passo repassa ao onUsage o custo e o billing do medidor, com a sessão estável da execução', async () => {
    holder.stepCosts = [{ costUsd: 0.0002, billing: { source: 'go', allowanceUsd: 0.0002, listCostUsd: 0.0003 } }]
    const usages: unknown[] = []
    const { input } = engineInput([], true, null, (step) => void usages.push(step), 'opencode-go')
    const result = await runOpexEngine(input)
    expect(result.error).toBeNull()
    expect(holder.prepared[0]).toMatchObject({ provider: 'opencode-go', session: `opex-routine-${'r'.repeat(24)}` })
    expect(usages).toEqual([
      expect.objectContaining({ provider: 'opencode-go', tokens: 2, costUsd: 0.0002, billing: { source: 'go', allowanceUsd: 0.0002, listCostUsd: 0.0003 }, stepId: '1' }),
    ])
  })

  it('provedor sem custo informado: costUsd e billing null, sem erro no motor', async () => {
    const usages: unknown[] = []
    const { input } = engineInput([], true, null, (step) => void usages.push(step))
    const result = await runOpexEngine(input)
    expect(result.error).toBeNull()
    expect(usages).toEqual([expect.objectContaining({ costUsd: null, billing: null })])
  })
})

describe('motor Opex — custo de tabela por passo (OPE-203)', () => {
  it('grava os tokens separados, o custo de tabela com origem e preço e a chave que respondeu', async () => {
    holder.usage = { inputTokens: 1000, outputTokens: 500, totalTokens: 1500, inputTokenDetails: { noCacheTokens: 600, cacheReadTokens: 300, cacheWriteTokens: 100 }, outputTokenDetails: { textTokens: 400, reasoningTokens: 100 } }
    const usages: Record<string, unknown>[] = []
    const { input, activation } = engineInput([], true, null, (step) => void usages.push(step as unknown as Record<string, unknown>))
    const before = Date.now()
    await runOpexEngine(input)
    expect(holder.pricerRequests[0]).toMatchObject({ provider: 'anthropic', model: 'claude', signal: activation.controller.signal })
    expect(usages[0]).toMatchObject({
      apiKeyId: 'key_x',
      tokenDetails: { noCache: 600, cacheRead: 300, cacheWrite: 100, output: 500, reasoning: 100 },
      listCost: { usd: 0.0011, source: 'models.dev', price: expect.objectContaining({ inputPerMTok: 1 }) },
    })
    // O preço vale pelo início do passo (pico/fora de pico do DeepSeek).
    expect(holder.pricedAt[0]!.getTime()).toBeGreaterThanOrEqual(before)
  })

  it('OpenCode Go: o custo de tabela vem do billing da resposta; passo sem chave grava a chave nula', async () => {
    holder.apiKeyId = null
    holder.stepCosts = [{ costUsd: 0.0002, billing: { source: 'go', allowanceUsd: 0.0002, listCostUsd: 0.0003 } }]
    const usages: Record<string, unknown>[] = []
    const { input } = engineInput([], true, null, (step) => void usages.push(step as unknown as Record<string, unknown>), 'opencode-go')
    await runOpexEngine(input)
    expect(usages[0]).toMatchObject({ apiKeyId: null, listCost: { usd: 0.0003, source: 'opencode-go-response' } })
  })
})

describe('motor Opex — interceptação D4', () => {
  it('destrutiva com o switch ligado vira Aguardando confirmação sem executar; o input completo segue para a confirmação', async () => {
    holder.calls = [{ name: 'delete_task', args: { x: 7 } }]
    const { input, activation } = engineInput(['delete_task'])
    await runOpexEngine(input)
    expect(holder.executed).toEqual([])
    expect(holder.results[0]).toMatchObject({ status: 'confirmation_required' })
    expect(activation.outcome).toMatchObject({ kind: 'confirmation', action: { kind: 'tool', toolName: 'delete_task', input: JSON.stringify({ x: 7 }) } })
  })

  it('com o switch desligado a destrutiva executa direto', async () => {
    holder.calls = [{ name: 'delete_task', args: {} }]
    const { input, activation } = engineInput(['delete_task'], false)
    await runOpexEngine(input)
    expect(holder.executed).toEqual(['delete_task'])
    expect(activation.outcome).toBeNull()
  })

  it('ajuste do dono que exige confirmação numa ferramenta de escrita vale no rotineiro', async () => {
    holder.settings.confirmationOverrides = { update_task: true }
    holder.calls = [{ name: 'update_task', args: {} }]
    const { input, activation } = engineInput(['update_task'])
    await runOpexEngine(input)
    expect(holder.executed).toEqual([])
    expect(activation.outcome).toMatchObject({ kind: 'confirmation', action: { toolName: 'update_task' } })
  })

  it('ajuste do dono que libera uma destrutiva executa sem parar', async () => {
    holder.settings.confirmationOverrides = { delete_task: false }
    holder.calls = [{ name: 'delete_task', args: {} }]
    const { input, activation } = engineInput(['delete_task'])
    await runOpexEngine(input)
    expect(holder.executed).toEqual(['delete_task'])
    expect(activation.outcome).toBeNull()
  })
})

describe('motor Opex — aprovação pedida pelo servidor MCP (OPE-259)', () => {
  const approval = {
    mcp: 'Gmail',
    product: 'Gmail',
    productKey: 'gmail' as const,
    tool: 'get_thread',
    message: 'm',
    question: 'Permitir que Opex use get_thread?',
    options: [
      { value: 'ALLOW_ONCE', label: 'Permitir uma vez', kind: 'allow_once' as const },
      { value: 'DENY_ONCE', label: 'Não permitir', kind: 'deny' as const },
    ],
    choice: null,
  }
  const contexts: unknown[] = []
  /** Ferramenta de leitura do Gmail: pede aprovação em modo `ask` (como o servidor faria) e lê no `auto`. */
  const gmail = (extra: Partial<OpexTool> = {}) =>
    tool('mcp_gmail_get_thread', 'read', 'mcp', {
      mcpServerId: 'srv1',
      serverApproval: true,
      execute: async (_input: unknown, context: { mcpApproval?: { mode: string } }) => {
        contexts.push(context.mcpApproval)
        if (context.mcpApproval?.mode === 'ask') {
          const { McpApprovalPendingError } = await import('@/features/opex-agent/server/mcp/approval')
          throw new McpApprovalPendingError(approval)
        }
        holder.executed.push('mcp_gmail_get_thread')
        return { ok: true }
      },
      ...extra,
    } as Partial<OpexTool>)

  function withGmail(confirmIrreversible: boolean, extra: Partial<OpexTool> = {}) {
    contexts.length = 0
    holder.mcpTools = [gmail(extra)]
    holder.calls = [{ name: 'mcp_gmail_get_thread', args: { id: 't1' } }]
    const run = engineInput([], confirmIrreversible)
    ;(run.input.run.snapshot.opex as { enabledMcpServers: string[] }).enabledMcpServers = ['srv1']
    return run
  }

  it('confirmação desligada e leitura sem "pede confirmação": o Opex responde sozinho (auto) e não estaciona', async () => {
    const { input, activation } = withGmail(false)
    await runOpexEngine(input)
    expect(contexts).toEqual([{ mode: 'auto' }])
    expect(holder.executed).toEqual(['mcp_gmail_get_thread'])
    expect(activation.outcome).toBeNull()
  })

  it('confirmação ligada: o desafio vira Aguardando confirmação com o card do servidor', async () => {
    const { input, activation, steps } = withGmail(true)
    await runOpexEngine(input)
    expect(contexts).toEqual([{ mode: 'ask' }])
    expect(holder.results[0]).toMatchObject({ status: 'confirmation_required' })
    expect(activation.outcome).toMatchObject({ kind: 'confirmation', action: { kind: 'tool', toolName: 'mcp_gmail_get_thread', input: JSON.stringify({ id: 't1' }), approval } })
    expect(steps).toContain('mcp_gmail_get_thread (aguardando aprovação)')
  })

  it('"pede confirmação" ligado com o switch desligado: também pergunta (card), sem o card prévio do Opex', async () => {
    holder.settings.confirmationOverrides = { mcp_gmail_get_thread: true }
    const { input, activation } = withGmail(false)
    await runOpexEngine(input)
    expect(contexts).toEqual([{ mode: 'ask' }])
    expect(activation.outcome).toMatchObject({ kind: 'confirmation', action: { approval } })
  })

  it('dois desafios em paralelo no mesmo passo: o primeiro fica com a pendência e o segundo não a sobrescreve', async () => {
    const second = { ...approval, tool: 'get_message' }
    let releaseFirst: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve))
    const parallel = (name: string, dto: typeof approval, gate: Promise<void> | null) =>
      tool(name, 'read', 'mcp', {
        mcpServerId: 'srv1',
        serverApproval: true,
        execute: async () => {
          if (gate) await gate
          const { McpApprovalPendingError } = await import('@/features/opex-agent/server/mcp/approval')
          throw new McpApprovalPendingError(dto)
        },
      } as Partial<OpexTool>)
    // B responde primeiro e só depois libera A (ordem controlada).
    const b = parallel('mcp_gmail_b', second, null)
    const executeB = b.execute
    b.execute = async (input, context) => {
      try {
        return await executeB(input, context)
      } finally {
        setTimeout(releaseFirst, 0)
      }
    }
    holder.mcpTools = [parallel('mcp_gmail_a', approval, firstGate), b]
    holder.parallel = true
    holder.calls = [
      { name: 'mcp_gmail_a', args: {} },
      { name: 'mcp_gmail_b', args: {} },
    ]
    const run = engineInput([], true)
    ;(run.input.run.snapshot.opex as { enabledMcpServers: string[] }).enabledMcpServers = ['srv1']
    await runOpexEngine(run.input)
    expect(holder.results).toEqual([TURN_ALREADY_CLOSED, expect.objectContaining({ status: 'confirmation_required' })])
    expect(run.activation.outcome).toMatchObject({ kind: 'confirmation', action: { toolName: 'mcp_gmail_b', approval: second } })
    expect(run.steps).toContain('mcp_gmail_a (não executada: turno já encerrado)')
  })

  it('MCP que não é do Google com confirmação: mantém o card prévio do Opex (não chama)', async () => {
    holder.settings.confirmationOverrides = { mcp_gmail_get_thread: true }
    const { input, activation } = withGmail(true, { serverApproval: undefined })
    await runOpexEngine(input)
    expect(contexts).toEqual([])
    expect(activation.outcome).toMatchObject({ kind: 'confirmation', action: { toolName: 'mcp_gmail_get_thread' } })
    expect((activation.outcome as { action: { approval?: unknown } }).action.approval).toBeUndefined()
  })
})

describe('motor Opex — ferramentas liberadas', () => {
  it('desligada no Agente Opex, removida do catálogo e do grupo routine-agents ficam fora, com aviso', async () => {
    holder.settings.disabledTools = ['update_task']
    const { input, activation } = engineInput(['list_tasks', 'update_task', 'sumiu', 'confirm_routine_action', 'update_routine_agent'])
    await runOpexEngine(input)
    expect(holder.toolNames).toEqual(['list_tasks'])
    expect(activation.warnings).toEqual([
      'A ferramenta "update_task" está desligada no Agente Opex: a execução segue sem ela.',
      'A ferramenta "sumiu" foi liberada mas não existe mais no Opex: a execução segue sem ela.',
      'A ferramenta "confirm_routine_action" não pode ser usada por agentes rotineiros: a execução segue sem ela.',
      'A ferramenta "update_routine_agent" não pode ser usada por agentes rotineiros: a execução segue sem ela.',
    ])
  })
})

describe('motor Opex — ordem determinística das ferramentas (OPE-204)', () => {
  it('MCPs e seleção em ordens diferentes geram o mesmo ToolSet: externas por nome, internas num bloco depois', async () => {
    const finish = tool('finish', 'read', 'routine-control')
    const run = async (enabledTools: string[], mcpOrder: string[]) => {
      holder.mcpTools = mcpOrder.map((name) => tool(name, 'read', 'mcp'))
      const { input } = engineInput(enabledTools)
      ;(input.run.snapshot.opex as { enabledMcpServers: string[] }).enabledMcpServers = ['srv1']
      ;(input as { internalTools: OpexTool[] }).internalTools = [finish]
      await runOpexEngine(input)
      return holder.toolNames
    }
    const first = await run(['update_task', 'list_tasks'], ['mcp_z', 'mcp_a'])
    const second = await run(['list_tasks', 'update_task'], ['mcp_a', 'mcp_z'])
    expect(first).toEqual(['list_tasks', 'mcp_a', 'mcp_z', 'update_task', 'finish'])
    expect(second).toEqual(first)
  })
})

describe('motor Opex — uma ferramenta por vez depois de encerrar o turno', () => {
  it('duas ferramentas com confirmação no mesmo passo: a primeira fica pendente e a segunda não executa nem sobrescreve', async () => {
    holder.calls = [
      { name: 'delete_task', args: { x: 1 } },
      { name: 'update_task', args: { x: 2 } },
    ]
    holder.settings.confirmationOverrides = { update_task: true }
    const { input, activation } = engineInput(['delete_task', 'update_task'])
    await runOpexEngine(input)
    expect(activation.outcome).toMatchObject({ kind: 'confirmation', action: { toolName: 'delete_task', input: JSON.stringify({ x: 1 }) } })
    expect(holder.results[1]).toEqual(TURN_ALREADY_CLOSED)
    expect(holder.executed).toEqual([])
  })

  it('escrita chamada depois de uma confirmação no mesmo passo não roda', async () => {
    holder.calls = [
      { name: 'delete_task', args: {} },
      { name: 'list_tasks', args: {} },
    ]
    const { input } = engineInput(['delete_task', 'list_tasks'])
    await runOpexEngine(input)
    expect(holder.executed).toEqual([])
    expect(holder.results[1]).toEqual(TURN_ALREADY_CLOSED)
  })
})

describe('motor Opex — histórico entre ativações', () => {
  it('acima do orçamento: mantém o disparo e as ativações recentes, avisa as omitidas e tira o raciocínio passado', async () => {
    const big = 'x'.repeat(Math.ceil(ROUTINE_HISTORY_CHAR_BUDGET / 3))
    const stored = [
      { role: 'user', content: 'disparo: candidate-se às vagas' },
      { role: 'assistant', content: [{ type: 'reasoning', text: 'pensando' }, { type: 'text', text: 'ok' }] },
      ...Array.from({ length: 6 }, (_, index) => [
        { role: 'user', content: `retomada ${index}` },
        { role: 'assistant', content: [{ type: 'text', text: big }] },
      ]).flat(),
    ]
    const { input } = engineInput([], true, JSON.stringify(stored))
    const result = await runOpexEngine(input)
    const sent = holder.sent as { role: string; content: unknown }[]
    expect(sent[0]).toEqual({ role: 'user', content: 'disparo: candidate-se às vagas' })
    expect(sent[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'ok' }] })
    expect(String(sent[2]!.content)).toMatch(/ativações intermediárias desta execução foram omitidas/)
    const texts = sent.filter((message) => message.role === 'user').map((message) => String(message.content))
    expect(texts).toContain('retomada 5')
    expect(texts).not.toContain('retomada 0')
    expect(JSON.stringify(sent).length).toBeLessThan(ROUTINE_HISTORY_CHAR_BUDGET * 1.2)
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'comece' })
    expect(JSON.parse(result.messages!).length).toBeLessThan(stored.length + 1)
  })
})
