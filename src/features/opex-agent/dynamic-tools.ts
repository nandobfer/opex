/**
 * Ferramentas sob demanda do Agente Opex (OPE-267) — módulo PURO (tela e servidor): nomes e textos das duas
 * meta-ferramentas, os modos de entrega e as regras que valem nos dois lados. A ponte do turno fica em
 * `server/dynamic-tools.ts`; o núcleo genérico (busca, bloco do prompt, orçamento) vem da lib
 * `@nandobfer/integracoes/modules/integrations/ia/ai/dynamic-tools/index`.
 */

export const OPEX_TOOL_SEARCH = "ferramentas_buscar"
export const OPEX_TOOL_EXECUTE = "ferramenta_executar"
export const OPEX_META_TOOL_NAMES: readonly string[] = [OPEX_TOOL_SEARCH, OPEX_TOOL_EXECUTE]

export const isOpexMetaTool = (name: string) => OPEX_META_TOOL_NAMES.includes(name)

/** Modos de entrega das ferramentas: sob demanda (lista fixa + busca e proxy) ou todas em toda etapa (como antes). */
export const OPEX_TOOL_LOADING_MODES = ["dynamic", "full"] as const
export type OpexToolLoading = (typeof OPEX_TOOL_LOADING_MODES)[number]
export const DEFAULT_OPEX_TOOL_LOADING: OpexToolLoading = "dynamic"

export const OPEX_TOOL_LOADING_LABELS: Record<OpexToolLoading, { label: string; description: string }> = {
    dynamic: {
        label: "Sob demanda",
        description: "O modelo recebe só o núcleo (contexto, documentação, arquivos, memória e skills) e busca as demais ferramentas quando precisa: menos tokens por etapa e cache de prompt estável.",
    },
    full: { label: "Todas", description: "Todas as ferramentas ligadas vão ao modelo em toda etapa (comportamento anterior). Use para comparar ou se o modelo errar a busca." },
}

/** Metadados das meta-ferramentas exibidos no bloco "Sempre ligadas" da árvore de Ferramentas. */
export const OPEX_META_TOOL_INFO: readonly { name: string; label: string; description: string }[] = [
    { name: OPEX_TOOL_SEARCH, label: "Buscar ferramentas", description: "Procura, entre as ferramentas permitidas, as que atendem ao pedido e devolve o esquema de entrada de cada uma." },
    { name: OPEX_TOOL_EXECUTE, label: "Executar ferramenta", description: "Executa pelo nome uma ferramenta encontrada na busca, com a mesma confirmação, aprovação e auditoria da chamada direta." },
]

/** Motivo exibido no switch travado e no erro da API. */
export const OPEX_META_TOOL_LOCKED_REASON = "Infraestrutura das ferramentas sob demanda: fica sempre ligada e nunca pede confirmação (a ferramenta executada por ela segue a confirmação dela)."

/** Nomes de meta-ferramentas presentes numa lista (desligadas ou ajustes de confirmação). */
export function lockedMetaToolsIn(names: Iterable<string>): string[] {
    return [...new Set([...names].filter(isOpexMetaTool))]
}
