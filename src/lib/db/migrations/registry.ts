/**
 * Lista das migrações do app, na ordem de execução. Importado dinamicamente por
 * `runMigrations()` para evitar ciclos de import com os modelos.
 */
import { registerMigrations } from "./index"
import { seedIntegrationsFromEnv } from "./seed-integrations-from-env"
import { repairIntegrationIndexes } from "./repair-integration-indexes"
import { dropLegacyCollections } from "./drop-legacy-collections"
import { backfillTaskClientId } from "./backfill-task-client-id"
import { ensureAiUsageIndexes } from "./ensure-ai-usage-indexes"
import { ensureAiConsumptionIndexes } from "./ensure-ai-consumption-indexes"
import { backfillClientUsers } from "./backfill-client-users"
import { backfillTaskAgenticFlow } from "./backfill-task-agentic-flow"
import { ensureOpexIndexes } from "./ensure-opex-indexes"
import { migrateOpencodeQuotaCronInterval } from "./opencode-quota-cron-interval"
import { backfillOpexSessionAgent } from "./backfill-opex-session-agent"
import { normalizeServiceDates } from "./normalize-service-dates"
import { removeUnderstandTaskFeature } from "./remove-understand-task-feature"
import { startAgentMetricsTracking } from "./agent-metrics-tracking-start"
import { ensureRoutineAgentIndexes } from "./ensure-routine-agent-indexes"
import { migrateAiProviderApiKeys } from "./migrate-ai-provider-api-keys"
import { ensurePluginIndexes } from "./ensure-plugin-indexes"
import { ensureAgentFileIndexes } from "./ensure-agent-file-indexes"
import { candidatadorCurriculoTools } from "./candidatador-curriculo-tools"
import { seedProjectBootstrapCatalog } from "./project-bootstrap-catalog"
import { ensureProjectBootstrapIndexes } from "./ensure-project-bootstrap-indexes"
import { seedObservabilityProjects } from "./seed-observability-projects"
import { seedOpexEnvironmentServer } from "./seed-opex-environment-server"
import { copyBuilderToOpexServer } from "./copy-builder-to-opex-server"
import { ensureEpicIndexes } from "./ensure-epic-indexes"
import { ensureObservabilityIndexes } from "./ensure-observability-indexes"
import { ensurePrognosticIndexes } from "./ensure-prognostic-indexes"
import { ensurePrognosticMonitorIndexes } from "./ensure-prognostic-monitor-indexes"

registerMigrations(
    { name: "seed-integrations-from-env", run: () => seedIntegrationsFromEnv() },
    { name: "repair-integration-indexes", run: () => repairIntegrationIndexes() },
    { name: "drop-legacy-collections", run: () => dropLegacyCollections() },
    { name: "backfill-task-client-id", run: () => backfillTaskClientId() },
    { name: "ensure-ai-usage-indexes", run: () => ensureAiUsageIndexes() },
    { name: "ensure-ai-consumption-indexes", run: () => ensureAiConsumptionIndexes() },
    { name: "backfill-client-users", run: () => backfillClientUsers() },
    { name: "backfill-task-agentic-flow", run: () => backfillTaskAgenticFlow() },
    { name: "ensure-opex-indexes", run: () => ensureOpexIndexes() },
    { name: "opencode-quota-cron-interval", run: () => migrateOpencodeQuotaCronInterval() },
    { name: "backfill-opex-session-agent", run: () => backfillOpexSessionAgent() },
    { name: "normalize-service-dates", run: () => normalizeServiceDates() },
    { name: "remove-understand-task-feature", run: () => removeUnderstandTaskFeature() },
    { name: "agent-metrics-tracking-start", run: () => startAgentMetricsTracking() },
    { name: "ensure-routine-agent-indexes", run: () => ensureRoutineAgentIndexes() },
    { name: "migrate-ai-provider-api-keys", run: () => migrateAiProviderApiKeys() },
    // OPE-160: índice das conversas com os agentes rotineiros (`ensureOpexIndexes` é idempotente).
    { name: "ensure-routine-chat-session-indexes", run: () => ensureOpexIndexes() },
    // OPE-172: plugins, versões e chave-valor.
    { name: "ensure-plugin-indexes", run: () => ensurePluginIndexes() },
    // OPE-194: observações de evento do Agente Opex (`opex_watches`), os fatos das transições (`opex_watch_facts`) e a referência `watch.ids` nas mensagens.
    { name: "ensure-opex-watch-indexes", run: () => ensureOpexIndexes() },
    // OPE-210: catálogo dos arquivos dos agentes (`agent_files`) e o Candidatador no fluxo novo de currículo.
    { name: "ensure-agent-file-indexes", run: () => ensureAgentFileIndexes() },
    { name: "candidatador-curriculo-tools", run: () => candidatadorCurriculoTools() },
    // OPE-215: carga inicial do catálogo de tecnologias do Agente de Bootstrap (uma vez, com marca).
    { name: "project-bootstrap-catalog", run: () => seedProjectBootstrapCatalog() },
    // OPE-215: trava única de um bootstrap aberto por repositório.
    { name: "ensure-project-bootstrap-indexes", run: () => ensureProjectBootstrapIndexes() },
    // OPE-230: cria os documentos dos hubs/provedores novos ("Provedores de IA" e Vercel AI Gateway) com `$setOnInsert`;
    // nenhum documento existente muda (os provedores mantêm os ids `ai_*`, só trocam de mãe no registro).
    { name: "seed-integrations-ope-230", run: () => seedIntegrationsFromEnv() },
    // OPE-241: Servidor do Opex com o SSH da integração do OpenCode e as configurações de Ambientes (só cria; não altera nada).
    { name: "seed-opex-environment-server", run: async () => void (await seedOpexEnvironmentServer()) },
    // OPE-242: builder por servidor (copia o de `environments_state` para o Servidor do Opex; não apaga a origem).
    { name: "copy-builder-to-opex-server", run: async () => void (await copyBuilderToOpexServer()) },
    // OPE-272: índices dos épicos e das dependências (nenhuma tarefa é convertida aqui).
    { name: "ensure-epic-indexes", run: () => ensureEpicIndexes() },
    // OPE-276: índices da observabilidade dos projetos.
    { name: "ensure-observability-indexes", run: () => ensureObservabilityIndexes() },
    // OPE-283: os oito projetos e os mapeamentos que ficavam no código (só cria; não altera o que o dono editou).
    { name: "seed-observability-projects", run: async () => void (await seedObservabilityProjects()) },
    // OPE-277: índices do Agente Prognóstico.
    { name: "ensure-prognostic-indexes", run: () => ensurePrognosticIndexes() },
    { name: "ensure-prognostic-monitor-indexes", run: () => ensurePrognosticMonitorIndexes() },
)
