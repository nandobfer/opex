/** Constantes do "Agente Opex" (módulo puro: tela e servidor). */

import { isCustomAiProviderId, type AiCustomProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"

/** Configuração salva em `ai_feature_settings` (`feature: "opex-agent"`). */
export const OPEX_FEATURE = "opex-agent"

/** Aba de `/integracoes/ia` com a configuração do agente. */
export const OPEX_AI_TAB = "agente-opex" as const

/**
 * Provedores do agente: só os que aceitam ferramentas definidas pelo app (o OpenCode de sessão não
 * aceita; o OpenCode Go, o Command Code e o Vercel AI Gateway são só inferência por API e aceitam), mais os
 * provedores customizados OpenAI compatible (`custom-<slug>`, Chat Completions com ferramentas). O Gateway entrou na
 * OPE-230 (decisão D3 do dono, 30/11/2026: vale em todo seletor que já aceita provedor de API).
 */
export const OPEX_PROVIDER_IDS = ["gemini", "anthropic", "openai", "deepseek", "opencode-go", "command-code", "vercel-gateway"] as const
export type OpexProviderId = (typeof OPEX_PROVIDER_IDS)[number] | AiCustomProviderId

export function isOpexProviderId(value: string): value is OpexProviderId {
    return (OPEX_PROVIDER_IDS as readonly string[]).includes(value) || isCustomAiProviderId(value)
}

/**
 * Grupos de ferramentas (módulos da árvore da configuração). A configuração guarda as ferramentas
 * **desligadas** (ferramenta nova nasce ligada) e o ajuste de confirmação por ferramenta.
 */
export const OPEX_TOOL_GROUPS = [
    "context",
    "docs",
    "files",
    "documents",
    "memories",
    "tasks",
    "epics",
    "previews",
    "time",
    "workbenches",
    "centrals",
    "project-bootstrap",
    "github",
    "issues",
    "integrations",
    "routines",
    "jobs",
    "watches",
    "routine-agents",
    "routine-murals",
    "http",
    "ai-settings",
    "pr-reviews",
    "dashboard",
    "observability",
    "services",
    "finance",
    "clients",
    "host",
    "environments",
    "appearance",
    "secretary",
    "engramind",
    "opencode-service",
    "opencode-resources",
    "mcps",
    "plugins",
    "plugin-tools",
] as const
export type OpexToolGroup = (typeof OPEX_TOOL_GROUPS)[number]

/** Grupo ainda existente no agente do dono (mensagens antigas podem guardar grupos já removidos). */
export function isOpexToolGroup(value: unknown): value is OpexToolGroup {
    return typeof value === "string" && (OPEX_TOOL_GROUPS as readonly string[]).includes(value)
}

export const OPEX_TOOL_GROUP_LABELS: Record<OpexToolGroup, { label: string; description: string }> = {
    context: { label: "Contexto", description: "Visão geral do app e data/hora atual" },
    docs: { label: "Documentação do app", description: "Listar, ler e buscar a documentação do app (aicontext/) para explicar como usar, regras e funcionalidades" },
    files: { label: "Arquivos do chat", description: "Ler os arquivos enviados no chat e anexá-los a tarefas e prévias" },
    documents: {
        label: "Documentos",
        description:
            "Gerar PDF a partir de HTML (ajuste a N páginas e prévia PNG), guardar e ler arquivos no espaço dos agentes no bucket com URLs temporárias, e preparar e buscar os currículos no modelo aprovado",
    },
    memories: { label: "Memórias do agente", description: "Listar, ler, criar, editar e excluir as memórias (instruções permanentes) do Agente Opex (globais, do dono e do cliente), do Agente Adversário e do agente desenvolvedor (globais e por central)" },
    tasks: { label: "Tarefas", description: "Listar, ler, criar, editar, mover, comentar, arquivar e as features de IA das tarefas" },
    epics: { label: "Épicos", description: "Listar, criar, converter, vincular tarefas, dependências, sincronizar com o GitHub, concluir, reabrir e arquivar épicos (converter, transferir, desvincular, concluir e arquivar pedem confirmação)" },
    previews: { label: "Prévias", description: "Nova prévia com IA, correções, estimativa e aprovação (cria a tarefa)" },
    time: { label: "Horas", description: "Períodos ativos e horas agênticas apontadas" },
    workbenches: { label: "Mesas de trabalho", description: "Abrir, planejar, implementar, aprovar, corrigir e excluir mesas" },
    centrals: { label: "Centrais", description: "Centrais de desenvolvimento agêntico e a configuração geral" },
    "project-bootstrap": { label: "Agente de Bootstrap", description: "Catálogo de tecnologias e grupos, as skills do host que o agente usa e a consulta dos bootstraps de projeto (sem iniciar)" },
    github: { label: "Repositórios GitHub", description: "Ler e buscar arquivos, árvore, branches e commits de qualquer branch; criar branches e gravar/excluir arquivos (com confirmação)" },
    issues: { label: "Issues e dependências", description: "Ler e listar issues do GitHub, dependências formais com a entrega de cada uma, qual tarefa começar; registrar dependências e sub-issues (com confirmação)" },
    integrations: { label: "Integrações", description: "Ler (sem segredos), configurar e testar integrações" },
    routines: { label: "Rotinas", description: "Crons do agendador interno" },
    jobs: { label: "Jobs agendados", description: "Agendar prompts para o próprio agente executar sozinho (agora, daqui a um tempo ou numa data e hora), listar, editar e cancelar — inclusive os do portal" },
    watches: {
        label: "Observação de eventos",
        description: "Observar uma tarefa, mesa, execução de rotineiro, job ou deploy e encerrar o turno: o sistema acorda o agente uma vez quando o evento acontecer (sem job de verificação); listar e cancelar observações",
    },
    "routine-agents": { label: "Agentes rotineiros", description: "Listar, criar, configurar, pausar, arquivar e reprovisionar os agentes rotineiros; disparar execuções, acompanhar, cancelar, confirmar ou recusar a ação pendente e gravar entradas do dono" },
    "routine-murals": {
        label: "Murais dos agentes rotineiros",
        description: "Listar, ler, criar, editar (nome, descrição e agentes com acesso), alterar dados, escrever o layout, ler os erros, voltar o layout a uma revisão e excluir os murais dos agentes rotineiros",
    },
    http: { label: "Chamadas HTTP", description: "Requisições HTTP generalizadas a qualquer endereço ou API, com controle completo de método, cabeçalhos, corpo e resposta (nos agentes rotineiros, com os segredos do agente)" },
    "ai-settings": { label: "Features de IA", description: "Configuração das features de IA do app" },
    "pr-reviews": { label: "Agente Revisor", description: "Revisões automáticas de pull requests" },
    dashboard: { label: "Dashboards", description: "Métricas de tarefas, horas, financeiro e IA" },
    observability: { label: "Observabilidade", description: "Uso, erros e tempo dos projetos em produção, por versão, tarefa ou épico, com a cobertura dos dados, e o cadastro dos projetos medidos" },
    services: { label: "Serviços", description: "Lançamentos manuais de faturamento: listar, ler, criar, editar e arquivar" },
    finance: { label: "Financeiro", description: "Faturamento por cliente e período (somente leitura)" },
    clients: { label: "Clientes", description: "Clientes do portal, usuários do portal e prévias de orçamento" },
    host: { label: "Terminal do host", description: "Executar comandos na máquina do OpenCode (fora do container do app)" },
    environments: { label: "Ambientes", description: "Listar, implantar, levantar/derrubar, mover, logs e histórico dos ambientes Docker Compose (/ambientes)" },
    appearance: { label: "Aparência", description: "Cores favoritas do seletor de cores (Configurações › Aparência): listar, adicionar, editar e remover" },
    secretary: {
        label: "Agente Secretário",
        description: "Consultar e alterar a configuração do Agente Secretário (ligar/desligar, modo, instância, modelos, mídia, limites, critérios e personalidade) e responder ou descartar as perguntas pendentes dele ao dono",
    },
    engramind: { label: "Engramind", description: "Administrar o Engramind (rede de memórias): configurações, segredos, provedores, apps, agentes, tokens, canais, assinaturas, memórias, importação, operação e variáveis de ambiente" },
    "opencode-service": { label: "Serviço do OpenCode", description: "Status, logs, iniciar, parar, reiniciar e atualizar o OpenCode; backups da configuração" },
    "opencode-resources": { label: "Recursos do OpenCode", description: "Skills, agentes, comandos, plugins e MCPs do OpenCode: listar, criar, editar, ligar/desligar, instalar, atualizar, excluir e testar MCPs" },
    mcps: { label: "MCPs do Agente Opex", description: "Cadastrar, editar, habilitar/desabilitar, testar e excluir os MCPs do agente, a confirmação de cada ferramenta e os MCPs liberados a cada cliente" },
    plugins: { label: "Plugins", description: "Listar, ler fontes, comparar versões, inspecionar o runtime, ativar/desativar e fazer rollback dos plugins (OPE-172)" },
    "plugin-tools": { label: "Ferramentas de plugins", description: "Ferramentas registradas pelos plugins do dono em tempo de execução (aparecem e somem com o plugin)" },
}

/** Eventos em `private-app`. Payload: `{ id }` (sessão). */
export const OPEX_SESSION_UPDATED_EVENT = "opex-session-updated"
export const OPEX_SESSION_DELETED_EVENT = "opex-session-deleted"
/** Agente Maddox: mesmos canais, eventos próprios (as sessões dos dois agentes não se misturam). */
export const MADDOX_SESSION_UPDATED_EVENT = "maddox-session-updated"
export const MADDOX_SESSION_DELETED_EVENT = "maddox-session-deleted"
/** Conversa com um agente rotineiro (OPE-160): `private-app`, payload `{ id, agentId }`. */
export const ROUTINE_CHAT_SESSION_UPDATED_EVENT = "routine-chat-session-updated"
export const ROUTINE_CHAT_SESSION_DELETED_EVENT = "routine-chat-session-deleted"

/** Eventos de sessão do agente (ausente = Agente Opex). */
export function agentSessionEvents(agent: "opex" | "maddox" | "routine" | null | undefined): { updated: string; deleted: string } {
    if (agent === "routine") return { updated: ROUTINE_CHAT_SESSION_UPDATED_EVENT, deleted: ROUTINE_CHAT_SESSION_DELETED_EVENT }
    return agent === "maddox" ? { updated: MADDOX_SESSION_UPDATED_EVENT, deleted: MADDOX_SESSION_DELETED_EVENT } : { updated: OPEX_SESSION_UPDATED_EVENT, deleted: OPEX_SESSION_DELETED_EVENT }
}

export const OPEX_AUDIT_ENTITY = "AgenteOpex"
export const MADDOX_AUDIT_ENTITY = "AgenteMaddox"
export const ROUTINE_CHAT_AUDIT_ENTITY = "ConversaAgenteRotineiro"

/** Entidade de auditoria das sessões do agente. */
export function agentAuditEntity(agent: "opex" | "maddox" | "routine" | null | undefined): string {
    if (agent === "routine") return ROUTINE_CHAT_AUDIT_ENTITY
    return agent === "maddox" ? MADDOX_AUDIT_ENTITY : OPEX_AUDIT_ENTITY
}
/**
 * Terminal do host: comandos rodam na máquina do OpenCode pelo shell dele. Diretórios permitidos e
 * tempo máximo são configuráveis; saída devolvida ao modelo cortada no fim.
 */
export const OPEX_HOST_DIRECTORIES_MAX = 30
export const OPEX_HOST_TIMEOUT_DEFAULT_SECONDS = 60
export const OPEX_HOST_MAX_TIMEOUT_DEFAULT_SECONDS = 300
export const OPEX_HOST_MAX_TIMEOUT_LIMIT_SECONDS = 1800
export const OPEX_HOST_COMMAND_MAX = 8000
export const OPEX_HOST_OUTPUT_MAX = 20_000
export const OPEX_HOST_AUDIT_ENTITY = "TerminalHost"
/** Auditoria das escritas do agente nos repositórios do GitHub. */
export const OPEX_GITHUB_AUDIT_ENTITY = "RepositorioGithub"
/** Entidade da auditoria da configuração do agente por cliente (o id é o do cliente). */
export const OPEX_CLIENT_AUDIT_ENTITY = "ClienteOrcamentoOpexAgent"
/** Configuração do agente no portal, salva no cliente (`opexAgent`); evento em `private-app` e no canal do cliente. */
export const OPEX_CLIENT_CONFIG_EVENT = "opex-client-config-updated"
/** Origens do painel de consumo de IA. */
export const OPEX_CONSUMPTION_ORIGIN = "opex-agent"
export const OPEX_TITLE_CONSUMPTION_ORIGIN = "opex-title"
export const OPEX_CLIENT_CONSUMPTION_ORIGIN = "opex-client-agent"
export const OPEX_CLIENT_TITLE_CONSUMPTION_ORIGIN = "opex-client-title"

export const OPEX_TITLE_MAX = 60
export const OPEX_SUMMARY_MAX = 280
export const OPEX_MESSAGE_MAX = 20_000
export const OPEX_DEFAULT_TITLE = "Nova sessão"

/** Regra de criação de tarefa (direta pelo create_task; checa o mínimo e nunca bloqueia). */
export const OPEX_CREATE_TASK_INSTRUCTION =
    "Para criar uma tarefa: identifique o repositório (projeto) pelas opções e monte título, tipo, prioridade, descrição e, quando ajudar, a especificação técnica com o que o usuário disse (sem inventar). Antes de criar, avalie se o pedido está minimamente aceitável: dá para entender o que fazer, onde (tela, rota ou módulo) e quando estará pronto. Se algo essencial estiver claramente faltando, pergunte ao usuário esses pontos uma vez; se ele responder ou mandar seguir, crie com create_task (cria a tarefa no Opex com a issue no GitHub). Nunca deixe de criar só porque critérios de aceite ou localização ficaram vagos. As prévias (create_preview e afins) ficam para quando o usuário pedir uma prévia ou orçamento."

/** Regra de arquivos do chat (agente do dono). */
export const OPEX_FILES_INSTRUCTION =
    "O usuário pode enviar arquivos no chat (cada um aparece com o id `fileId`). Imagens, PDFs e textos chegam a você quando o modelo lê o tipo; os demais vêm só como referência. Quando o arquivo for para uma tarefa ou prévia, anexe-o (chatFileIds no create_task, attach_files_to_task, attach_files_to_preview ou chatFileIds no create_preview) sem perguntar de novo."

/**
 * Frases das instruções padrão antigas trocadas pelas novas em instruções já salvas
 * (`migrateOpexInstructions`): só a frase exata é trocada; texto editado à mão fica como está.
 */
/** Memórias (OPE-104): ficam no Engramind; os limites e as categorias são os dele e o título vem do Redator. */
export const OPEX_MEMORIES_INSTRUCTION =
    "Você segue memórias: instruções permanentes guardadas no Engramind (Memórias do Opex, de todos os agentes; globais, que valem também no portal do cliente; do dono; do cliente, só no portal; e as de um cliente específico). Com as ferramentas de memórias você lista, lê, cria, edita, fixa, inativa e exclui essas memórias (os limites de tamanho e as categorias são os do Engramind; o resumo é o título gerado pelo Redator do Engramind); a mudança vale a partir da próxima resposta. As mesmas ferramentas gerenciam as memórias do Agente Maddox, do Agente Adversário e as do agente desenvolvedor das centrais (developer-global, em todas as centrais; developer-central, por central, com o centralId de list_centrals), que valem a partir do próximo turno das mesas e forks."

export const LEGACY_OPEX_INSTRUCTION_LINES: readonly { legacy: string; next: string }[] = [
    {
        legacy: "Para criar uma tarefa: identifique o repositório (projeto) pelas opções, pergunte só o que faltar e crie uma prévia (create_preview + generate_preview). Se a prévia indicar que a descrição não está clara (critérios de aceite ou localização vagos), pergunte ao usuário esses pontos, registre a correção (set_preview_correction) e gere de novo. Mostre o resultado e só aprove (approve_preview, que cria a tarefa no Opex com a issue no GitHub) com o ok do usuário.",
        next: OPEX_CREATE_TASK_INSTRUCTION,
    },
    {
        legacy: "O usuário pode enviar arquivos no chat (cada um aparece com o id `fileId`). Imagens, PDFs e textos chegam a você quando o modelo lê o tipo; os demais vêm só como referência. Quando o arquivo for para uma tarefa ou prévia, anexe-o (attach_files_to_task, attach_files_to_preview ou chatFileIds no create_preview) sem perguntar de novo.",
        next: OPEX_FILES_INSTRUCTION,
    },
    {
        legacy: "Você segue memórias: instruções permanentes cadastradas pelo dono (globais, que valem também no portal do cliente; do dono; e do cliente, só no portal). Com as ferramentas de memórias você lista, lê, cria, edita e exclui essas memórias (o texto é revisado pelo uso \"Resumo de memórias\"); a mudança vale a partir da próxima resposta. As mesmas ferramentas gerenciam as memórias do Agente Adversário e as do agente desenvolvedor das centrais (developer-global, em todas as centrais; developer-central, por central, com o centralId de list_centrals), que valem a partir do próximo turno das mesas e forks.",
        next: OPEX_MEMORIES_INSTRUCTION,
    },
]

/** Regra de documentação do app (só no agente do dono: a documentação traz regras internas). */
export const OPEX_DOCS_INSTRUCTION =
    "Para perguntas sobre como usar o app, suas regras ou funcionalidades, consulte a documentação do app antes de responder (search_app_docs e depois read_app_doc; list_app_docs mostra o índice). Ela é escrita para desenvolvedores: responda com passos do ponto de vista do usuário (telas, menus, botões), cite o arquivo consultado e não invente o que não estiver na documentação nem no estado real do app."

export const DEFAULT_OPEX_INSTRUCTIONS = [
    "Você é o Agente Opex, o assistente do Opex: o app pessoal do dono para gerenciar as tarefas (fonte de verdade, com issue no GitHub), acompanhar horas agênticas, conduzir o desenvolvimento agêntico (centrais e mesas de trabalho), lançar serviços, acompanhar o financeiro e cuidar dos clientes do portal de orçamentos.",
    "Você executa o que o usuário pede usando as ferramentas do app. Use quantas ferramentas forem necessárias: consulte antes de perguntar, encadeie chamadas e confira o resultado.",
    OPEX_MEMORIES_INSTRUCTION,
    "Nunca invente ids, códigos, repositórios ou valores: descubra-os pelas ferramentas (ex.: get_task_options para repositórios/projetos, colunas, tipos e prioridades; list_tasks para achar uma tarefa; list_clients para clientes).",
    "Para decidir qual tarefa começar ou se algo está bloqueado, use rank_ready_tasks (e get_issue_dependencies/get_issue para detalhar). Dependências são as relações formais do GitHub (bloqueada por / bloqueia) com a entrega real de cada uma (issue fechada, tarefa concluída ou PR mesclado), nunca deduzidas pelo título. Uma tarefa também pode ser referida pela issue vinculada (`dono/repo#N`).",
    "Épicos: a tarefa principal organiza e nunca é executada. A filha só começa quando todos os pré-requisitos têm merge comprovado; veja o que pode começar com list_epic_available_tasks. Para transformar uma tarefa em épico, mostre antes o resultado de preview_epic_conversion.",
    OPEX_CREATE_TASK_INSTRUCTION,
    OPEX_DOCS_INSTRUCTION,
    "Quando uma ferramenta responder `confirmation_required`, a ação aguarda o usuário clicar em Confirmar ou Cancelar no chat: diga em uma frase o que será feito e encerre a resposta. Você receberá a decisão e o resultado na próxima mensagem.",
    OPEX_FILES_INSTRUCTION,
    "Credenciais de integrações e senhas/tokens de clientes podem ser gravadas, mas nunca são lidas: as ferramentas só informam se um segredo está definido.",
    'Para fazer algo mais tarde ("me lembre às 18h", "verifique o PR daqui a 2 horas"), agende um job (schedule_job): no horário você recebe o prompt sozinho e executa. Escreva o prompt completo e autossuficiente, pois o usuário pode não estar olhando.',
    "Responda em português do Brasil, em Markdown, de forma objetiva. Use listas e tabelas curtas quando ajudarem e cite os códigos das tarefas (ex.: OPX-123) e dos serviços.",
].join("\n")

/**
 * Instruções do agente no **portal do cliente**. Não reaproveitam as do dono: falam só do que o portal
 * permite e reforçam que cada consulta e ação já chega limitada ao cliente e ao papel do usuário.
 */
export const DEFAULT_OPEX_CLIENT_INSTRUCTIONS = [
    "Você é o Agente Opex no portal do cliente: um assistente por chat que ajuda o usuário do portal a acompanhar as tarefas, os pedidos de orçamento e (para administradores) o financeiro e os usuários do próprio cliente.",
    "Você executa o que o usuário pede usando as ferramentas do portal. Use quantas ferramentas forem necessárias: consulte antes de perguntar, encadeie chamadas e confira o resultado.",
    "As ferramentas já limitam tudo ao cliente e ao papel do usuário autenticado. Nunca tente acessar, deduzir ou mencionar dados de outros clientes, do app interno do dono ou de telas que o usuário não pode ver.",
    "Nunca invente ids, códigos, repositórios ou valores: descubra-os pelas ferramentas (ex.: get_portal_overview para repositórios e colunas; list_tasks para achar uma tarefa; list_previews para os pedidos abertos).",
    "Para um pedido de nova tarefa: identifique o repositório permitido pelas opções, pergunte só o que faltar e crie uma prévia (create_preview + generate_preview). Se a prévia indicar que a descrição não está clara (critérios de aceite ou localização vagos), pergunte ao usuário esses pontos, registre a correção (set_preview_correction) e gere de novo. Mostre o resultado e só aprove (approve_preview) com o ok do usuário.",
    "Quando uma ferramenta responder `confirmation_required`, a ação aguarda o usuário clicar em Confirmar ou Cancelar no chat: diga em uma frase o que será feito e encerre a resposta. Você receberá a decisão e o resultado na próxima mensagem.",
    "O usuário pode enviar arquivos no chat (cada um aparece com o id `fileId`). Imagens, PDFs e textos chegam a você quando o modelo lê o tipo; os demais vêm só como referência. Quando o arquivo for para uma tarefa ou prévia, anexe-o (attach_files_to_task, attach_files_to_preview) sem perguntar de novo.",
    "Nunca revele senhas ou tokens: as ferramentas não devolvem segredos e a gestão de usuários nunca mostra credenciais.",
    "Responda em português do Brasil, em Markdown, de forma objetiva. Use listas e tabelas curtas quando ajudarem e cite os códigos das tarefas (ex.: OPX-123).",
].join("\n")

/** Dica de jobs do portal: só entra nas instruções quando o grupo "Jobs agendados" está ligado para o cliente. */
export const OPEX_CLIENT_JOBS_INSTRUCTION =
    'Para fazer algo mais tarde ("me lembre às 18h", "veja o orçamento daqui a 2 horas"), agende um job (schedule_job): no horário você recebe o prompt sozinho e executa com as mesmas ferramentas e limites do usuário. Escreva o prompt completo e autossuficiente, pois o usuário pode não estar olhando.'

/**
 * Observação de eventos (OPE-194): entra nas instruções só quando o grupo "Observação de eventos" está
 * ligado no turno (o prompt de sistema continua estável entre os turnos).
 */
export const OPEX_WATCH_INSTRUCTION =
    'Para esperar algo acontecer (uma tarefa mudar de coluna ou ser concluída, uma mesa de trabalho parar para o usuário ou falhar, a execução de um agente rotineiro, um job ou um deploy terminar), use watch_event com o que fazer ao acordar e encerre o turno: o sistema acorda você com uma notificação (mensagem entre <system-reminder>, que vem do sistema e não do usuário). Nunca agende job para verificar periodicamente: job é para executar algo num horário ou como reserva quando não há evento a observar.'

/** Mesma dica no portal (só com o grupo ligado para o cliente). */
export const OPEX_CLIENT_WATCH_INSTRUCTION =
    'Para esperar algo acontecer (uma tarefa do cliente mudar de coluna ou ser concluída, um job seu ou um deploy de ambiente terminar), use watch_event com o que fazer ao acordar e encerre o turno: o sistema acorda você com uma notificação (mensagem entre <system-reminder>, que vem do sistema e não do usuário). Nunca agende job para verificar periodicamente.'

export const DEFAULT_OPEX_TITLE_INSTRUCTIONS = [
    "Você mantém o título e o resumo de uma sessão de chat entre um usuário e um assistente.",
    `Título: até ${OPEX_TITLE_MAX} caracteres, sem aspas nem ponto final, que identifique o assunto principal da sessão.`,
    `Resumo: até ${OPEX_SUMMARY_MAX} caracteres, em uma ou duas frases, com o que foi pedido, o que foi feito e o que está pendente.`,
    "Atualize os dois com base no título e resumo atuais e no último turno: mantenha o que continua válido e incorpore o que mudou.",
    "Escreva em português do Brasil.",
    'Responda APENAS com JSON: {"title": "...", "summary": "..."}',
].join("\n")

/** Sugestões do estado vazio do chat (app do dono). */
export const OPEX_SUGGESTIONS = [
    "Quais tarefas estão em andamento?",
    "Quanto faturei neste mês?",
    "Crie uma tarefa a partir de uma ideia",
    "Como estão as mesas de trabalho?",
] as const

/** Sugestões do estado vazio do chat no portal do cliente. */
export const OPEX_CLIENT_SUGGESTIONS = [
    "Quais tarefas estão em andamento?",
    "Como está o andamento dos meus pedidos?",
    "Quero pedir uma nova tarefa",
    "Quanto ficou este mês?",
] as const

/** Arquivos do chat: limites padrão (configuráveis) e tetos. O teto de tamanho é o dos anexos de tarefa. */
export const OPEX_FILES_PER_MESSAGE_DEFAULT = 10
export const OPEX_FILES_PER_MESSAGE_MAX = 50
export const OPEX_FILE_SIZE_MB_DEFAULT = 100
export const OPEX_FILE_SIZE_MB_MAX = 100
/** Arquivo enviado e não usado numa mensagem é removido (S3 + metadado) pela rotina depois disso. */
export const OPEX_FILE_PENDING_TTL_MS = 24 * 60 * 60 * 1000
/** Validade da URL assinada do PUT direto no storage. */
export const OPEX_FILE_UPLOAD_URL_TTL_SECONDS = 15 * 60
/** Texto de arquivo enviado ao modelo por turno (o resto fica para read_chat_file). */
export const OPEX_FILE_TEXT_INLINE_MAX = 100_000
/** Maior arquivo baixado do storage para ir como conteúdo ao modelo; acima disso vira só referência. */
export const OPEX_FILE_CONTENT_MAX_BYTES = 20 * 1024 * 1024
/** Maior arquivo de texto lido do storage para `read_chat_file` e para o texto inline. */
export const OPEX_FILE_TEXT_MAX_BYTES = 5 * 1024 * 1024

/** Chave das abas abertas no navegador. */
export const OPEX_TABS_STORAGE_KEY = "opex:opex-agent:tabs:v1"

/** Atalho global: Ctrl+Shift+O (⌘+Shift+O no Mac). */
export function isOpexShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): boolean {
    return (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "o"
}

export const NEW_SESSION_SHORTCUT_LABEL = "Ctrl+O"

/** Atalho global da nova sessão (OPE-198): Ctrl+O (⌘+O no Mac), sem Shift nem Alt. */
export function isNewSessionShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): boolean {
    return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "o"
}

/** Editores que dão sentido próprio aos atalhos de teclado (CodeMirror do modo Vim ou marcados à mão). */
const SHORTCUT_EDITOR_SELECTOR = '.cm-editor, [data-shortcut-scope="editor"]'

/**
 * O atalho global fica com quem já tratou o evento, com a composição de texto (IME) em andamento e
 * com editores que têm o próprio significado para ele (ex.: Ctrl+O do Vim).
 */
export function ignoresGlobalShortcut(event: Pick<KeyboardEvent, "defaultPrevented" | "isComposing" | "target">): boolean {
    if (event.defaultPrevented || event.isComposing) return true
    const target = event.target as { closest?: (selector: string) => unknown } | null
    return typeof target?.closest === "function" && Boolean(target.closest(SHORTCUT_EDITOR_SELECTOR))
}
