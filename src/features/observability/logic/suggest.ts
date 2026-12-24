import { MAX_GROUPS, MAX_LABEL_VALUES, type MetricGroupOutput } from "../project-schemas"
import { isSdkMetric, type MetricOutcome } from "../metric-types"
import type { MetricDto, ObservabilitySourcesDto } from "../types"

/** Ponto de partida do cadastro, a partir dos nomes que o projeto usa. Quem edita revisa: nada daqui é gravado sozinho. */

/** Métricas do processo ou do servidor web, sem relação com o uso do produto. */
export const isRuntimeMetric = (name: string) => /^(?:process|nodejs|go|python|promhttp|scrape|jvm)_|_process_cpu_|_nginx_connections_/.test(name)

/** Um contador de segundos (`..._seconds_total`) acumula tempo, não usos. */
export const withDurationSums = <T extends Pick<MetricDto, "name" | "type">>(metrics: readonly T[]): T[] =>
    metrics.map((metric) => (metric.type === "counter" && /_seconds_total$/.test(metric.name) ? { ...metric, type: "sum" } : metric))

const OPERATION_LABELS = ["operation", "action", "route", "handler", "endpoint", "path", "event", "name", "kind", "type"]
const OUTCOME_LABELS = ["outcome", "result", "status", "status_class", "status_code", "code", "success"]
/** Rótulos que, na métrica de falhas, dizem o tipo da falha. */
const FAILURE_LABELS = ["kind", "type", "reason", ...OUTCOME_LABELS]
const REQUEST_LABELS = new Set(["route", "handler", "endpoint", "path"])

export function suggestOutcome(value: string): MetricOutcome | null {
    const text = value.toLowerCase()
    if (/^[123](?:\d\d|xx)$/.test(text) || /^(?:ok|success|succeeded|successful|true|done|completed|sent|created)$/.test(text)) return "ok"
    if (/^4(?:\d\d|xx)$/.test(text) || /invalid|denied|reject|unauthori|forbidden|not_found|rate_limit|^client/.test(text)) return "client"
    if (/^5(?:\d\d|xx)$/.test(text) || /^server/.test(text)) return "server"
    if (/cancel|abort/.test(text)) return "cancelled"
    if (/err|fail|timeout|^false$/.test(text)) return "failure"
    return null
}

const pick = (metric: MetricDto, names: readonly string[]) => names.map((name) => metric.labels.find((label) => label.name === name)).find((label) => label && !label.truncated && label.values.length <= MAX_LABEL_VALUES)

export const suggestOutcomes = (values: readonly string[]) =>
    values.flatMap((value) => {
        const outcome = suggestOutcome(value)
        return outcome ? [{ value, outcome }] : []
    })

const FAILURES = /_(?:errors?|failures?|failed)_total$/
const stem = (name: string) => name.replace(/_(?:total|count|sum)$/, "").replace(/s$/, "")
/** `api_http_failures_total` são as falhas de `api_http_requests_total`. */
const subject = (name: string) => stem(name.replace(FAILURES, "")).replace(/_request$/, "")

export function suggestGroups(all: readonly MetricDto[]): MetricGroupOutput[] {
    const metrics = all.filter(({ name }) => !isSdkMetric(name) && !isRuntimeMetric(name))
    const has = (metric: MetricDto, label: string | null) => !label || metric.labels.some(({ name }) => name === label)
    const timing = new Set<string>()
    const groups: MetricGroupOutput[] = []
    const add = (total: MetricDto, histogram: MetricDto | null, sum: MetricDto | null) => {
        const outcome = pick(total, OUTCOME_LABELS)
        const operation = pick(total, OPERATION_LABELS)
        const failures = outcome ? undefined : metrics.find((item) => item.type === "counter" && FAILURES.test(item.name) && subject(item.name) === subject(total.name) && has(item, operation?.name ?? null))
        const kind = failures && pick(failures, FAILURE_LABELS.filter((name) => name !== operation?.name))
        const kinds = suggestOutcomes(kind?.values ?? [])
        const time = histogram && has(histogram, operation?.name ?? null) ? histogram : null
        groups.push({
            id: null,
            layer: /http|request/.test(total.name) || REQUEST_LABELS.has(operation?.name ?? "") ? "request" : "operation",
            operationLabel: operation?.name ?? null,
            single: operation ? null : stem(total.name).slice(0, 40),
            total: { metric: total.name, outcomeLabel: outcome?.name ?? null, outcomes: suggestOutcomes(outcome?.values ?? []), outcome: failures ? "ok" : null },
            failures: failures ? { metric: failures.name, ...(kind && kinds.length ? { outcomeLabel: kind.name, outcomes: kinds, outcome: null } : { outcomeLabel: null, outcomes: [], outcome: "failure" as const }) } : null,
            histogram: time?.name ?? null,
            durationSum: !time && sum && has(sum, operation?.name ?? null) ? sum.name : null,
            names: [],
        })
    }
    const find = (name: string, type: MetricDto["type"]) => metrics.find((item) => item.name === name && item.type === type) ?? null
    for (const total of metrics.filter(({ name, type }) => type === "counter" && name.endsWith("_total") && !FAILURES.test(name))) {
        const related = metrics.find(({ name, type }) => (type === "histogram" || type === "sum") && name.startsWith(stem(total.name)) && /duration|seconds|latency/.test(name))
        const base = related?.name.replace(/_sum$/, "")
        if (base) timing.add(base)
        add(total, base ? find(base, "histogram") : null, base ? (find(`${base}_sum`, "sum") ?? find(base, "sum")) : null)
    }
    // Sem contador próprio, a contagem vem junto da duração.
    for (const total of metrics.filter(({ name, type }) => type === "counter" && /(?:duration|seconds|latency).*_count$/.test(name))) {
        const base = total.name.replace(/_count$/, "")
        if (!timing.has(base)) add(total, find(base, "histogram"), find(`${base}_sum`, "sum"))
    }
    return groups.slice(0, MAX_GROUPS)
}

const plain = (text: string) => text.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "")

/** Nome, site, ambiente e repositório com o mesmo nome do projeto. */
export function suggestLinks(project: string, { websites, environments, repositories }: Pick<ObservabilitySourcesDto, "websites" | "environments" | "repositories">) {
    const key = plain(project)
    const website = websites.items.find(({ name }) => plain(name) === key) ?? websites.items.find(({ domain }) => domain.split(".").some((part) => plain(part) === key))
    const environment = environments.find(({ slug, name }) => plain(slug) === key || plain(name) === key)
    return {
        name: environment?.name ?? website?.name ?? project.charAt(0).toUpperCase() + project.slice(1),
        websiteId: website?.id ?? null,
        environmentId: environment?.id ?? null,
        repository: environment?.repository ?? repositories.find((repository) => plain(repository.split("/")[1] ?? "") === key) ?? null,
    }
}
