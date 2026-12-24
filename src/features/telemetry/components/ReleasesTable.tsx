import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table"
import { releaseText } from "../format"
import type { TelemetryDiagnosticsDto } from "../types"
import { OperationRow, OperationsHead } from "./OperationsTable"
import { PANEL_CLASS } from "./telemetry-layout"

interface ReleasesTableProps {
    releases: TelemetryDiagnosticsDto["releases"]
    hours: number
    /** O Prometheus e o Umami só recebem produção. */
    production: boolean
}

/** As operações separadas pela versão que as mediu, com aviso onde a fonte externa não comprova a versão. */
export function ReleasesTable({ releases, hours, production }: ReleasesTableProps) {
    return (
        <section aria-label="Versões medidas" className={PANEL_CLASS}>
            <header className="p-4">
                <h3 className="text-base font-semibold">Versões medidas</h3>
                <p className="text-xs text-muted-foreground">{releases.length === 0 ? "Nenhuma medição no período." : `Últimas ${hours} horas, pela versão que fez a medição`}</p>
            </header>
            {releases.length > 0 && (
                <Table>
                    <OperationsHead hours={hours} prometheus={production} umami={production} byRelease />
                    {releases.map((release) => {
                        const label = releaseText(release) ?? "Versão não identificada"
                        return (
                            <TableBody key={release.buildId ?? "sem-versao"} aria-label={label}>
                                <TableRow className="bg-muted/40 hover:bg-muted/40">
                                    <TableCell colSpan={production ? 7 : 5}>
                                        <span className="font-mono text-foreground">{label}</span>
                                        {release.startedAt && <span className="ml-2 text-xs text-muted-foreground">No ar desde {format(new Date(release.startedAt), "dd/MM 'às' HH:mm", { locale: ptBR })}</span>}
                                    </TableCell>
                                </TableRow>
                                {release.operations.map((operation) => (
                                    <OperationRow key={operation.name} operation={operation} prometheus={production} umami={production} byRelease />
                                ))}
                            </TableBody>
                        )
                    })}
                </Table>
            )}
        </section>
    )
}
