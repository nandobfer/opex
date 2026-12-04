/**
 * Limites e constantes dos murais (OPE-255, módulo PURO: tela e servidor). Ver `aicontext/modules/murals.md`.
 */

export const MURAL_AUDIT_ENTITY = "MuralAgenteRotineiro"

/** Evento Pusher em `private-app` a cada alteração persistida (`{ id, revision, part }`). */
export const ROUTINE_MURAL_UPDATED_EVENT = "routine-mural-updated"

/** Mural excluído pelo dono (OPE-256): `{ id }` em `private-app`; as abas somem de todos os agentes. */
export const ROUTINE_MURAL_DELETED_EVENT = "routine-mural-deleted"
/** Ordem das abas de um agente mudou (OPE-256): `{ agentId }` em `private-app`. */
export const ROUTINE_MURALS_REORDERED_EVENT = "routine-murals-reordered"

export type MuralPart = "data" | "layout" | "meta"

/** Dados (JSON em UTF-8). */
export const MURAL_DATA_MAX_BYTES = 512 * 1024
/** Partes do layout, em caracteres. */
export const MURAL_LAYOUT_LIMITS = { html: 100_000, css: 50_000, js: 100_000 } as const
export type MuralLayoutPart = keyof typeof MURAL_LAYOUT_LIMITS
export const MURAL_LAYOUT_PARTS = ["html", "css", "js"] as const satisfies readonly MuralLayoutPart[]

export const MURAL_NAME_MIN = 2
export const MURAL_NAME_MAX = 60
export const MURAL_DESCRIPTION_MAX = 500
/** Operações por chamada de alteração dos dados. */
export const MURAL_MAX_OPS = 200
/** Murais a que um agente tem acesso. */
export const MURAL_MAX_PER_AGENT = 20
/** Agentes com acesso a um mural (OPE-256). */
export const MURAL_MAX_AGENTS = 50
/** Revisões do layout guardadas por mural ("Voltar a esta versão", OPE-256). */
export const MURAL_LAYOUT_HISTORY = 20
/** Tentativas de reaplicar as operações quando outro autor gravou no meio (compare-and-set). */
export const MURAL_CAS_ATTEMPTS = 8

/** Erros do layout guardados por mural e por quanto tempo. */
export const MURAL_MAX_ERRORS = 50
export const MURAL_ERROR_TTL_SECONDS = 7 * 24 * 60 * 60
/** Erros relatados por carregamento do iframe (o SDK corta o resto). */
export const MURAL_ERRORS_PER_LOAD = 20
/**
 * Atualizações do dono em voo por carregamento (`opex.update` sem resposta). Acima disso o SDK resolve na hora com erro
 * e a página recusa: uma rajada não trava a aba reprocessando a fila. Junte as alterações num lote (até 200 operações).
 */
export const MURAL_MAX_PENDING_UPDATES = 20
export const MURAL_PENDING_UPDATES_ERROR = `Muitas alterações ainda sendo salvas (máximo ${MURAL_MAX_PENDING_UPDATES}): espere as anteriores terminarem ou junte as operações num único opex.update (até ${MURAL_MAX_OPS}).`

/** Página da leitura do layout e teto da leitura dos dados pela ferramenta (o limite de saída é 30 mil). */
export const MURAL_LAYOUT_PAGE_CHARS = 20_000
export const MURAL_READ_MAX_CHARS = 25_000

/** Rótulo da aba (o nome inteiro vai no `title`). */
export const MURAL_TAB_LABEL_MAX = 32

export const formatKb = (bytes: number) => `${Math.ceil(bytes / 1024).toLocaleString("pt-BR")} KB`
