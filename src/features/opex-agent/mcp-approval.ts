/**
 * Aprovações pedidas pelo servidor MCP por **form elicitation** (OPE-259, MCP 2026-07-28, fluxo sem estado).
 * Módulo puro: leitura do desafio, regra de quem decide, mensagens em pt-BR e o mapa dos produtos do Google
 * Workspace. O handler da conexão fica em `server/mcp/approval.ts`.
 *
 * Regras do dono:
 * - O Opex só responde sozinho com "Permitir uma vez" (`ALLOW_ONCE`): nunca escolhe uma opção persistente.
 * - As opções "Sempre…" só aparecem no card, como escolha explícita do dono; no portal do cliente o card mostra
 *   apenas "Permitir uma vez" e "Não permitir" (D2).
 * - O `requestState` nunca é guardado: a decisão do card é aplicada numa chamada nova da mesma ferramenta, com os
 *   mesmos argumentos, respondendo ao desafio novo (decisão adiada).
 */

/** `auto`: responde "Permitir uma vez" sozinho; `ask`: vira card; `answer`: responde com a escolha do card. */
export type McpApprovalMode = "auto" | "ask" | "answer"

export interface McpApprovalCallMode {
    mode: McpApprovalMode
    /** Escolha do card (`answer`). */
    choice?: string
    /**
     * Card respondido (`answer`): a escolha só vale para o mesmo pedido, emitido pela mesma conexão (`binding`). Pedido
     * novo diferente (outros destinatários, proprietários…) ou outra conexão/conta → nada é aprovado.
     */
    expected?: Pick<McpApprovalDto, "message" | "question" | "options" | "binding" | "fingerprint">
}

export type McpApprovalOptionKind = "allow_once" | "allow_always" | "deny" | "other"

export interface McpApprovalOption {
    value: string
    label: string
    kind: McpApprovalOptionKind
}

/** Desafio já interpretado (sem o `requestState`). */
export interface McpApprovalChallenge {
    /** Propriedade do formulário (`approval_choice` no Google). */
    field: string
    /** Detalhes da ação em Markdown, do servidor. */
    message: string
    question: string
    options: McpApprovalOption[]
    /** Algum texto passou do limite de exibição: o card não mostra tudo e as opções "Sempre…" saem. */
    truncated?: boolean
    /** Impressão do pedido INTEGRAL (antes de cortar os textos), calculada no servidor. */
    fingerprint?: string | null
}

export type McpProductKey = "gmail" | "drive" | "docs" | "sheets" | "slides" | "calendar" | "chat" | "tasks" | "contacts" | "workspace"

/** Card de aprovação (chat e execução do rotineiro). */
export interface McpApprovalDto {
    /** Nome do MCP no cadastro. */
    mcp: string
    /** Produto do Google Workspace pelo host (`null` nos outros MCPs). */
    product: string | null
    productKey: McpProductKey | null
    /** Nome original da ferramenta no MCP. */
    tool: string
    message: string
    question: string
    options: McpApprovalOption[]
    /** Opção escolhida (depois da decisão). */
    choice: string | null
    /**
     * Impressão da conexão que emitiu o pedido (hash do MCP, endereço e autorização OAuth; nada legível). A resposta do
     * card só é aplicada pela mesma conexão e conta.
     */
    binding?: string | null
    /**
     * Impressão do pedido integral (mensagem e formulário completos, antes do corte para exibição). A resposta do card só
     * vale para um pedido novo com a mesma impressão.
     */
    fingerprint?: string | null
}

export const MCP_APPROVAL_MAX_ROUNDS = 3
export const ALLOW_ONCE = "ALLOW_ONCE"
export const DENY_ONCE = "DENY_ONCE"

const DEFAULT_LABELS: Record<string, string> = {
    ALLOW_ONCE: "Permitir uma vez",
    DENY_ONCE: "Não permitir",
    ALLOW_TOOL_ALWAYS: "Sempre permitir esta ferramenta",
    ALLOW_RESOURCE_ALWAYS: "Sempre permitir para este item",
    ALLOW_AUDIENCE_ALWAYS: "Sempre permitir para estes destinatários",
    ALLOW_OWNER_ALWAYS: "Sempre permitir para estes proprietários",
}

export function approvalOptionKind(value: string): McpApprovalOptionKind {
    if (value === ALLOW_ONCE) return "allow_once"
    if (/^DENY/.test(value)) return "deny"
    if (/^ALLOW_.*_ALWAYS$/.test(value)) return "allow_always"
    return "other"
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "")
const MAX_MESSAGE = 8_000
const MAX_QUESTION = 500
const MAX_LABEL = 200
const tooLong = (value: unknown, max: number) => typeof value === "string" && value.length > max

/** Algum rótulo de opção (`enumNames` ou `oneOf.title`) passa do limite de exibição? */
function labelsTooLong(schema: Record<string, unknown>): boolean {
    const labels = Array.isArray(schema.enumNames) ? schema.enumNames : Array.isArray(schema.oneOf) ? schema.oneOf.map((item) => (isRecord(item) ? item.title : null)) : []
    return labels.some((label) => tooLong(label, MAX_LABEL))
}

/**
 * Forma canônica (chaves ordenadas) do pedido integral — mensagem e formulário completos — para a impressão que vincula a
 * resposta do card ao pedido (o hash é calculado no servidor).
 */
export function canonicalApprovalRequest(params: unknown): string {
    const canonical = (value: unknown): unknown =>
        Array.isArray(value) ? value.map(canonical) : isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value
    const record = isRecord(params) ? params : {}
    return JSON.stringify(canonical({ message: record.message ?? null, requestedSchema: record.requestedSchema ?? null }))
}

function optionsOf(schema: Record<string, unknown>): McpApprovalOption[] {
    const build = (value: string, label: unknown) => ({ value, label: text(label, MAX_LABEL) || DEFAULT_LABELS[value] || value, kind: approvalOptionKind(value) })
    if (Array.isArray(schema.enum)) {
        const names = Array.isArray(schema.enumNames) ? schema.enumNames : []
        return schema.enum.flatMap((value, index) => (typeof value === "string" && value ? [build(value, names[index])] : []))
    }
    if (Array.isArray(schema.oneOf)) return schema.oneOf.flatMap((item) => (isRecord(item) && typeof item.const === "string" && item.const ? [build(item.const, item.title)] : []))
    return []
}

/**
 * Lê um pedido `elicitation/create` em modo formulário. Só entende o formulário de escolha única (uma propriedade
 * com `enum`/`enumNames` ou `oneOf`); qualquer outro (vários campos, texto livre) devolve `null`.
 */
export function parseApprovalRequest(params: unknown): McpApprovalChallenge | null {
    if (!isRecord(params)) return null
    if (params.mode !== undefined && params.mode !== "form") return null
    const schema = isRecord(params.requestedSchema) ? params.requestedSchema : null
    const properties = schema && isRecord(schema.properties) ? Object.entries(schema.properties) : []
    if (properties.length !== 1) return null
    const [field, property] = properties[0]
    if (!isRecord(property)) return null
    const all = optionsOf(property)
    if (!all.length) return null
    // O card não mostra o pedido inteiro: sem opções persistentes, cujo alcance poderia estar no trecho cortado.
    const truncated = tooLong(params.message, MAX_MESSAGE) || tooLong(property.title, MAX_QUESTION) || labelsTooLong(property)
    const options = truncated ? all.filter((option) => option.kind !== "allow_always") : all
    // Sem opção que o card possa oferecer (ex.: só "Sempre…" num pedido cortado): não é suportado — nunca um card sem ações.
    if (!options.length) return null
    return { field, message: text(params.message, MAX_MESSAGE), question: text(property.title, MAX_QUESTION) || "Permitir esta ação?", options, ...(truncated ? { truncated: true } : {}) }
}

export type ElicitationDecision = { type: "accept"; value: string } | { type: "ask" } | { type: "decline" } | { type: "error"; reason: "option_unavailable" | "challenge_changed" }

/**
 * O pedido novo (a resposta do card é aplicada numa chamada nova) é o mesmo que o dono viu? Mesma mensagem, mesma
 * pergunta e a opção escolhida com o mesmo rótulo — o alcance de uma opção "Sempre…" aparece nesses textos.
 */
export function sameChallenge(expected: Pick<McpApprovalDto, "message" | "question" | "options" | "fingerprint">, challenge: McpApprovalChallenge, choice: string): boolean {
    // Pedido integral: a impressão cobre também o que o corte de exibição escondeu (ex.: a lista de proprietários).
    if (expected.fingerprint && expected.fingerprint !== challenge.fingerprint) return false
    if (expected.message !== challenge.message || expected.question !== challenge.question) return false
    const before = expected.options.find((option) => option.value === choice)
    const now = challenge.options.find((option) => option.value === choice)
    return !!before && !!now && before.label === now.label
}

/** Quem responde ao desafio: `auto` só com "Permitir uma vez"; `answer` só com a escolha ainda oferecida. */
export function decideElicitation(challenge: McpApprovalChallenge | null, call: McpApprovalCallMode): ElicitationDecision {
    if (!challenge) return { type: "decline" }
    if (call.mode === "ask") return { type: "ask" }
    if (call.mode === "auto") return challenge.options.some((option) => option.value === ALLOW_ONCE) ? { type: "accept", value: ALLOW_ONCE } : { type: "ask" }
    if (!call.choice || !isOfferedChoice(challenge.options, call.choice)) return { type: "error", reason: "option_unavailable" }
    if (call.expected && !sameChallenge(call.expected, challenge, call.choice)) return { type: "error", reason: "challenge_changed" }
    return { type: "accept", value: call.choice }
}

export const isOfferedChoice = (options: readonly McpApprovalOption[], choice: string) => options.some((option) => option.value === choice)

/** Opções do portal do cliente (D2): sem as persistentes. */
export function portalOptions(options: readonly McpApprovalOption[]): McpApprovalOption[] {
    return options.filter((option) => option.kind === "allow_once" || option.kind === "deny")
}

/**
 * Botões do card (recomendação do Google): "Permitir uma vez" é o principal, as outras opções que permitem ficam no
 * menu do mesmo botão e a primeira que nega é um botão separado.
 */
export function approvalButtons(options: readonly McpApprovalOption[]): { primary: McpApprovalOption | null; more: McpApprovalOption[]; deny: McpApprovalOption | null } {
    const allows = options.filter((option) => option.kind !== "deny")
    const primary = allows.find((option) => option.kind === "allow_once") ?? allows[0] ?? null
    return { primary, more: allows.filter((option) => option !== primary), deny: options.find((option) => option.kind === "deny") ?? null }
}

/** Opção que nega (o "Não permitir" do card). */
export const isDenyChoice = (choice: string) => approvalOptionKind(choice) === "deny"

const PRODUCTS: Record<string, { name: string; key: McpProductKey }> = {
    "gmailmcp.googleapis.com": { name: "Gmail", key: "gmail" },
    "drivemcp.googleapis.com": { name: "Google Drive", key: "drive" },
    "docsmcp.googleapis.com": { name: "Google Docs", key: "docs" },
    "sheetsmcp.googleapis.com": { name: "Google Planilhas", key: "sheets" },
    "slidesmcp.googleapis.com": { name: "Google Apresentações", key: "slides" },
    "calendarmcp.googleapis.com": { name: "Google Agenda", key: "calendar" },
    "chatmcp.googleapis.com": { name: "Google Chat", key: "chat" },
    "tasksmcp.googleapis.com": { name: "Google Tasks", key: "tasks" },
    "people.googleapis.com": { name: "Google Contatos", key: "contacts" },
    "workspacemcp.googleapis.com": { name: "Google Workspace", key: "workspace" },
}

function hostOf(url: string): string | null {
    try {
        return new URL(url).hostname.toLowerCase()
    } catch {
        return null
    }
}

/**
 * MCP do Google Workspace: o servidor pede a aprovação ele mesmo, então o Opex não mostra o card prévio (D1) e
 * deixa o card do Google decidir.
 */
export function serverHandlesApproval(url: string | null | undefined): boolean {
    const host = url ? hostOf(url) : null
    return !!host && (/^[a-z0-9-]*mcp\.googleapis\.com$/.test(host) || host === "people.googleapis.com")
}

export function googleProductOf(url: string | null | undefined): { name: string; key: McpProductKey } | null {
    const host = url ? hostOf(url) : null
    if (!host || !serverHandlesApproval(url)) return null
    return PRODUCTS[host] ?? { name: "Google Workspace", key: "workspace" }
}

/** Card a partir do desafio. */
export function approvalDto(server: { name: string; url?: string | null }, tool: string, challenge: McpApprovalChallenge, binding: string | null = null): McpApprovalDto {
    const product = googleProductOf(server.url)
    return { mcp: server.name, product: product?.name ?? null, productKey: product?.key ?? null, tool, message: challenge.message, question: challenge.question, options: challenge.options, choice: null, binding, fingerprint: challenge.fingerprint ?? null }
}

/** Resultado de erro do Google (`isError`): negação do usuário ou bloqueio do administrador. */
export type McpApprovalFailure = "denied" | "admin_block"

export function approvalFailureOf(result: unknown): McpApprovalFailure | null {
    if (!isRecord(result) || result.isError !== true) return null
    const meta = isRecord(result._meta) ? result._meta["google.com/error"] : null
    const details = isRecord(meta) && Array.isArray(meta.details) ? meta.details : []
    for (const detail of details) {
        const reason = isRecord(detail) ? detail.reason : null
        if (reason === "UserDeniedAction") return "denied"
        if (reason === "AdminPolicyBlock") return "admin_block"
    }
    const content = Array.isArray(result.content) ? result.content : []
    const joined = content.map((item) => (isRecord(item) && typeof item.text === "string" ? item.text : "")).join("\n")
    if (/UserDeniedAction|declined the confirmation request|recusou a solicita[cç][aã]o de confirma[cç][aã]o/i.test(joined)) return "denied"
    if (/AdminPolicyBlock|administrator has blocked|administrador bloqueou/i.test(joined)) return "admin_block"
    return null
}

/** Erro JSON-RPC `-32021 MissingRequiredClientCapability`. */
export function isMissingCapability(error: unknown): boolean {
    for (let current: unknown = error, depth = 0; current && depth < 5; current = (current as { cause?: unknown }).cause, depth++) {
        if (isRecord(current) && current.code === -32021) return true
        if (current instanceof Error && /-32021|MissingRequiredClientCapability/.test(current.message)) return true
    }
    return false
}

export const MCP_APPROVAL_MESSAGES = {
    denied: (mcp: string) => `MCP ${mcp}: o usuário não permitiu esta ação. Pare e reconheça a decisão; não tente de novo nem use outra ferramenta de escrita.`,
    adminBlock: (mcp: string) => `MCP ${mcp}: o administrador do Google Workspace bloqueou esta ação para agentes externos.`,
    missingCapability: (mcp: string) => `MCP ${mcp}: esta ação exige aprovação (form elicitation) e o cliente não a declarou.`,
    challengeChanged: (mcp: string) =>
        `MCP ${mcp}: o pedido de aprovação mudou desde o card (ex.: outros destinatários ou proprietários) ou veio de outra conexão. Nada foi aprovado: peça a ação de novo para ver o pedido atual.`,
    optionUnavailable: (mcp: string) => `MCP ${mcp}: a opção escolhida não é mais oferecida pelo servidor. Peça a ação de novo para ver as opções atuais.`,
    tooManyRounds: (mcp: string) => `MCP ${mcp}: o servidor pediu aprovação mais de ${MCP_APPROVAL_MAX_ROUNDS} vezes na mesma chamada.`,
    unsupportedForm: (mcp: string) => `MCP ${mcp}: o servidor pediu dados que o Opex não preenche (só aprovações de escolha única são suportadas).`,
}

/** Retorno ao agente quando o dono nega no card. */
export function approvalDeniedFollowUp(summary: string): string {
    return `O usuário NÃO PERMITIU a ação "${summary}". Ela não foi executada. Pare e reconheça a decisão: não repita a ação nem tente outra ferramenta de escrita, a menos que o usuário peça de novo.`
}

/** Regra para os modelos que usam MCP (recomendação do Google, adaptada). */
export const MCP_APPROVAL_GUIDANCE = [
    "Ao usar ferramentas de MCP (ex.: Gmail, Google Drive, Google Agenda):",
    "1. Escolha a ferramenta que corresponde diretamente ao pedido (ex.: para enviar um e-mail, a ferramenta de enviar, não a de rascunho). Ações sensíveis param sozinhas para a aprovação do usuário antes de executar.",
    "2. Se a chamada falhar porque o usuário negou, recusou ou cancelou a aprovação, pare na hora e reconheça a decisão. Não repita a ação nem chame outra ferramenta de escrita, a menos que o usuário peça explicitamente numa nova mensagem.",
].join("\n")
