import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { formatResetIn } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/logic"
import type { QuotaProviderDto, QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"
import type { OpencodeAuthProviderDto } from "@/features/opencode-accounts/types"

/** Regras puras do painel da quota no Opex (OPE-234): % semanal no resumo, contas e vínculo com o OpenCode. */

/** Rótulo da janela semanal já traduzido pela lib (`WINDOW_LABELS`: "Weekly" → "Semanal"). */
export const WEEKLY_WINDOW_LABEL = "Semanal"

/**
 * Janela semanal da mesma conta da janela-resumo, para o "70% │ 10%" das linhas-resumo. Só a janela
 * chamada exatamente "Semanal" e com %; nada quando a própria janela-resumo já é a semanal.
 */
export function weeklyWindowFor(provider: Pick<QuotaProviderDto, "windows">, summary: QuotaWindowDto): QuotaWindowDto | null {
    if (summary.label === WEEKLY_WINDOW_LABEL) return null
    return provider.windows.find((window) => window.id !== summary.id && window.account === summary.account && window.label === WEEKLY_WINDOW_LABEL && window.usedPercent !== null) ?? null
}

/** Data e hora exata do reset ("02/12 às 14:30"), a mesma da dica das barras de janela. */
export function formatResetAt(resetAt: string): string {
    return format(new Date(resetAt), "dd/MM 'às' HH:mm", { locale: ptBR })
}

export interface WeeklyTooltipInfo {
    used: number
    /** Tempo até o reset (`formatResetIn`); `null` sem horário de reset. */
    resetIn: string | null
    /** Data e hora exata do reset; `null` sem horário de reset. */
    resetAt: string | null
    /** Nome acessível do % semanal: uso e, quando houver, o reinício. */
    ariaLabel: string
}

/** Dados do tooltip do % semanal das linhas-resumo (OPE-236), recalculados a cada tique do relógio. */
export function weeklyTooltipInfo(window: QuotaWindowDto, now: number): WeeklyTooltipInfo {
    const used = window.usedPercent ?? 0
    const resetIn = window.resetAt ? formatResetIn(window.resetAt, now) : null
    const resetAt = window.resetAt ? formatResetAt(window.resetAt) : null
    return { used, resetIn, resetAt, ariaLabel: `${WEEKLY_WINDOW_LABEL}: ${used}% usado${resetIn ? `, reinicia em ${resetIn}` : ""}` }
}

export interface QuotaAccountGroup {
    account: string | null
    windows: QuotaWindowDto[]
}

/** Janelas agrupadas por conta, na ordem do snapshot (cabeçalho por conta no provedor expandido). */
export function groupWindowsByAccount(windows: readonly QuotaWindowDto[]): QuotaAccountGroup[] {
    const groups = new Map<string | null, QuotaWindowDto[]>()
    for (const window of windows) {
        const group = groups.get(window.account)
        if (group) group.push(window)
        else groups.set(window.account, [window])
    }
    return [...groups.entries()].map(([account, items]) => ({ account, windows: items }))
}

/** Conta da quota ligada a uma credencial do OpenCode (botão de ativar). */
export interface QuotaAccountLink {
    integrationId: string
    accountId: string
    label: string
    active: boolean
}

/** Rótulos que o OpenCode dá a credenciais sem nome: o plugin não os usa como apelido da conta. */
const GENERIC_LABELS: ReadonlySet<string> = new Set(["default", "oauth", "api key"])

const normalize = (text: string) =>
    text
        .replace(/\s*\(active\)/giu, "")
        .replace(/\s+/gu, " ")
        .trim()
        .toLowerCase()

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")

/** O texto da conta é o rótulo, ou o rótulo seguido da categoria ("Rótulo (OAuth)", "Rótulo • OAuth"). */
const matchesLabel = (text: string, label: string) => text === label || [" (", " •", " ·"].some((separator) => text.startsWith(`${label}${separator}`))

/**
 * Credencial do OpenCode correspondente à conta que o plugin `opencode-quota` informou. O export não
 * traz o id da credencial: o plugin monta a conta pelo rótulo (apelido + categoria, apelido repetido
 * numerado, rótulo genérico sem apelido), então o vínculo é pelo nome e conservador — sem
 * correspondência única e segura, `null` (sem botão).
 * - Integração: a de mesmo id do provedor da quota ou que lista o id ou o nome dele em `providers` (nomes, sem caixa).
 * - Conta `null`: só quando a integração tem uma única credencial.
 * - Rótulo genérico nunca casa; o rótulo também vale sem o nome do provedor no início.
 * - Vence o rótulo mais longo; empate entre credenciais → `null`.
 */
export function matchQuotaAccount(provider: Pick<QuotaProviderDto, "id" | "name">, account: string | null, authProviders: readonly OpencodeAuthProviderDto[]): QuotaAccountLink | null {
    // `providers` traz os nomes dos providers do OpenCode (ex.: "Anthropic"), não os ids: compara com id e nome.
    const targets = new Set([provider.id, provider.name].map(normalize).filter(Boolean))
    const integration = authProviders.find((item) => item.id === provider.id) ?? authProviders.find((item) => item.providers.some((entry) => targets.has(normalize(entry))))
    if (!integration) return null
    const toLink = (credential: OpencodeAuthProviderDto["accounts"][number]): QuotaAccountLink => ({ integrationId: integration.id, accountId: credential.id, label: credential.label, active: credential.active })
    if (account === null) return integration.accounts.length === 1 ? toLink(integration.accounts[0]!) : null
    const text = normalize(account)
    if (!text) return null
    const brands = [provider.name, integration.name, provider.id, integration.id].map(normalize).filter(Boolean)
    let best: { score: number; credential: OpencodeAuthProviderDto["accounts"][number] } | null = null
    let tied = false
    for (const credential of integration.accounts) {
        const label = normalize(credential.label)
        if (!label || GENERIC_LABELS.has(label)) continue
        const variants = new Set([label, ...brands.map((brand) => label.replace(new RegExp(`^${escapeRegExp(brand)}\\s+`, "u"), "")).filter(Boolean)])
        const score = Math.max(0, ...[...variants].filter((variant) => !GENERIC_LABELS.has(variant) && matchesLabel(text, variant)).map((variant) => variant.length))
        if (!score) continue
        if (!best || score > best.score) {
            best = { score, credential }
            tied = false
        } else if (score === best.score) tied = true
    }
    return best && !tied ? toLink(best.credential) : null
}
