import { describe, expect, it } from 'vitest'
import { AGENT_USAGE_DAILY_JOB_ID, AGENTIC_PR_WATCH_JOB_ID, AGENTIC_QUEUE_JOB_ID, ATTACHMENT_CLEANUP_JOB_ID, BUILDER_MACHINE_CLEANUP_JOB_ID, DEFAULT_CRON_JOBS, GITHUB_ISSUE_SYNC_JOB_ID, OPEX_FILES_CLEANUP_JOB_ID, OPENCODE_QUOTA_JOB_ID, OPENCODE_GO_USAGE_JOB_ID, COMMAND_CODE_USAGE_JOB_ID, FX_PTAX_JOB_ID, AI_SUBSCRIPTION_DAYS_JOB_ID, HOST_METRICS_JOB_ID, OPENCODE_ACCOUNTS_JOB_ID, ENGRAMIND_PENDING_WRITES_JOB_ID, ENVIRONMENTS_REGISTRY_CLEANUP_JOB_ID, EPICS_SYNC_JOB_ID, MADDOX_AGENT_SESSIONS_CLEANUP_JOB_ID, OBSERVABILITY_ROLLUP_JOB_ID, OPENCODE_SESSIONS_CLEANUP_JOB_ID, OPEX_AGENT_SESSIONS_CLEANUP_JOB_ID, PROGNOSTIC_MONITOR_JOB_ID, PROGNOSTIC_SWEEP_JOB_ID, TASK_SUMMARY_JOB_ID, TASK_TAGS_CONCLUDED_JOB_ID, TASK_TAGS_JOB_ID, VERIFICATION_JOB_ID } from "@/features/integrations/registry/jobs"
import { HEALTH_CHECK_JOB_ID, type CronJobConfig } from "@nandobfer/integracoes"
import { withBuiltInJobs } from "@nandobfer/integracoes/crons/server"

describe('rotinas internas nos Crons salvos', () => {
  it('sem lista salva, usa as rotinas padrão', () => {
    expect(withBuiltInJobs(undefined)).toEqual(DEFAULT_CRON_JOBS)
  })

  it('rotina interna que falta entra em quem já salvou os Crons; as salvas não mudam', () => {
    const saved: CronJobConfig[] = [
      { id: 'minha', label: 'HTTP', kind: 'http', path: '/api/routines/x', schedule: { type: 'daily', time: '03:00' }, enabled: true },
    ]
    const jobs = withBuiltInJobs(saved)
    expect(jobs[0]).toEqual(saved[0])
    expect(jobs.map((job) => job.id)).toEqual(['minha', HEALTH_CHECK_JOB_ID, GITHUB_ISSUE_SYNC_JOB_ID, AGENTIC_PR_WATCH_JOB_ID, AGENTIC_QUEUE_JOB_ID, TASK_SUMMARY_JOB_ID, TASK_TAGS_JOB_ID, TASK_TAGS_CONCLUDED_JOB_ID, ATTACHMENT_CLEANUP_JOB_ID, OPEX_FILES_CLEANUP_JOB_ID, AGENT_USAGE_DAILY_JOB_ID, OPENCODE_QUOTA_JOB_ID, OPENCODE_GO_USAGE_JOB_ID, COMMAND_CODE_USAGE_JOB_ID, FX_PTAX_JOB_ID, AI_SUBSCRIPTION_DAYS_JOB_ID, HOST_METRICS_JOB_ID, OPENCODE_ACCOUNTS_JOB_ID, BUILDER_MACHINE_CLEANUP_JOB_ID, ENVIRONMENTS_REGISTRY_CLEANUP_JOB_ID, OPENCODE_SESSIONS_CLEANUP_JOB_ID, OPEX_AGENT_SESSIONS_CLEANUP_JOB_ID, MADDOX_AGENT_SESSIONS_CLEANUP_JOB_ID, ENGRAMIND_PENDING_WRITES_JOB_ID, EPICS_SYNC_JOB_ID, OBSERVABILITY_ROLLUP_JOB_ID, PROGNOSTIC_SWEEP_JOB_ID, PROGNOSTIC_MONITOR_JOB_ID, VERIFICATION_JOB_ID])
    expect(jobs[1]).toEqual(DEFAULT_CRON_JOBS[0])
    expect(jobs[2]).toEqual(DEFAULT_CRON_JOBS[1])
    expect(jobs[3]).toEqual(DEFAULT_CRON_JOBS[2])
    expect(jobs[4]).toEqual(DEFAULT_CRON_JOBS[3])
    expect(jobs[5]).toEqual(DEFAULT_CRON_JOBS[4])
    expect(jobs[6]).toEqual(DEFAULT_CRON_JOBS[5])
    expect(jobs[7]).toEqual(DEFAULT_CRON_JOBS[6])
    expect(jobs[8]).toEqual(DEFAULT_CRON_JOBS[7])
    expect(jobs[9]).toEqual(DEFAULT_CRON_JOBS[8])
    expect(jobs[10]).toEqual(DEFAULT_CRON_JOBS[9])
    expect(jobs[11]).toEqual(DEFAULT_CRON_JOBS[10])
    // Assinatura OpenCode Go (OPE-167): entra ligada, a cada 5 minutos.
    expect(jobs[12]).toEqual(DEFAULT_CRON_JOBS[11])
    expect(jobs[12]).toMatchObject({ id: OPENCODE_GO_USAGE_JOB_ID, enabled: true, schedule: { type: 'interval', minutes: 5 } })
    // Assinatura Command Code (OPE-190): entra ligada, a cada 5 minutos.
    expect(jobs[13]).toEqual(DEFAULT_CRON_JOBS[12])
    expect(jobs[13]).toMatchObject({ id: COMMAND_CODE_USAGE_JOB_ID, enabled: true, schedule: { type: 'interval', minutes: 5 } })
    // OPE-203: PTAX e uso diário das assinaturas de IA entram ligadas.
    expect(jobs[14]).toMatchObject({ id: FX_PTAX_JOB_ID, enabled: true })
    expect(jobs[15]).toMatchObject({ id: AI_SUBSCRIPTION_DAYS_JOB_ID, enabled: true })
    // Recursos do servidor (OPE-145): entra ligada, a cada 10 segundos.
    expect(jobs[16]).toEqual(DEFAULT_CRON_JOBS[15])
    // Rotação das contas do OpenCode (OPE-224): entra ligada, a cada 15 segundos.
    expect(jobs[17]).toEqual(DEFAULT_CRON_JOBS[16])
    expect(jobs[17]).toMatchObject({ id: OPENCODE_ACCOUNTS_JOB_ID, enabled: true, schedule: { type: 'interval', seconds: 15 } })
    // Limpeza da Builder Machine entra desligada (a ativação da integração liga).
    expect(jobs[18]).toEqual({ ...DEFAULT_CRON_JOBS[17], enabled: false })
    // Limpeza do registry dos ambientes nasce desligada.
    expect(jobs[19]).toEqual({ ...DEFAULT_CRON_JOBS[18], enabled: false })
  })

  it('rotina interna já salva mantém a configuração do usuário', () => {
    const saved: CronJobConfig[] = [
      { id: HEALTH_CHECK_JOB_ID, label: 'Verificação', kind: 'internal', schedule: { type: 'interval', minutes: 10 }, enabled: false },
      { id: GITHUB_ISSUE_SYNC_JOB_ID, label: 'GitHub', kind: 'internal', schedule: { type: 'interval', minutes: 10 }, enabled: false },
      { id: AGENTIC_PR_WATCH_JOB_ID, label: 'PRs', kind: 'internal', schedule: { type: 'interval', minutes: 5 }, enabled: true },
      { id: AGENTIC_QUEUE_JOB_ID, label: 'Fila', kind: 'internal', schedule: { type: 'interval', minutes: 2 }, enabled: true },
      { id: TASK_SUMMARY_JOB_ID, label: 'Resumos', kind: 'internal', schedule: { type: 'interval', minutes: 2 }, enabled: true },
      { id: TASK_TAGS_JOB_ID, label: 'Tags', kind: 'internal', schedule: { type: 'interval', minutes: 3 }, enabled: true },
      { id: TASK_TAGS_CONCLUDED_JOB_ID, label: 'Tags concluídas', kind: 'internal', schedule: { type: 'interval', minutes: 60 }, enabled: false, scope: 'pending' },
      { id: ATTACHMENT_CLEANUP_JOB_ID, label: 'Anexos', kind: 'internal', schedule: { type: 'interval', minutes: 30 }, enabled: true },
      { id: OPEX_FILES_CLEANUP_JOB_ID, label: 'Arquivos do chat', kind: 'internal', schedule: { type: 'interval', minutes: 60 }, enabled: true },
      { id: AGENT_USAGE_DAILY_JOB_ID, label: 'Resumo diário dos agentes', kind: 'internal', schedule: { type: 'interval', minutes: 60 }, enabled: true },
      { id: OPENCODE_QUOTA_JOB_ID, label: 'Quota', kind: 'internal', schedule: { type: 'interval', minutes: 10 }, enabled: false },
      { id: OPENCODE_GO_USAGE_JOB_ID, label: 'Assinatura Go', kind: 'internal', schedule: { type: 'interval', minutes: 15 }, enabled: false },
      { id: COMMAND_CODE_USAGE_JOB_ID, label: 'Assinatura Command Code', kind: 'internal', schedule: { type: 'interval', minutes: 15 }, enabled: false },
      { id: FX_PTAX_JOB_ID, label: 'PTAX', kind: 'internal', schedule: { type: 'interval', minutes: 360 }, enabled: true },
      { id: AI_SUBSCRIPTION_DAYS_JOB_ID, label: 'Assinaturas de IA', kind: 'internal', schedule: { type: 'interval', minutes: 60 }, enabled: true },
      { id: HOST_METRICS_JOB_ID, label: 'Servidor', kind: 'internal', schedule: { type: 'interval', seconds: 30 }, enabled: false },
      { id: OPENCODE_ACCOUNTS_JOB_ID, label: 'Contas', kind: 'internal', schedule: { type: 'interval', seconds: 60 }, enabled: false },
      { id: BUILDER_MACHINE_CLEANUP_JOB_ID, label: 'Limpeza do PC', kind: 'internal', schedule: { type: 'daily', time: '04:00' }, enabled: true },
      { id: ENVIRONMENTS_REGISTRY_CLEANUP_JOB_ID, label: 'Registry', kind: 'internal', schedule: { type: 'daily', time: '05:00' }, enabled: true },
      { id: OPENCODE_SESSIONS_CLEANUP_JOB_ID, label: 'Sessões OpenCode', kind: 'internal', schedule: { type: 'daily', time: '06:00' }, enabled: true, retentionDays: 10 },
      { id: OPEX_AGENT_SESSIONS_CLEANUP_JOB_ID, label: 'Sessões Opex', kind: 'internal', schedule: { type: 'daily', time: '06:00' }, enabled: true, retentionDays: 15 },
      { id: MADDOX_AGENT_SESSIONS_CLEANUP_JOB_ID, label: 'Sessões Maddox', kind: 'internal', schedule: { type: 'daily', time: '06:00' }, enabled: false, retentionDays: 60 },
      { id: ENGRAMIND_PENDING_WRITES_JOB_ID, label: 'Pendências do Engramind', kind: 'internal', schedule: { type: 'interval', minutes: 5 }, enabled: true },
      { id: EPICS_SYNC_JOB_ID, label: 'Épicos', kind: 'internal', schedule: { type: 'interval', minutes: 10 }, enabled: true },
      { id: OBSERVABILITY_ROLLUP_JOB_ID, label: 'Observabilidade', kind: 'internal', schedule: { type: 'interval', minutes: 30 }, enabled: false },
      { id: PROGNOSTIC_SWEEP_JOB_ID, label: 'Prognóstico', kind: 'internal', schedule: { type: 'interval', minutes: 5 }, enabled: false },
      { id: PROGNOSTIC_MONITOR_JOB_ID, label: 'Acompanhamento', kind: 'internal', schedule: { type: 'interval', minutes: 10 }, enabled: false },
      { id: VERIFICATION_JOB_ID, label: 'Verificações', kind: 'internal', schedule: { type: 'interval', minutes: 5 }, enabled: false },
    ]
    // A lib (0.7.x) devolve a lista como cópia: vale o conteúdo (nada muda), não a mesma referência.
    expect(withBuiltInJobs(saved)).toStrictEqual(saved)
  })
})
