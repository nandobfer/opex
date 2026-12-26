import { describe, expect, it } from 'vitest'
import { ATTACHMENT_CLEANUP_JOB_ID, BUILDER_MACHINE_CLEANUP_JOB_ID, OPEX_FILES_CLEANUP_JOB_ID, OPENCODE_QUOTA_JOB_ID, HOST_METRICS_JOB_ID, OPENCODE_ACCOUNTS_JOB_ID, DEFAULT_CRON_JOBS, TASK_TAGS_CONCLUDED_JOB_ID, cronJobIntegration } from "@/features/integrations/registry/jobs"
import { HEALTH_CHECK_JOB_ID, defaultSwaggerUrl, isCardManagedField } from "@nandobfer/integracoes"
import { IN_DEVELOPMENT_INTEGRATIONS, INTEGRATIONS, INTEGRATIONS_BASE_PATH, INTEGRATION_IDS, getInDevelopmentIntegration, getIntegrationDef, hasCustomIntegrationPath, integrationPath, integrationsRegistry, isIntegrationId } from "@/features/integrations/registry/definitions"

describe('catálogo de integrações', () => {
  it('traz exatamente as integrações ativas', () => {
    const ids = ['pusher', 'internal_api', 'crons', 'github', 'ai_providers', 'ai', 'ai_opencode', 'ai_gemini', 'ai_anthropic', 'ai_openai', 'ai_deepseek', 'ai_opencode_go', 'ai_command_code', 'ai_jev', 'ai_vercel_gateway', 'orcamentos', 'smtp', 'storage_s3', 'builder_machine', 'engramind', 'evolution-api', 'fx_ptax', 'models_dev', 'gotenberg', 'telemetria']
    expect([...INTEGRATION_IDS]).toEqual(ids)
    expect(INTEGRATIONS.map((def) => def.id)).toEqual(ids)
    expect(isIntegrationId('pusher')).toBe(true)
    expect(isIntegrationId('whatsapp_orchestrator')).toBe(false)
  })

  it('Cotação do dólar e Preços de modelos são abas de Provedores de IA: fora da lista principal, mesmos ids (OPE-263)', () => {
    const registry = integrationsRegistry
    expect(registry.topLevel().map((def) => def.id)).not.toContain('fx_ptax')
    expect(registry.topLevel().map((def) => def.id)).not.toContain('models_dev')
    expect(getIntegrationDef('fx_ptax')).toMatchObject({ parent: 'ai_providers', hostTab: 'cotacao-dolar', publicFields: [expect.objectContaining({ key: 'baseUrl' })] })
    expect(getIntegrationDef('models_dev')).toMatchObject({ parent: 'ai_providers', hostTab: 'precos-modelos', publicFields: [expect.objectContaining({ key: 'apiUrl' })] })
    expect(integrationPath('fx_ptax')).toBe('/integracoes/provedores-ia?aba=cotacao-dolar')
    expect(registry.cronJobs().map((item) => item.job.id)).toContain('fx-ptax-daily')
  })

  it('Builder Machine: ativada pelo campo "Integração ativa" (nasce desligada), chave privada só pelo card, sem .env', () => {
    const def = getIntegrationDef('builder_machine')
    expect(def).toMatchObject({ name: 'Builder Machine', streamsDebugOverPusher: true })
    expect(def).not.toHaveProperty('defaultEnvironment')
    expect(def.publicFields).toEqual([expect.objectContaining({ key: 'active', kind: 'boolean', defaultValue: false, label: 'Integração ativa' })])
    expect(def.secretFields).toEqual([{ key: 'sshPrivateKey', label: 'Chave privada do servidor', group: 'card' }])
    expect([...def.publicFields, ...def.secretFields].every((field) => !field.env)).toBe(true)
  })

  it('limpeza da Builder Machine: diária às 03:00, nasce desligada (a ativação liga) e pertence à integração', () => {
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === BUILDER_MACHINE_CLEANUP_JOB_ID)).toMatchObject({ kind: 'internal', enabled: false, schedule: { type: 'daily', time: '03:00' } })
    expect(cronJobIntegration(BUILDER_MACHINE_CLEANUP_JOB_ID)).toBe('builder_machine')
    expect(cronJobIntegration(HEALTH_CHECK_JOB_ID)).toBeNull()
  })

  it('Google Drive aparece como Em desenvolvimento, sem definição configurável', () => {
    expect(IN_DEVELOPMENT_INTEGRATIONS.map((item) => [item.id, item.name])).toEqual([['google_drive', 'Google Drive']])
    expect(getInDevelopmentIntegration('archflow')).toBeUndefined()
    expect(getInDevelopmentIntegration('google_drive')?.description).toBe(
      'Fonte de tarefas a partir de planilhas do Google Sheets',
    )
    for (const item of IN_DEVELOPMENT_INTEGRATIONS) {
      expect(getIntegrationDef(item.id)).toBeUndefined()
      expect(getInDevelopmentIntegration(item.id)).toBe(item)
      expect('viewKey' in item).toBe(false)
    }
  })

  it('páginas das integrações ficam em /integracoes', () => {
    expect(INTEGRATIONS_BASE_PATH).toBe('/integracoes')
    expect(integrationPath('crons')).toBe('/integracoes/crons')
  })

  it('API interna: sem campos nem segredos e com documentação gerenciada', () => {
    const def = getIntegrationDef('internal_api')
    expect(def.name).toBe('API interna')
    expect(def.publicFields).toEqual([])
    expect(def.secretFields).toEqual([])
    expect(def.managedSwaggerPath).toBe('/api/openapi.json')
    expect(def.explorer?.baseUrlField).toBe('internal')
  })

  it('o Pusher não retransmite os próprios logs de debug pelo Pusher', () => {
    expect(INTEGRATIONS.filter((def) => !def.streamsDebugOverPusher).map((def) => def.id)).toEqual(['pusher'])
  })

  it('rotinas padrão: status, GitHub, PRs do agêntico (2 min), fila do agêntico (1 min), resumos de IA (2 min), tags de IA (3 min), tags das concluídas (1 h, desligada), anexos abandonados (30 min), resumo diário dos agentes (1 h) e quota do OpenCode (1 min)', () => {
    expect(DEFAULT_CRON_JOBS.map((job) => job.id)).toEqual([HEALTH_CHECK_JOB_ID, 'github-issue-sync', 'agentic-pr-watch', 'agentic-queue-pump', 'ai-task-summary', 'ai-task-tags', TASK_TAGS_CONCLUDED_JOB_ID, ATTACHMENT_CLEANUP_JOB_ID, OPEX_FILES_CLEANUP_JOB_ID, 'agent-usage-daily', OPENCODE_QUOTA_JOB_ID, 'opencode-go-usage-refresh', 'command-code-usage-refresh', 'fx-ptax-daily', 'ai-subscription-days', HOST_METRICS_JOB_ID, OPENCODE_ACCOUNTS_JOB_ID, BUILDER_MACHINE_CLEANUP_JOB_ID, 'environments-registry-cleanup', 'opencode-sessions-cleanup', 'opex-agent-sessions-cleanup', 'maddox-agent-sessions-cleanup', 'engramind-pending-writes', 'epics-sync', 'observability-rollup', 'prognostic-sweep', 'prognostic-monitor','agentic-verifications'])
    expect(DEFAULT_CRON_JOBS[1]).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 2 } })
    expect(DEFAULT_CRON_JOBS[2]).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 2 } })
    expect(DEFAULT_CRON_JOBS[3]).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 1 } })
    expect(DEFAULT_CRON_JOBS[4]).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 2 } })
    expect(DEFAULT_CRON_JOBS[5]).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 3 } })
    expect(DEFAULT_CRON_JOBS[6]).toMatchObject({ kind: 'internal', enabled: false, scope: 'pending', schedule: { type: 'interval', minutes: 60 } })
    expect(DEFAULT_CRON_JOBS[7]).toMatchObject({ id: ATTACHMENT_CLEANUP_JOB_ID, kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 30 } })
    expect(DEFAULT_CRON_JOBS[8]).toMatchObject({ id: OPEX_FILES_CLEANUP_JOB_ID, kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 60 } })
    expect(DEFAULT_CRON_JOBS[9]).toMatchObject({ id: 'agent-usage-daily', kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 60 } })
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === OPENCODE_QUOTA_JOB_ID)).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 1 } })
    expect(cronJobIntegration(OPENCODE_QUOTA_JOB_ID)).toBeNull()
    // OPE-167: assinatura OpenCode Go (Console) a cada 5 minutos, ligada e sem integração dona.
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === 'opencode-go-usage-refresh')).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 5 } })
    expect(cronJobIntegration('opencode-go-usage-refresh')).toBeNull()
    // OPE-190: assinatura Command Code (API da CLI) a cada 5 minutos, ligada e sem integração dona.
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === 'command-code-usage-refresh')).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 5 } })
    expect(cronJobIntegration('command-code-usage-refresh')).toBeNull()
    // OPE-145: recursos do servidor a cada 10 segundos, ligada.
    // OPE-203: PTAX a cada 3 h e o uso diário das assinaturas a cada 30 min, ligadas.
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === 'fx-ptax-daily')).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 180 } })
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === 'ai-subscription-days')).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', minutes: 30 } })
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === HOST_METRICS_JOB_ID)).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', seconds: 10 } })
    expect(DEFAULT_CRON_JOBS.find((job) => job.id === OPENCODE_ACCOUNTS_JOB_ID)).toMatchObject({ kind: 'internal', enabled: true, schedule: { type: 'interval', seconds: 15 } })
    const jobs = getIntegrationDef('crons').publicFields.find((field) => field.key === 'jobs')?.defaultValue
    expect(jobs).toEqual(DEFAULT_CRON_JOBS)
  })

  it('OpenCode: motivo do botão Atualizar da quota (manual por padrão), sem arquivo de export nem .env', () => {
    const fields = getIntegrationDef('ai_opencode').publicFields
    expect(fields.find((field) => field.key === 'quotaRefreshReason')).toMatchObject({ kind: 'segmented', defaultValue: 'manual', options: [{ value: 'manual' }, { value: 'poll' }] })
    expect(fields.find((field) => field.key === 'quotaRefreshReason')?.env).toBeUndefined()
    expect(fields.some((field) => field.key === 'quotaExportPath')).toBe(false)
  })

  it('GitHub: token privado obrigatório, URL da API e comentário ligados por padrão, sem .env', () => {
    const def = getIntegrationDef('github')
    expect([...def.publicFields, ...def.secretFields].every((field) => !field.env)).toBe(true)
    expect(def.secretFields).toEqual([expect.objectContaining({ key: 'token', required: true })])
    expect(def.publicFields.find((field) => field.key === 'apiUrl')?.defaultValue).toBe('https://api.github.com')
    expect(def.publicFields.find((field) => field.key === 'commentOnCreate')?.defaultValue).toBe(true)
  })

  it('OPE-230: Provedores de IA (hub com os provedores filhos) e Agentes (`ai`, sem provedores), sem .env', () => {
    expect(getIntegrationDef('ai').name).toBe('Agentes')
    expect(integrationPath('ai')).toBe('/integracoes/ia')
    expect(getIntegrationDef('ai_providers').name).toBe('Provedores de IA')
    expect(integrationPath('ai_providers')).toBe('/integracoes/provedores-ia')
    expect(integrationPath('ai_opencode')).toBe('/integracoes/provedores-ia/opencode')
    expect(integrationPath('ai_gemini')).toBe('/integracoes/provedores-ia/gemini')
    expect(integrationPath('ai_anthropic')).toBe('/integracoes/provedores-ia/anthropic')
    expect(integrationPath('ai_openai')).toBe('/integracoes/provedores-ia/openai')
    expect(integrationPath('ai_deepseek')).toBe('/integracoes/provedores-ia/deepseek')
    expect(integrationPath('ai_opencode_go')).toBe('/integracoes/provedores-ia/opencode-go')
    expect(integrationPath('ai_jev')).toBe('/integracoes/provedores-ia/jev')
    expect(hasCustomIntegrationPath('ai_opencode')).toBe(true)
    expect(hasCustomIntegrationPath('github')).toBe(false)
    expect(INTEGRATIONS.filter((def) => def.parent).map((def) => [def.id, def.parent])).toEqual([
      ['ai_opencode', 'ai_providers'],
      ['ai_gemini', 'ai_providers'],
      ['ai_anthropic', 'ai_providers'],
      ['ai_openai', 'ai_providers'],
      ['ai_deepseek', 'ai_providers'],
      ['ai_opencode_go', 'ai_providers'],
      ['ai_command_code', 'ai_providers'],
      ['ai_jev', 'ai_providers'],
      ['ai_vercel_gateway', 'ai_providers'],
      // Abas hospedadas de Provedores de IA (OPE-263).
      ['fx_ptax', 'ai_providers'],
      ['models_dev', 'ai_providers'],
    ])
    for (const id of ['ai_providers', 'ai', 'ai_opencode', 'ai_gemini', 'ai_anthropic', 'ai_openai', 'ai_deepseek', 'ai_opencode_go', 'ai_command_code', 'ai_jev', 'ai_vercel_gateway'] as const) {
      const def = getIntegrationDef(id)
      expect([...def.publicFields, ...def.secretFields].every((field) => !field.env)).toBe(true)
    }
    expect(getIntegrationDef('ai_opencode').secretFields).toEqual([expect.objectContaining({ key: 'password', required: true }), expect.objectContaining({ key: 'sshPrivateKey', multiline: true })])
    // Acesso SSH (só ciclo de vida do serviço, aba Controles): opcional, sem .env.
    expect(getIntegrationDef('ai_opencode').publicFields.filter((field) => field.key.startsWith('ssh') || field.key === 'opencodeBin').map((field) => [field.key, Boolean(field.required)])).toEqual([
      ['sshHost', false],
      ['sshPort', false],
      ['sshUser', false],
      ['opencodeBin', false],
      ['sshHostFingerprint', false],
    ])
    for (const id of ['ai_gemini', 'ai_anthropic', 'ai_openai', 'ai_deepseek', 'ai_opencode_go', 'ai_command_code', 'ai_vercel_gateway'] as const) {
      expect(getIntegrationDef(id).secretFields).toEqual([expect.objectContaining({ key: 'apiKey', required: true })])
    }
    expect(getIntegrationDef('ai_jev').secretFields).toEqual([expect.objectContaining({ key: 'apiKey', required: true })])
    expect(getIntegrationDef('ai_jev').publicFields).toEqual([])
    // OpenCode Go: só a chave oc_sk_… como segredo, sem campo público (a URL do gateway é fixa).
    expect(getIntegrationDef('ai_opencode_go')).toMatchObject({ name: 'OpenCode Go', source: 'library', publicFields: [] })
    // Command Code (OPE-190): só a chave do Studio no chaveiro, sem campo público (a URL da Provider API é fixa).
    expect(getIntegrationDef('ai_command_code')).toMatchObject({ name: 'Command Code', source: 'library', publicFields: [], secretFields: [expect.objectContaining({ key: 'apiKey', keyRing: true })] })
    expect(integrationPath('ai_command_code')).toBe('/integracoes/provedores-ia/command-code')
  })

  it('SMTP e Storage S3: campos, defaults e sem .env', () => {
    const smtp = getIntegrationDef('smtp')
    expect(smtp.name).toBe('SMTP')
    expect(integrationPath('smtp')).toBe('/integracoes/smtp')
    expect([...smtp.publicFields, ...smtp.secretFields].every((field) => !field.env)).toBe(true)
    expect(smtp.publicFields.find((field) => field.key === 'host')).toMatchObject({ required: true })
    expect(smtp.publicFields.find((field) => field.key === 'port')?.defaultValue).toBe(587)
    expect(smtp.secretFields).toEqual([expect.objectContaining({ key: 'password' })])

    const s3 = getIntegrationDef('storage_s3')
    expect(s3.name).toBe('Storage S3')
    expect(integrationPath('storage_s3')).toBe('/integracoes/storage_s3')
    expect([...s3.publicFields, ...s3.secretFields].every((field) => !field.env)).toBe(true)
    expect(s3.publicFields.find((field) => field.key === 'endpoint')).toMatchObject({ kind: 'url', required: true })
    expect(s3.publicFields.find((field) => field.key === 'region')?.defaultValue).toBe('us-east-1')
    expect(s3.publicFields.find((field) => field.key === 'bucket')?.defaultValue).toBe('default')
    expect(s3.publicFields.find((field) => field.key === 'signedUrlExpiresSeconds')?.defaultValue).toBe(3600)
    expect(s3.secretFields.map((field) => field.key)).toEqual(['accessKey', 'secretKey'])
  })

  it('isCardManagedField só reconhece o grupo "card"', () => {
    expect(isCardManagedField({ group: 'card' })).toBe(true)
    expect(isCardManagedField({})).toBe(false)
  })
})

describe('documentação padrão do serviço (defaultSwagger)', () => {
  it('Engramind: a URL base salva + /openapi.json, sem barra dupla; sem URL base não há padrão', () => {
    const def = getIntegrationDef('engramind')
    expect(def.explorer?.baseUrlField).toBe('baseUrl')
    expect(defaultSwaggerUrl(def, { baseUrl: 'http://engramind-api:8000/' })).toBe('http://engramind-api:8000/openapi.json')
    expect(defaultSwaggerUrl(def, { baseUrl: '  ' })).toBeUndefined()
    expect(defaultSwaggerUrl(getIntegrationDef('github'), { baseUrl: 'http://x' })).toBeUndefined()
  })
})
