import type { CredentialEntry } from "@opencode/client"
import { format, formatDistanceStrict } from "date-fns"
import { ptBR } from "date-fns/locale"
import { OPENCODE_METHOD_KIND_LABELS } from "./constants"
import { exportFileSchema, type ExportedCredential, type OpencodeImportItemDto, type OpencodeImportStatus } from "./types"

/**
 * Regras puras do Exportar / Importar das contas do OpenCode (OPE-237): leitura do JSON do `opencode auth export`,
 * comparação com o cofre atual e o resumo da importação. O valor das credenciais só é comparado aqui (no servidor);
 * o DTO da pré-visualização nunca o carrega.
 */

export interface ImportParseIssue {
    path: string
    message: string
}

export type ParseExportResult = { ok: true; entries: ExportedCredential[] } | { ok: false; errors: ImportParseIssue[] }

/** `[3].value.key` a partir do caminho do Zod. */
export function formatIssuePath(path: readonly PropertyKey[]): string {
    return path.map((part, index) => (typeof part === "number" ? `[${part}]` : `${index === 0 ? "" : "."}${String(part)}`)).join("")
}

/** Linha e coluna (1-based) de uma posição do texto. */
function lineColumn(text: string, position: number): { line: number; column: number } {
    const before = text.slice(0, position).split("\n")
    return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 }
}

/** Mensagem em pt-BR para o `SyntaxError` do `JSON.parse`, com linha e coluna quando o motor informa. */
export function describeJsonSyntaxError(text: string, error: unknown): string {
    const message = error instanceof Error ? error.message : ""
    const lineMatch = /line (\d+) column (\d+)/i.exec(message)
    if (lineMatch) return `JSON inválido na linha ${lineMatch[1]}, coluna ${lineMatch[2]}`
    const positionMatch = /position (\d+)/i.exec(message)
    if (positionMatch) {
        const { line, column } = lineColumn(text, Number(positionMatch[1]))
        return `JSON inválido na linha ${line}, coluna ${column}`
    }
    if (/end of (JSON )?input|Unterminated/i.test(message)) return "JSON incompleto: o texto termina antes de fechar a lista ou um objeto"
    return "JSON inválido: confira se o texto é o mesmo gerado pelo Exportar ou pelo opencode auth export"
}

/** Lê o texto (arquivo ou colado) como o JSON do `opencode auth export`. Array vazio é válido (lista vazia). */
export function parseExportJson(text: string): ParseExportResult {
    if (text.trim() === "") return { ok: false, errors: [{ path: "", message: "Cole o JSON ou envie um arquivo .json" }] }
    let raw: unknown
    try {
        raw = JSON.parse(text)
    } catch (error) {
        return { ok: false, errors: [{ path: "", message: describeJsonSyntaxError(text, error) }] }
    }
    const parsed = exportFileSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, errors: parsed.error.issues.slice(0, 20).map((issue) => ({ path: formatIssuePath(issue.path), message: issue.message })) }
    return { ok: true, entries: parsed.data }
}

type AnyValue = ExportedCredential["value"] | CredentialEntry["value"]

/** JSON com as chaves ordenadas (comparação de metadados sem depender da ordem). */
function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`
    if (value && typeof value === "object") {
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
            .join(",")}}`
    }
    return JSON.stringify(value ?? null)
}

const accountIdOf = (value: AnyValue): string | null => {
    const id = value.metadata?.accountID
    return typeof id === "string" && id !== "" ? id : null
}

/**
 * Mesma conta pelo conteúdo (sem o id): chave igual; OAuth com o mesmo método e o mesmo `accountID` (quando os dois
 * têm) ou o mesmo refresh token (sem refresh, o mesmo access token; tokens vazios nunca casam); externa com o mesmo
 * método e os mesmos metadados.
 */
export function sameAccount(a: AnyValue, b: AnyValue): boolean {
    if (a.type === "key" && b.type === "key") return a.key === b.key
    if (a.type === "oauth" && b.type === "oauth") {
        if (a.methodID !== b.methodID) return false
        const left = accountIdOf(a)
        const right = accountIdOf(b)
        if (left && right) return left === right
        if (a.refresh !== "" || b.refresh !== "") return a.refresh !== "" && a.refresh === b.refresh
        return a.access !== "" && a.access === b.access
    }
    if (a.type === "external" && b.type === "external") return a.methodID === b.methodID && stable(a.metadata ?? {}) === stable(b.metadata ?? {})
    return false
}

/** O que mudou no valor (nomes, nunca valores) e se a conta do OpenCode é mais recente (OAuth, decisão D3). */
function valueDiff(current: CredentialEntry["value"], incoming: ExportedCredential["value"]): { changes: string[]; olderOauth: boolean } {
    if (stable(current) === stable(incoming)) return { changes: [], olderOauth: false }
    if (current.type !== incoming.type) return { changes: ["tipo de login"], olderOauth: false }
    if (current.type === "oauth" && incoming.type === "oauth") {
        // O OAuth renova os tokens sozinho: um arquivo com validade igual ou mais antiga não substitui a do OpenCode.
        // `expires: 0` é "não expira": sem vencimento dos dois lados não dá para dizer qual é a mais recente, e os tokens mudaram.
        if (current.expires !== 0 && incoming.expires !== 0 && incoming.expires <= current.expires) return { changes: [], olderOauth: true }
        return { changes: current.methodID !== incoming.methodID ? ["método", "tokens"] : ["tokens"], olderOauth: false }
    }
    if (current.type === "key" && incoming.type === "key" && current.key !== incoming.key) return { changes: ["chave"], olderOauth: false }
    return { changes: ["metadados"], olderOauth: false }
}

export interface ImportIntegrationInfo {
    id: string
    name: string
    /** Rótulos dos métodos OAuth/externos pelo id (ex.: `claude-max` → "Claude Pro/Max"). */
    methodLabels?: Record<string, string>
}

/** Ação que o servidor executa para o item (só no servidor: carrega a credencial atual). */
export type ImportAction =
    | { kind: "none" }
    | { kind: "create"; activate: boolean }
    | { kind: "rename"; target: CredentialEntry; label: string }
    | { kind: "replace"; target: CredentialEntry; label: string }

export interface ClassifiedImportItem {
    entry: ExportedCredential
    item: OpencodeImportItemDto
    action: ImportAction
}

export const IMPORT_NOTES = {
    olderOauth: "A conta do OpenCode é mais recente: os tokens do arquivo não substituem os atuais",
    same: "Já está igual no OpenCode",
    unknownProvider: "O OpenCode não conhece este provider: a conta não será importada",
    duplicate: "Repetida no arquivo: só a primeira ocorrência é importada",
    foreignId: "O id já pertence a uma conta de outro provider no OpenCode: a conta não será importada",
} as const

function methodLabelOf(value: ExportedCredential["value"], integration: ImportIntegrationInfo | undefined): string {
    if (value.type === "key") return OPENCODE_METHOD_KIND_LABELS.key
    return integration?.methodLabels?.[value.methodID] ?? (value.type === "oauth" ? OPENCODE_METHOD_KIND_LABELS.oauth : OPENCODE_METHOD_KIND_LABELS.external)
}

/**
 * Compara cada conta do arquivo com o cofre atual. Identidade, em ordem: o mesmo id; senão, a mesma conta pelo conteúdo
 * no mesmo provider (`sameAccount`), sem duplicar conta que já existe com outro nome. Provider conhecido = listado pelo
 * OpenCode ou que já tem contas no cofre. Contas novas ativam como no `opencode auth import`: só a primeira marcada
 * como ativa de um provider que ainda não tem nenhuma conta.
 */
export function classifyImport(entries: readonly ExportedCredential[], existing: readonly CredentialEntry[], integrations: readonly ImportIntegrationInfo[]): ClassifiedImportItem[] {
    const integrationById = new Map(integrations.map((integration) => [integration.id, integration]))
    const withAccounts = new Set(existing.map((credential) => credential.integrationID))
    const seen: ExportedCredential[] = []
    const activated = new Set<string>()

    return entries.map((entry, key) => {
        const integration = integrationById.get(entry.integrationID)
        const base: OpencodeImportItemDto = {
            key,
            id: entry.id,
            integrationId: entry.integrationID,
            providerName: integration?.name ?? entry.integrationID,
            label: entry.label,
            method: entry.value.type,
            methodLabel: methodLabelOf(entry.value, integration),
            status: "unchanged",
            note: null,
            existingLabel: null,
            changes: [],
            expiresAt: entry.value.type === "oauth" ? entry.value.expires : null,
            currentExpiresAt: null,
            renewable: isRenewable(entry.value),
        }
        const result = (status: OpencodeImportStatus, action: ImportAction, extra: Partial<OpencodeImportItemDto> = {}): ClassifiedImportItem => ({ entry, item: { ...base, status, ...extra }, action })

        const repeated = seen.some((other) => other.id === entry.id || (other.integrationID === entry.integrationID && sameAccount(other.value, entry.value)))
        seen.push(entry)
        if (repeated) return result("duplicate", { kind: "none" }, { note: IMPORT_NOTES.duplicate })

        const byId = existing.find((credential) => credential.id === entry.id)
        if (byId && byId.integrationID !== entry.integrationID) return result("id_conflict", { kind: "none" }, { note: IMPORT_NOTES.foreignId })
        if (!integration && !withAccounts.has(entry.integrationID)) return result("unknown_provider", { kind: "none" }, { note: IMPORT_NOTES.unknownProvider })

        const byContent = byId ? undefined : existing.find((credential) => credential.integrationID === entry.integrationID && sameAccount(credential.value, entry.value))
        const target = byId ?? byContent
        if (!target) {
            const activate = entry.active && !withAccounts.has(entry.integrationID) && !activated.has(entry.integrationID)
            if (activate) activated.add(entry.integrationID)
            return result("new", { kind: "create", activate })
        }

        // Casou pelo id: o nome do arquivo vale. Casou pelo conteúdo: o nome atual do OpenCode fica.
        const label = byId ? entry.label || target.label : target.label
        const existingLabel = !byId && target.label !== entry.label ? target.label : null
        const currentExpiresAt = target.value.type === "oauth" && entry.value.type === "oauth" ? target.value.expires : null
        const { changes, olderOauth } = valueDiff(target.value, entry.value)
        const renamed = Boolean(byId) && label !== target.label
        if (changes.length > 0) return result("update", { kind: "replace", target, label }, { existingLabel, currentExpiresAt, changes: renamed ? [...changes, "nome"] : changes })
        if (renamed) return result("update", { kind: "rename", target, label }, { existingLabel, currentExpiresAt, changes: ["nome"], note: olderOauth ? IMPORT_NOTES.olderOauth : null })
        return result("unchanged", { kind: "none" }, { existingLabel, currentExpiresAt, note: olderOauth ? IMPORT_NOTES.olderOauth : IMPORT_NOTES.same })
    })
}

/** Só as contas que vão gravar algo (Nova e Atualiza) podem ser marcadas para importar. */
export const isSelectable = (status: OpencodeImportStatus): boolean => status === "new" || status === "update"

/**
 * OAuth que o OpenCode consegue renovar sozinho: tem refresh token e expira. O OpenCode renova quando
 * `expires !== 0 && expires <= agora + 5 min`; `expires: 0` é "não expira".
 */
export function isRenewable(value: ExportedCredential["value"]): boolean {
    return value.type === "oauth" && value.refresh !== "" && value.expires !== 0
}

/** Vencimento que força a renovação no primeiro uso (passado e diferente de 0, que seria "não expira"). */
export const RENEW_EXPIRES_AT = 1

/** Valor OAuth com o token de acesso vencido, para o OpenCode renovar com o refresh token no primeiro uso. */
export function renewedValue<T extends ExportedCredential["value"]>(value: T): T {
    return value.type === "oauth" ? { ...value, expires: RENEW_EXPIRES_AT } : value
}

/** "expira em 05/12 às 14:30 (em 3 dias)", "venceu há 2 horas" ou "não expira". */
export function formatTokenExpiry(expiresAt: number, now: number): { text: string; expired: boolean } {
    if (expiresAt === 0) return { text: "não expira", expired: false }
    if (!Number.isFinite(expiresAt) || Number.isNaN(new Date(expiresAt).getTime())) return { text: "data inválida", expired: false }
    const distance = formatDistanceStrict(expiresAt, now, { locale: ptBR })
    if (expiresAt <= now) return { text: `venceu há ${distance}`, expired: true }
    return { text: `expira em ${format(expiresAt, "dd/MM 'às' HH:mm", { locale: ptBR })} (em ${distance})`, expired: false }
}

/**
 * "Renovar imediatamente" (OPE-237): depois de classificar com o valor original (a D3 compara o `expires` do arquivo),
 * troca o valor das contas pedidas pelo valor com o token vencido. Só vale para OAuth renovável que vai ser gravada;
 * a conta que só renomearia passa a ser trocada, porque renovar exige regravar o token. Os demais ids são ignorados.
 */
export function applyRenewal(items: readonly ClassifiedImportItem[], renew: readonly string[]): { items: ClassifiedImportItem[]; renewed: Set<number>; ignored: number } {
    const wanted = new Set(renew)
    const renewed = new Set<number>()
    const next = items.map((item) => {
        if (!wanted.has(item.entry.id) || !isRenewable(item.entry.value) || item.action.kind === "none") return item
        renewed.add(item.item.key)
        const entry = { ...item.entry, value: renewedValue(item.entry.value) }
        const action: ImportAction = item.action.kind === "rename" ? { kind: "replace", target: item.action.target, label: item.action.label } : item.action
        return { ...item, entry, action }
    })
    return { items: next, renewed, ignored: wanted.size - renewed.size }
}

export interface ImportSummary {
    new: number
    update: number
    unchanged: number
    /** Não importáveis: provider desconhecido, repetidas no arquivo ou id de conta de outro provider. */
    blocked: number
    /** Contas marcadas para importar (só as importáveis contam). */
    selected: number
    selectedNew: number
    selectedUpdate: number
}

/** Contagem por situação e das marcadas (resumo do topo e "Importar N contas"). */
export function summarizeImport(items: readonly Pick<OpencodeImportItemDto, "key" | "status">[], selected: ReadonlySet<number>): ImportSummary {
    const summary: ImportSummary = { new: 0, update: 0, unchanged: 0, blocked: 0, selected: 0, selectedNew: 0, selectedUpdate: 0 }
    for (const item of items) {
        if (item.status === "new") summary.new += 1
        else if (item.status === "update") summary.update += 1
        else if (item.status === "unchanged") summary.unchanged += 1
        else summary.blocked += 1
        if (!selected.has(item.key) || !isSelectable(item.status)) continue
        summary.selected += 1
        if (item.status === "new") summary.selectedNew += 1
        else summary.selectedUpdate += 1
    }
    return summary
}

/** Providers distintos (para a auditoria e o evento), na ordem em que aparecem. */
export const distinctProviders = (entries: readonly { integrationID: string }[]): string[] => [...new Set(entries.map((entry) => entry.integrationID))]
