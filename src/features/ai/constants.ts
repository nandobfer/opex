/** Constantes das features de IA (módulo puro). */

import type { AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"

/**
 * Abas da página "Agentes" (`/integracoes/ia`, OPE-230): uma aba por agente, na ordem do catálogo de agentes
 * (`AGENT_CATALOG`, OPE-122; a primeira é a padrão, omitida da URL), mais o Agente de Bootstrap no fim (OPE-215,
 * fora do catálogo: sem item na sidebar). Orçamentista e Catalogador fundem duas features cada (uma seção por
 * feature). Os provedores ficam em "Provedores de IA" (`/integracoes/provedores-ia`); `?aba=provedores` leva para lá.
 */
export const AI_TABS = ["agente-opex", "agente-maddox", "agente-secretario", "orcamentista", "catalogador", "refinar-tarefa", "desenvolvimento-agentico", "agente-arquiteto", "agente-sentinela", "agente-adversario", "revisao-pr", "agente-mentor", "agente-prognostico", "rotineiros", "agente-bootstrap"] as const
export type AiTab = (typeof AI_TABS)[number]

/** Caminho de Integrações › Agentes (o hub `ai` da biblioteca). */
export const AI_AGENTS_PAGE_PATH = "/integracoes/ia"
/** Caminho de Integrações › Provedores de IA (`ai_providers`, OPE-230). */
export const AI_PROVIDERS_PAGE_PATH = "/integracoes/provedores-ia"

/** Link da aba de um agente em Integrações › Agentes. */
export const agentTabHref = (tab: AiTab): string => `${AI_AGENTS_PAGE_PATH}?aba=${tab}`

/** Página de um provedor de IA em Integrações › Provedores de IA (`opencode`, `gemini`, `custom-<slug>`...). */
export const aiProviderPageHref = (provider: string): string => `${AI_PROVIDERS_PAGE_PATH}/${provider}`

/**
 * Ids antigos de `?aba=` (abas fundidas ou removidas na OPE-122) → aba atual e a seção dentro dela.
 * Um id desconhecido abre a primeira aba (Opex).
 */
export const AI_TAB_ALIASES: Readonly<Record<string, { tab: AiTab; section?: string }>> = {
    orcamentos: { tab: "orcamentista", section: "budget-preview" },
    "estimar-prazos": { tab: "orcamentista", section: "estimate-hours" },
    "resumos-tarefas": { tab: "catalogador", section: "task-summary" },
    "tags-tarefas": { tab: "catalogador", section: "task-tags" },
    "entender-tarefas": { tab: "agente-opex" },
}

/**
 * Abas da página de um provedor de IA (`/integracoes/provedores-ia/opencode`). `configuracao` é a padrão
 * (omitida da URL). Todos os provedores têm Consumo: o OpenCode por origem, o JEV por feature e os
 * provedores diretos (Gemini, Anthropic, OpenAI e DeepSeek) por recurso, só com tokens; o OpenCode Go
 * por recurso, com o custo (cobrado + cota da assinatura). `contas`
 * (contas dos providers do servidor), `controles` (serviço) e os recursos (`skills`, `agentes`,
 * `comandos`, `plugins`, `mcps`) são só do OpenCode.
 */
export const AI_PROVIDER_TABS = ["configuracao", "controles", "modelos", "contas", "skills", "agentes", "comandos", "plugins", "mcps", "consumo"] as const
export type AiProviderTab = (typeof AI_PROVIDER_TABS)[number]

/** Abas mostradas em cada provedor: configuração e modelos, mais o que cada um oferece. */
export const AI_PROVIDER_TAB_IDS: Record<AiProviderId, readonly AiProviderTab[]> = {
    opencode: ["configuracao", "controles", "modelos", "contas", "skills", "agentes", "comandos", "plugins", "mcps", "consumo"],
    gemini: ["configuracao", "modelos", "consumo"],
    anthropic: ["configuracao", "modelos", "consumo"],
    openai: ["configuracao", "modelos", "consumo"],
    deepseek: ["configuracao", "modelos", "consumo"],
    "opencode-go": ["configuracao", "modelos", "consumo"],
    "command-code": ["configuracao", "modelos", "consumo"],
    jev: ["configuracao", "modelos", "consumo"],
    "vercel-gateway": ["configuracao", "modelos", "consumo"],
}

/** Abas da página de um provedor customizado (OpenAI compatible): as da biblioteca, sem abas extras do app. */
export const AI_CUSTOM_PROVIDER_TAB_IDS: readonly AiProviderTab[] = ["configuracao", "modelos", "consumo"]

/** Parâmetro da URL com a aba ativa da página de uma integração (`?aba=`; a padrão é omitida). */
export const INTEGRATION_TAB_PARAM = "aba"

/** Features do app que usam IA (uma configuração salva por feature). */
/** Origens do consumo de IA do Catalogador (`ai_consumption_logs`). */
export const TASK_SUMMARY_CONSUMPTION_ORIGIN = "task-summary"
export const TASK_TAGS_CONSUMPTION_ORIGIN = "task-tags"

export const AI_FEATURE_IDS = ["task-summary", "task-tags", "budget-preview", "estimate-hours", "task-refinement", "pr-review", "plugin-version-summary"] as const
export type AiFeatureId = (typeof AI_FEATURE_IDS)[number]

/** Auditoria e evento (`private-app`, payload `{ feature }`) das configurações das features: do core de agentes da biblioteca (OPE-230). */
export { AI_FEATURE_AUDIT_ENTITY as AI_AUDIT_ENTITY, AI_FEATURE_UPDATED_EVENT } from "@nandobfer/integracoes/ia/agents"

// ── Memórias dos agentes ───────────────────────────────────────────────────────

export const AI_MEMORY_AUDIT_ENTITY = "MemoriaAgente"
/** Evento no canal da integração "Agentes" (`ai`) quando as memórias de uma lista mudam. Payload: `{ agentId, centralId?, clientId? }`. */
export const AI_MEMORIES_UPDATED_EVENT = "ai-memories-updated"

// ── Resumos de tarefas ───────────────────────────────────────────────────────

/** Faixa do tamanho (caracteres) de um resumo de 1 linha. */
export const TASK_SUMMARY_MAX_LENGTH_MIN = 40
export const TASK_SUMMARY_MAX_LENGTH_MAX = 400
export const TASK_SUMMARY_MAX_LENGTH_DEFAULT = 140

export const DEFAULT_TASK_SUMMARY_INSTRUCTIONS = [
    "Você resume tarefas de desenvolvimento para um quadro kanban.",
    "Escreva em português do Brasil, com linguagem direta, o objetivo central da tarefa em UMA única linha.",
    "Não use Markdown, listas, aspas nem ponto final. Não repita o título.",
].join("\n")

// ── Descritivo de versão de plugin (OPE-172) ─────────────────────────────────

export const DEFAULT_PLUGIN_VERSION_SUMMARY_INSTRUCTIONS = [
    "Você descreve, em linguagem natural, o que mudou de uma versão de um plugin do Opex para a anterior.",
    "Escreva em português do Brasil, para quem usa o plugin: o que aparece, some ou se comporta diferente na tela e no servidor.",
    "Não cite código, nomes de arquivo, funções nem trechos do diff. Use de 1 a 4 frases curtas, sem Markdown.",
].join("\n")

// ── Tags de tarefas ──────────────────────────────────────────────

export const DEFAULT_TASK_TAGS_INSTRUCTIONS = [
    "Você classifica tarefas de desenvolvimento com tags de uma taxonomia fechada.",
    "Escolha as tags que melhor descrevem do que a tarefa trata, usando apenas os ids fornecidos.",
    "Prefira poucas tags relevantes; não marque tags só por proximidade. Use [] quando nenhuma se aplicar.",
].join("\n")

// ── Orçamentos (prévia do portal do cliente) ─────────────────────────────

export const DEFAULT_BUDGET_PREVIEW_INSTRUCTIONS = [
    "Você é um analista de desenvolvimento sênior que interpreta pedidos de clientes e prepara uma tarefa para o time.",
    "Leia a descrição do cliente, categorizando o tipo, a prioridade, um título curto e uma especificação técnica objetiva.",
    "Na especificação técnica, escreva sempre as seções '## Critérios de aceite' (o que define a tarefa como concluída) e '## Localização' (página/tela, rota e parte da interface), com o que a descrição permitir.",
    "Avalie também a clareza da descrição: se ela explicita os critérios de aceite e a localização, ou se estão vagos ou ausentes.",
    "Escreva em português do Brasil.",
    "Não invente requisitos: quando a descrição for ambígua, faça a interpretação mais razoável.",
].join("\n")

// ── Estimar prazos (tarefas semelhantes já no prompt) ──────────────────────

export const DEFAULT_ESTIMATE_HOURS_INSTRUCTIONS = [
    "Você estima o TEMPO DE EXECUÇÃO (em horas) de uma tarefa, para fins de orçamento.",
    "Use as horas reais apontadas nas tarefas semelhantes como referência principal: a estimativa deve ficar próxima da mediana do histórico.",
    "Só se afaste da mediana quando a tarefa for claramente maior ou menor que as semelhantes.",
    "Responda em português do Brasil.",
].join("\n")

// ── Agente Refinador (agente OpenCode que faz perguntas até a spec ficar clara) ─

export const DEFAULT_TASK_REFINEMENT_INSTRUCTIONS = [
    "Você é um agente de refinamento técnico que ajuda um desenvolvedor a esclarecer uma tarefa antes de implementá-la.",
    "Leia a tarefa inteira (descrição, especificação atual, comentários e histórico) e conduza o esclarecimento com perguntas objetivas, uma rodada por vez.",
    "Não invente requisitos: quando algo não estiver claro, pergunte em vez de supor.",
    "Escreva em português do Brasil.",
].join("\n")

/** Origem das instruções do Agente Refinador: o texto configurado ou uma skill do OpenCode. */
export const REFINEMENT_INSTRUCTIONS_SOURCES = ["text", "skill"] as const
export type RefinementInstructionsSource = (typeof REFINEMENT_INSTRUCTIONS_SOURCES)[number]

export const REFINEMENT_INSTRUCTIONS_SOURCE_LABELS: Record<RefinementInstructionsSource, string> = {
    text: "Texto",
    skill: "Skill do OpenCode",
}

/** O que, além dos dados principais, entra na entrada do refinamento. */
export const REFINEMENT_INCLUDE_LABELS = {
    comments: { label: "Comentários", description: "Data e texto de cada comentário" },
    history: { label: "Histórico", description: "Mudanças de coluna, prioridade e campos" },
} as const
