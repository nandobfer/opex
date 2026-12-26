import { CheckCircle2, CircleAlert, Clock3 } from "lucide-react"
import { motion } from "framer-motion"
import { format, formatDistanceStrict } from "date-fns"
import { ptBR } from "date-fns/locale"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { canRetryDispatch, labels, type Verification } from "../../verification"
import { useVerifications } from "../../hooks/useVerifications"

export function VerificationSummary({ v }: { v: Verification }) {
    const Icon = v.status === "passed" ? CheckCircle2 : v.status === "failed" ? CircleAlert : Clock3
    return (
        <motion.div
            key={v.status}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            role="status"
            className="flex flex-wrap items-center gap-2 px-3 py-1 text-xs"
        >
            <Icon className={v.status === "failed" ? "size-4 text-destructive" : "size-4 text-primary"} /> Verificações ·{" "}
            {v.waitingFix ? "Aguardando correção" : labels[v.status]} <code title={v.sha}>{v.sha.slice(0, 7)}</code>
            {!!v.expected.length && (
                <span>
                    {v.jobs.filter((j) => j.status === "completed").length} de {v.expected.length} concluídas
                </span>
            )}
            {v.ciFixAttempts > 0 && (
                <span>
                    Correção {v.ciFixAttempts} de {v.limit ?? "∞"}
                </span>
            )}
        </motion.div>
    )
}
const statuses: Record<string, string> = {
    success: "Passou",
    failure: "Falhou",
    skipped: "Ignorado",
    cancelled: "Cancelado",
    queued: "Na fila",
    in_progress: "Rodando",
    neutral: "Neutro",
    timed_out: "Prazo esgotado",
}
function Jobs({ v }: { v: Verification }) {
    return (
        <section className="space-y-3 break-words rounded-lg border p-3">
            <div className="flex flex-wrap justify-between gap-2">
                <code title={v.sha}>
                    {v.branch} · {v.sha.slice(0, 7)}
                </code>
                {v.runId && (
                    <a className="underline" target="_blank" rel="noreferrer" href={`https://github.com/${v.repo}/actions/runs/${v.runId}`}>
                        Ver execução no GitHub ↗
                    </a>
                )}
            </div>
            <p className="text-muted-foreground">
                Início {format(v.startedAt, "dd/MM HH:mm")} · {v.finishedAt && `${formatDistanceStrict(v.startedAt, v.finishedAt, { locale: ptBR })} · `}
                {labels[v.status]}
            </p>
            {v.complement?.runId && (
                <a className="underline" target="_blank" rel="noreferrer" href={`https://github.com/${v.repo}/actions/runs/${v.complement.runId}`}>
                    Ver execução do TypeScript ↗
                </a>
            )}
            {v.message && <p>{v.message}</p>}
            {v.expected.map((name) => {
                const j = v.jobs.find((job) => job.name === name)
                return (
                    <div className="border-t pt-2" key={name}>
                        <div className="flex flex-wrap justify-between gap-2">
                            {j?.html_url ? (
                                <a className="underline" href={j.html_url} target="_blank" rel="noreferrer">
                                    {name} ↗
                                </a>
                            ) : (
                                name
                            )}
                            <span className={j?.conclusion === "failure" ? "text-destructive" : ""}>
                                {statuses[j?.conclusion ?? j?.status ?? "queued"] ?? "Sem sucesso confirmado"}
                            </span>
                        </div>
                        {j?.started_at && j.completed_at && <small>{formatDistanceStrict(j.started_at, j.completed_at, { locale: ptBR })}</small>}
                        {j?.output?.summary && (
                            <details>
                                <summary>Detalhes da falha</summary>
                                <pre className="whitespace-pre-wrap break-all text-xs">{j.output.summary}</pre>
                            </details>
                        )}
                    </div>
                )
            })}
        </section>
    )
}
export function VerificationView({ id, v, canRetry }: { id: string; v: Verification; canRetry: boolean }) {
    const { history, retry } = useVerifications(id, v)
    return (
        <div className="min-h-0 space-y-4 overflow-auto p-3 text-sm">
            <Jobs v={v} />
            {canRetry && v.status === "failed" && !v.waitingFix && (canRetryDispatch(v) || (v.runId && v.runAttempt)) && (
                <Button disabled={retry.isPending} onClick={() => retry.mutate()}>
                    {canRetryDispatch(v)?'Tentar disparo novamente':'Reexecutar jobs com falha'}
                </Button>
            )}
            {history.isPending ? (
                <Skeleton className="h-20 w-full" />
            ) : history.isError ? (
                <Button onClick={() => history.refetch()}>Tentar carregar histórico novamente</Button>
            ) : (
                history.data.map((old) => (
                    <details key={`${old.id}-${old.runAttempt}`}>
                        <summary>
                            Resultado anterior · {old.sha.slice(0, 7)} · {labels[old.status]}
                        </summary>
                        <Jobs v={old} />
                    </details>
                ))
            )}
        </div>
    )
}
