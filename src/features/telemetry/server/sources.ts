import type { ITelemetryProject, ITelemetrySource } from "@/lib/db/models/Telemetry"
import { lossText } from "../format"
import type { TelemetrySourceDto, TelemetryTransportDto } from "../types"

/** Situação de cada fonte (funções puras). Ordem: o ambiente se aplica, a coleta está ligada, a fonte responde, há sinais. */

export const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null)

interface ReceivedSignals {
    enabled: boolean
    count: number
    lastAt: Date | null
}

const receivedBase = (id: "browser" | "server", lastAt: Date | null) => ({ id, lastAt: iso(lastAt), checkedAt: null })
const OFF_MESSAGE = "Ligue a coleta deste ambiente na aba Geral."

/** Medições feitas no próprio servidor: não passam pelo envio do navegador nem comprovam que ele funciona. */
export function serverSource({ enabled, count, lastAt }: ReceivedSignals): TelemetrySourceDto {
    const base = receivedBase("server", lastAt)
    if (!enabled) return { ...base, state: "off", message: OFF_MESSAGE }
    if (count > 0) return { ...base, state: "receiving", message: null }
    return { ...base, state: "unused", message: "Nenhuma medição no período. Abra Tarefas para testar." }
}

/** Medições do navegador. Perdas aparecem mesmo quando outras medições chegaram, com a categoria de cada uma. */
export function browserSource({ enabled, count, lastAt, transport }: ReceivedSignals & { transport: TelemetryTransportDto }): TelemetrySourceDto {
    const base = receivedBase("browser", lastAt)
    if (!enabled) return { ...base, state: "off", message: OFF_MESSAGE }
    const { dropped, failed, refused, rejected, rejectedBy } = transport
    if (dropped + failed + refused + rejected === 0) {
        if (count > 0) return { ...base, state: "receiving", message: null }
        return { ...base, state: "unused", message: "Nenhuma medição chegou no período. Abra Tarefas e aplique um filtro para testar." }
    }
    const message = lossText(transport)
    if (count > 0) return { ...base, state: "partial", message }
    const denied = rejectedBy.reduce((total, item) => total + (item.reason === "unauthorized" || item.reason === "origin" ? item.count : 0), 0)
    return { ...base, state: denied > 0 && denied === rejected && dropped + failed === 0 ? "denied" : "transport", message }
}

interface ExternalInput {
    production: boolean
    enabled: boolean
    source: ITelemetrySource | undefined
    project: ITelemetryProject | undefined
}

/** Estados que não dependem do que a fonte encontrou. */
function externalBlock(id: "prometheus" | "umami", { production, enabled, source }: ExternalInput): TelemetrySourceDto | null {
    const base = { id, lastAt: null, checkedAt: iso(source?.checkedAt) }
    if (!production) return { ...base, state: "not_applicable", message: "Esta fonte recebe só os sinais de produção." }
    if (!enabled) return { ...base, state: "off", message: "Ligue a coleta em produção na aba Geral." }
    if (!source) return { ...base, state: "unchecked", message: "Use Verificar agora para consultar esta fonte." }
    if (source.state !== "ok") return { ...base, state: source.state, message: source.message }
    return null
}

export function prometheusSource(input: ExternalInput): TelemetrySourceDto {
    const blocked = externalBlock("prometheus", input)
    if (blocked) return blocked
    const target = input.project?.prometheus
    const base = { id: "prometheus" as const, lastAt: target?.up ? iso(target.lastScrapeAt) : null, checkedAt: iso(input.source?.checkedAt) }
    if (!target) return { ...base, state: "transport", message: "O Opex não está entre os alvos do Prometheus." }
    if (!target.up) return { ...base, state: "transport", message: "O Prometheus não alcança o servidor de métricas do Opex." }
    if (!target.sdk) return { ...base, state: "unused", message: "A coleta funciona, mas a versão publicada ainda não usa o SDK." }
    if (target.operations.length === 0) return { ...base, state: "unused", message: "A coleta funciona, mas ainda não há amostras suficientes para contar as operações. Verifique de novo em um minuto." }
    // As séries nascem em zero: existir não quer dizer que houve medição.
    if (target.operations.every(({ count }) => count === 0)) return { ...base, state: "unused", message: "A coleta funciona, mas nenhuma operação foi medida no período." }
    return { ...base, state: "receiving", message: null }
}

export function umamiSource(input: ExternalInput): TelemetrySourceDto {
    const blocked = externalBlock("umami", input)
    if (blocked) return blocked
    const site = input.project?.umami
    const base = { id: "umami" as const, lastAt: null, checkedAt: iso(input.source?.checkedAt) }
    if (!site) return { ...base, state: "transport", message: "O site do Opex não foi encontrado com este acesso ao Umami." }
    if (site.pageviews + site.events.length === 0) return { ...base, state: "unused", message: "Nenhuma visita ou evento nos últimos 7 dias. Um bloqueador de anúncios pode impedir o envio." }
    return { ...base, state: "receiving", message: null }
}
