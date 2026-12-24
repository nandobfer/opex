/**
 * Eventos do OpenCode 2.x (`event.subscribe`, SSE global) normalizados para as sessões longas do
 * app (desenvolvimento agêntico). Módulo PURO: sem rede, testável. Os payloads do servidor são
 * lidos de forma defensiva — o contrato da 2.x ainda muda entre versões.
 */

export interface OpencodeTokenUsage {
    input: number
    output: number
    reasoning: number
    /** Cache lido/escrito (`tokens.cache`, OPE-205); `null`/ausente = o evento não informou. */
    cacheRead?: number | null
    cacheWrite?: number | null
}

export interface OpencodeFormFieldOption {
    value: string
    label: string
    description?: string
}

/** Campo de formulário do agente (pergunta), no formato que a tela desenha. */
export interface OpencodeFormFieldDto {
    key: string
    type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external"
    title: string | null
    description: string | null
    required: boolean
    options: OpencodeFormFieldOption[]
    /** Com opções: aceita também texto livre. */
    custom: boolean
    placeholder: string | null
    defaultValue: string | number | boolean | string[] | null
    url: string | null
}

export interface OpencodeFormDto {
    id: string
    title: string
    fields: OpencodeFormFieldDto[]
}

export interface OpencodePermissionDto {
    id: string
    action: string
    resources: string[]
    message: string | null
    /** Chamada de ferramenta que pediu a permissão (`source.id`), quando o OpenCode informa. */
    toolCallId?: string | null
}

/** Erro do provedor numa nova tentativa agendada pelo OpenCode (`session.retry.scheduled`). */
export interface OpencodeRetryError {
    /** Classificação do OpenCode (ex.: `provider.rate-limit`, `provider.quota`); `null` se ausente. */
    type: string | null
    message: string
    status: number | null
}

/** Nova tentativa do OpenCode após falha do provedor: `at` = instante (epoch ms) da próxima tentativa. */
export interface OpencodeRetry {
    attempt: number
    at: number
    error: OpencodeRetryError
}

export type OpencodeSessionEvent =
    /** `block`: parte de texto de origem (`assistantMessageID:ordinal`), quando o evento informa. */
    | { kind: "text"; delta: string; block?: string }
    | { kind: "reasoning"; delta?: string }
    | { kind: "tool-start"; id: string; name: string }
    | { kind: "tool-called"; id: string; input: Record<string, unknown> }
    | { kind: "tool-progress"; id: string; output: string | null }
    | { kind: "tool-done"; id: string; output: string }
    | { kind: "tool-error"; id: string; message: string; output: string }
    | { kind: "step"; stepId: string | null; costUsd: number; tokens: OpencodeTokenUsage }
    | { kind: "notice"; message: string }
    | ({ kind: "retry" } & OpencodeRetry)
    | { kind: "permission"; permission: OpencodePermissionDto }
    | { kind: "permission-replied"; id: string }
    | { kind: "form"; form: OpencodeFormDto }
    | { kind: "form-closed"; id: string }
    | { kind: "moved"; directory: string }
    /** Item da caixa de entrada entregue ao modelo (ex.: mensagem enviada no meio da execução, OPE-280). */
    | { kind: "inbox-delivered"; id: string }
    /** Começo de uma execução da sessão (o OpenCode acorda a sessão com o resultado de um subagente, OPE-216). */
    | { kind: "start" }
    /** Job em segundo plano (subagente, comando de terminal…) mudou de estado (OpenCode 2.4). */
    | { kind: "job"; id: string; jobKind: string; status: string }
    | { kind: "end"; outcome: "succeeded" }
    | { kind: "end"; outcome: "failed"; message: string; error?: OpencodeRetryError }
    | { kind: "end"; outcome: "interrupted"; reason: string }

type Raw = Record<string, unknown>
const isObj = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === "string" ? value : null)
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0)
const numOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const errorMessage = (value: unknown, fallback: string) => (isObj(value) ? (str(value.message) ?? fallback) : fallback)

/** Erro do provedor (`{ type, message, status }`) do evento; o que faltar fica nulo. */
const providerError = (value: unknown): OpencodeRetryError | undefined => {
    if (!isObj(value)) return undefined
    return { type: str(value.type), message: str(value.message) ?? "erro desconhecido", status: typeof value.status === "number" ? value.status : null }
}

/** Sessão do evento: `form.created` traz em `data.form.sessionID`; `experimental.job.updated`, em `data.info.sessionID`; os demais, em `data.sessionID`. */
export function opencodeEventSessionId(event: unknown): string | null {
    if (!isObj(event) || !isObj(event.data)) return null
    const data = event.data
    if (event.type === "form.created" && isObj(data.form)) return str(data.form.sessionID)
    if (event.type === "experimental.job.updated" && isObj(data.info)) return str(data.info.sessionID)
    return str(data.sessionID)
}

/** Texto das partes de conteúdo de uma ferramenta (`[{ type: "text", text }]`). */
export function toolContentText(content: unknown): string {
    if (!Array.isArray(content)) return ""
    return content
        .map((part) => {
            if (!isObj(part)) return ""
            if (part.type === "text") return str(part.text) ?? ""
            if (part.type === "file") return `[arquivo ${str(part.name) ?? str(part.uri) ?? ""}]`
            return ""
        })
        .filter(Boolean)
        .join("\n")
}

const FIELD_TYPES = ["string", "number", "integer", "boolean", "multiselect", "external"] as const

function toFormField(raw: unknown): OpencodeFormFieldDto | null {
    if (!isObj(raw) || typeof raw.key !== "string" || raw.hidden === true) return null
    const type = FIELD_TYPES.find((item) => item === raw.type)
    if (!type) return null
    const options = Array.isArray(raw.options)
        ? raw.options.filter(isObj).map((option) => ({
              value: String(option.value ?? ""),
              label: String(option.label ?? option.value ?? ""),
              ...(typeof option.description === "string" ? { description: option.description } : {}),
          }))
        : []
    const fallback = raw.default
    const defaultValue =
        typeof fallback === "string" || typeof fallback === "number" || typeof fallback === "boolean"
            ? fallback
            : Array.isArray(fallback)
              ? fallback.filter((item): item is string => typeof item === "string")
              : null
    return {
        key: raw.key,
        type,
        title: str(raw.title),
        description: str(raw.description),
        required: raw.required === true,
        options,
        custom: raw.custom === true,
        placeholder: str(raw.placeholder),
        defaultValue,
        url: str(raw.url),
    }
}

export function toOpencodeForm(raw: unknown): OpencodeFormDto | null {
    if (!isObj(raw) || typeof raw.id !== "string") return null
    const fields = Array.isArray(raw.fields) ? raw.fields.map(toFormField).filter((field): field is OpencodeFormFieldDto => field !== null) : []
    return { id: raw.id, title: str(raw.title) ?? "Pergunta do agente", fields }
}

export function toOpencodePermission(raw: unknown): OpencodePermissionDto | null {
    if (!isObj(raw) || typeof raw.id !== "string") return null
    const source = isObj(raw.source) ? raw.source : null
    return {
        id: raw.id,
        action: str(raw.action) ?? "ferramenta",
        resources: Array.isArray(raw.resources) ? raw.resources.filter((item): item is string => typeof item === "string") : [],
        message: str(raw.message),
        ...(source && source.type === "tool" && str(source.id) ? { toolCallId: str(source.id) } : {}),
    }
}

/** Evento do servidor → evento da sessão. `null` = de outra sessão ou sem interesse aqui. */
export function normalizeOpencodeEvent(event: unknown, sessionId: string): OpencodeSessionEvent | null {
    if (!isObj(event) || typeof event.type !== "string" || !isObj(event.data)) return null
    if (opencodeEventSessionId(event) !== sessionId) return null
    const data = event.data
    const id = str(data.id)
    switch (event.type) {
        case "session.text.delta": {
            const delta = str(data.delta)
            if (!delta) return null
            const messageId = str(data.assistantMessageID)
            const ordinal = typeof data.ordinal === "number" ? data.ordinal : null
            return messageId && ordinal !== null ? { kind: "text", delta, block: `${messageId}:${ordinal}` } : { kind: "text", delta }
        }
        case "session.reasoning.started":
            return { kind: "reasoning" }
        case "session.reasoning.delta": {
            const delta = str(data.delta)
            return delta ? { kind: "reasoning", delta } : { kind: "reasoning" }
        }
        case "session.tool.input.started":
            return id ? { kind: "tool-start", id, name: str(data.name) ?? "ferramenta" } : null
        case "session.tool.called":
            return id ? { kind: "tool-called", id, input: isObj(data.input) ? data.input : {} } : null
        case "session.tool.progress": {
            if (!id) return null
            const meta = isObj(data.metadata) ? data.metadata : {}
            return { kind: "tool-progress", id, output: str(meta.output) }
        }
        case "session.tool.success": {
            if (!id) return null
            const meta = isObj(data.metadata) ? data.metadata : {}
            return { kind: "tool-done", id, output: toolContentText(data.content) || (str(meta.output) ?? "") }
        }
        case "session.tool.failed":
            return id ? { kind: "tool-error", id, message: errorMessage(data.error, "Falha na ferramenta"), output: toolContentText(data.content) } : null
        case "session.step.ended": {
            const tokens = isObj(data.tokens) ? data.tokens : {}
            const cache = isObj(tokens.cache) ? tokens.cache : null
            return {
                kind: "step",
                stepId: str(data.assistantMessageID) ?? str(event.id),
                costUsd: num(data.cost),
                tokens: { input: num(tokens.input), output: num(tokens.output), reasoning: num(tokens.reasoning), cacheRead: cache ? numOrNull(cache.read) : null, cacheWrite: cache ? numOrNull(cache.write) : null },
            }
        }
        case "session.step.failed":
            return { kind: "notice", message: `Passo do modelo falhou: ${errorMessage(data.error, "erro desconhecido")}` }
        case "session.retry.scheduled":
            return { kind: "retry", attempt: num(data.attempt), at: num(data.at), error: providerError(data.error) ?? { type: null, message: "erro desconhecido", status: null } }
        case "session.execution.started":
            return { kind: "start" }
        case "experimental.job.updated": {
            const info = isObj(data.info) ? data.info : {}
            const jobId = str(info.id)
            return jobId ? { kind: "job", id: jobId, jobKind: str(info.kind) ?? "job", status: str(info.status) ?? "running" } : null
        }
        case "session.execution.succeeded":
            return { kind: "end", outcome: "succeeded" }
        case "session.execution.failed": {
            // O erro estruturado permite reconhecer cota/limite que encerra a execução (`provider.quota` etc.).
            const error = providerError(data.error)
            return { kind: "end", outcome: "failed", message: errorMessage(data.error, "O agente terminou com erro"), ...(error ? { error } : {}) }
        }
        case "session.execution.interrupted":
            return { kind: "end", outcome: "interrupted", reason: str(data.reason) ?? "user" }
        case "permission.asked": {
            const permission = toOpencodePermission(data)
            return permission ? { kind: "permission", permission } : null
        }
        case "permission.replied": {
            const requestId = str(data.requestID)
            return requestId ? { kind: "permission-replied", id: requestId } : null
        }
        case "form.created": {
            const form = toOpencodeForm(data.form)
            return form ? { kind: "form", form } : null
        }
        case "form.replied":
        case "form.cancelled":
            return id ? { kind: "form-closed", id } : null
        case "session.inbox.delivered": {
            const inboxId = str(data.inboxID)
            return inboxId ? { kind: "inbox-delivered", id: inboxId } : null
        }
        case "session.moved": {
            const location = isObj(data.location) ? data.location : {}
            const directory = str(location.directory)
            return directory ? { kind: "moved", directory } : null
        }
        default:
            return null
    }
}

/** Aviso de uma nova tentativa do OpenCode (o mesmo texto de antes da detecção de limite). */
export function retryNotice(retry: OpencodeRetry): string {
    return `Nova tentativa (${retry.attempt}) após falha do provedor: ${retry.error.message}`
}

/** Tipos que o OpenCode dá aos erros de limite/cota do provedor (`provider.rate-limit` é repetido; os demais encerram a execução). */
const PROVIDER_LIMIT_TYPES = new Set(["provider.rate-limit", "provider.quota", "provider.free-limit", "provider.budget-limit", "provider.model-budget-limit"])
const PROVIDER_LIMIT_PATTERN = /rate[-_\s]?limit|too many requests|usage limit|quota|limit (?:reached|exhausted|exceeded)/i

/**
 * O erro do provedor é de limite de uso/cota (ex.: cota da Anthropic esgotada, que chega como 429
 * `provider.rate-limit`)? Sobrecarga, erro interno, transporte e tempo limite não contam.
 */
export function isProviderLimitError(error: OpencodeRetryError): boolean {
    if (error.type && PROVIDER_LIMIT_TYPES.has(error.type)) return true
    if (error.status === 429) return true
    if (error.type && error.type.startsWith("provider.") && error.type !== "provider.error" && error.type !== "provider.unknown") return false
    return PROVIDER_LIMIT_PATTERN.test(error.message)
}

/** Quando desistir das novas tentativas do OpenCode por limite: espera maior que `maxWaitMs` ou a partir da tentativa `maxAttempts`. */
export interface ProviderLimitPolicy {
    maxWaitMs: number
    maxAttempts: number
}

/** Política de todo turno do OpenCode do app (padrão do `runAgentTurn`, OPE-181): desiste se a próxima tentativa for daqui a mais de 60 s ou na 3ª tentativa por limite. */
export const DEFAULT_PROVIDER_LIMIT_POLICY: ProviderLimitPolicy = { maxWaitMs: 60_000, maxAttempts: 3 }

/**
 * Desistir desta nova tentativa? Só para erro de limite/cota, quando a próxima tentativa agendada
 * fica longe demais (o `retry-after` da cota pode ser de horas) ou já é a N-ésima por limite.
 * Limites passageiros de poucos segundos continuam com o OpenCode tentando.
 */
export function shouldAbandonRetry(retry: OpencodeRetry, now: number, policy: ProviderLimitPolicy): boolean {
    if (!isProviderLimitError(retry.error)) return false
    return retry.at - now > policy.maxWaitMs || retry.attempt >= policy.maxAttempts
}

/** Resumo curto da entrada de uma ferramenta (comando, arquivo, padrão…), para a linha da tela. */
export function describeToolInput(input: Record<string, unknown>): string | null {
    for (const key of ["command", "filePath", "file_path", "path", "pattern", "url", "query", "description", "directory"]) {
        const value = input[key]
        if (typeof value === "string" && value.trim()) return value.trim().slice(0, 500)
    }
    return null
}

/** `provedor/modelo` → referência do OpenCode (o id do modelo pode ter barras). */
export function toOpencodeModelRef(model: string, variant?: string | null): { id: string; providerID: string; variant?: string } {
    const index = model.indexOf("/")
    if (index <= 0) throw new Error(`Modelo inválido para o OpenCode: ${model} (use provedor/modelo)`)
    return { providerID: model.slice(0, index), id: model.slice(index + 1), ...(variant ? { variant } : {}) }
}
