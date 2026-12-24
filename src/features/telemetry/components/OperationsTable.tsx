import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { InfoTooltip } from "@/components/ui/info-tooltip"
import { COVERAGE_DAYS } from "../constants"
import { ERROR_LABELS, formatCount, formatMs, formatShare } from "../format"
import type { TelemetryOperationDto } from "../types"
import { PANEL_CLASS } from "./telemetry-layout"

const SIDES = { browser: "Navegador", server: "Servidor" } as const

const errorsText = ({ errors }: TelemetryOperationDto) => errors.map(({ type, count }) => `${ERROR_LABELS[type]}: ${formatCount(count)}`).join(", ")

interface ExternalColumns {
    prometheus?: boolean
    umami?: boolean
    /** Linhas de uma versão: a contagem externa pode não ser comprovada. */
    byRelease?: boolean
}

const externalCount = (count: number | null | undefined, byRelease?: boolean) => {
    if (count != null) return formatCount(count)
    return byRelease ? <span className="text-xs text-muted-foreground">Não comprovada</span> : "—"
}

export function OperationRow({ operation, ...columns }: ExternalColumns & { operation: TelemetryOperationDto }) {
    const { count, estimated, ok, error, cancelled, averageMs, p95Ms, p95Above, prometheus, umami } = operation
    return (
        <TableRow>
            <TableCell className="min-w-56">
                <p className="font-medium text-foreground">{operation.label}</p>
                <p className="text-xs text-muted-foreground">
                    {SIDES[operation.side]}
                    {operation.description && ` · ${operation.description}`}
                </p>
            </TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">
                {formatCount(count)}
                {estimated !== count && <p className="text-xs text-muted-foreground">≈ {formatCount(estimated)} no total</p>}
            </TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">
                {count > 0 ? (
                    <>
                        {formatCount(ok)} de {formatCount(count)} ({formatShare(ok, count)})
                        {cancelled > 0 && <p className="text-xs text-muted-foreground">{formatCount(cancelled)} canceladas</p>}
                    </>
                ) : (
                    "—"
                )}
            </TableCell>
            <TableCell className="min-w-32 tabular-nums">
                {count > 0 ? (
                    <>
                        {formatCount(error)} ({formatShare(error, count)})
                        {error > 0 && <p className="text-xs text-muted-foreground">{errorsText(operation)}</p>}
                    </>
                ) : (
                    "—"
                )}
            </TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">
                {averageMs === null ? "—" : formatMs(averageMs)}
                {p95Ms !== null && (
                    <p className="text-xs text-muted-foreground">
                        95% em {p95Above ? "mais de" : "até"} {formatMs(p95Ms)}
                    </p>
                )}
            </TableCell>
            {columns.prometheus && (
                <TableCell className="whitespace-nowrap tabular-nums">
                    {externalCount(prometheus?.count, columns.byRelease)}
                    {prometheus !== null && prometheus.errors > 0 && <p className="text-xs text-muted-foreground">Erros: {formatCount(prometheus.errors)}</p>}
                </TableCell>
            )}
            {columns.umami && <TableCell className="tabular-nums">{umami === null ? "Sem evento" : externalCount(umami.count, columns.byRelease)}</TableCell>}
        </TableRow>
    )
}

export function OperationsHead({ hours, prometheus, umami, byRelease }: ExternalColumns & { hours: number }) {
    return (
        <TableHeader>
            <TableRow>
                <TableHead>Operação</TableHead>
                <TableHead>Medições</TableHead>
                <TableHead>Concluídas</TableHead>
                <TableHead>Erros</TableHead>
                <TableHead>Tempo médio</TableHead>
                {prometheus && (
                    <TableHead>
                        <span className="inline-flex items-center gap-1.5">
                            Prometheus <InfoTooltip label="a contagem do Prometheus" text={byRelease ? `Medições nas últimas ${hours} horas, na última verificação, pela versão da aba (navegador) ou do servidor. "Não comprovada" indica que faltam amostras ou que o Prometheus não identifica a versão.` : `Medições nas últimas ${hours} horas, na última verificação. O Prometheus estima o total entre coletas, então pequenas diferenças são normais. Sem amostras suficientes, aparece um traço.`} />
                        </span>
                    </TableHead>
                )}
                {umami && (
                    <TableHead>
                        <span className="inline-flex items-center gap-1.5">
                            Umami <InfoTooltip label="a contagem do Umami" text={byRelease ? `Eventos nas últimas ${hours} horas, na última verificação, pela versão da aba. "Não comprovada" indica que o Umami não foi consultado para a versão: a contagem fica em Operações.` : `Eventos nos últimos ${COVERAGE_DAYS} dias, na última verificação. Só interações concluídas geram evento.`} />
                        </span>
                    </TableHead>
                )}
            </TableRow>
        </TableHeader>
    )
}

interface OperationsTableProps {
    operations: TelemetryOperationDto[]
    hours: number
    /** Parte das interações medidas (0 a 1). */
    sampleRate: number
    /** O Prometheus e o Umami só recebem produção. */
    production: boolean
}

export function OperationsTable({ operations, hours, sampleRate, production }: OperationsTableProps) {
    return (
        <section aria-label="Operações" className={PANEL_CLASS}>
            <header className="p-4">
                <h3 className="text-base font-semibold">Operações</h3>
                <p className="text-xs text-muted-foreground">
                    Últimas {hours} horas · amostragem atual de {formatShare(sampleRate, 1)}
                </p>
            </header>
            <Table>
                <OperationsHead hours={hours} prometheus={production} umami={production} />
                <TableBody>
                    {operations.map((operation) => (
                        <OperationRow key={operation.name} operation={operation} prometheus={production} umami={production} />
                    ))}
                </TableBody>
            </Table>
        </section>
    )
}
