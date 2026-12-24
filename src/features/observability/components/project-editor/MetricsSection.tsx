"use client"

import { AnimatePresence, motion } from "framer-motion"
import { useWatch } from "react-hook-form"
import { Clock, Lock, PackageCheck, TriangleAlert } from "lucide-react"
import { FormSection } from "@/components/form-page/FormSection"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { Skeleton } from "@/components/ui/skeleton"
import { useNow } from "@/hooks/useNow"
import { apiErrorMessage } from "@/lib/api"
import { OPEX_PROJECT } from "../../constants"
import type { ProjectChecks } from "../../hooks/useProjectChecks"
import type { ProjectEditor } from "../../hooks/useProjectEditor"
import { isRuntimeMetric } from "../../logic/suggest"
import { changesMapping, groupFor, mappingStartLabel, projectSectionAnchor } from "../../project-editor"
import { MAX_GROUPS } from "../../project-schemas"
import type { ObservabilityProjectDetailDto, ProjectIssue } from "../../types"
import { errorAt } from "./errors"
import { metricOptions } from "./group-fields"
import { MetricGroupCard } from "./MetricGroupCard"
import { OperationNames } from "./OperationNames"
import { PickerField } from "./PickerField"
import { RetryButton } from "./RetryButton"

const MINUTE_MS = 60_000

/** Quando a mudança passa a valer. O que já foi consolidado não é reinterpretado. */
function MappingStart({ consolidated }: { consolidated: boolean }) {
    const now = useNow(MINUTE_MS)
    return consolidated ? (
        <PanelMessage icon={Clock} title={`Vale a partir de ${mappingStartLabel(now)}`} description="As horas anteriores ficam como estão." />
    ) : (
        <PanelMessage icon={Clock} title="Vale desde o início dos dados" description="Este projeto ainda não tem horas consolidadas." />
    )
}

interface MetricsSectionProps {
    editor: ProjectEditor
    detail: ObservabilityProjectDetailDto | null
    check: ProjectChecks["prometheus"]
}

export function MetricsSection({ editor, detail, check }: MetricsSectionProps) {
    const { form, project, groups, keys, metrics: query, readMetrics, suggested, setField, setGroup, addGroups, removeGroup } = editor
    const { errors } = form.formState
    const sdkNames = useWatch({ control: form.control, name: "sdkNames" }) ?? []
    const metrics = query.data?.metrics ?? []
    const locked = detail?.mappingLocked ?? null
    // Só problemas das escolhas atuais: os de uma conferência antiga apontariam para o grupo errado.
    const issues: ProjectIssue[] = check.current ? (check.data?.prometheus?.issues ?? []) : []
    const problem = (path: (string | number)[]) => errorAt(errors, path.join(".")) ?? issues.find((issue) => issue.path.join(".") === path.join("."))?.message
    const used = groups.flatMap(({ total, failures }) => [total.metric, failures?.metric ?? ""]).filter(Boolean)
    const free = metricOptions(metrics, "counter").filter(({ value }) => !used.includes(value))
    const options = [...free.filter(({ value }) => !isRuntimeMetric(value)), ...free.filter(({ value }) => isRuntimeMetric(value))]
    const ownSdk = project !== OPEX_PROJECT && detail?.sdk
    const listError = errorAt(errors, "groups") ?? errorAt(errors, "groups.root")
    return (
        <FormSection id={projectSectionAnchor("metricas")} title="Métricas" description="Diga o que cada métrica conta. Uso, erros e tempo do painel saem daqui.">
            {locked && <PanelMessage icon={Lock} tone="warning" title={locked} description="Os nomes exibidos e os demais campos continuam editáveis." />}
            {detail && !locked && changesMapping(form.formState.defaultValues?.groups as typeof groups, groups) && <MappingStart consolidated={detail.consolidated} />}
            {query.isError && (
                <PanelMessage icon={TriangleAlert} tone="warning" title="Não foi possível ler as métricas do projeto" description={`${apiErrorMessage(query.error, "Tente novamente.")} O que já foi escolhido continua aqui.`}>
                    <RetryButton onClick={readMetrics} disabled={query.isFetching} />
                </PanelMessage>
            )}
            {query.data?.truncated && <PanelMessage icon={TriangleAlert} tone="warning" title="Este projeto expõe métricas demais" description="A lista abaixo está incompleta." />}
            {query.data?.sdk && <PanelMessage icon={PackageCheck} title="As operações do SDK entram sozinhas" description={project === OPEX_PROJECT ? "O Opex lê as dele do próprio banco. Mapeie só outras métricas." : "Mapeie só as métricas próprias do projeto."} />}
            {!project && <p className="text-sm text-muted-foreground">Escolha o alvo do Prometheus para ver as métricas dele.</p>}
            {project && query.isPending && groups.length === 0 && <Skeleton className="h-40 w-full" aria-label="Carregando as métricas" />}
            <ul className="space-y-3">
                <AnimatePresence initial={false}>
                    {groups.map((group, index) => (
                        <MetricGroupCard
                            key={keys[index]}
                            group={group}
                            metrics={metrics}
                            locked={locked !== null}
                            suggested={suggested.has("groups")}
                            taken={new Set(used)}
                            problem={(...path) => problem(["groups", index, ...path])}
                            onChange={(patch) => setGroup(index, patch)}
                            onRemove={() => removeGroup(index)}
                        />
                    ))}
                </AnimatePresence>
            </ul>
            {project && query.data && groups.length < MAX_GROUPS && !locked && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
                    <PickerField label="Adicionar métrica" placeholder="Escolha um contador" emptyText={metrics.length > 0 ? "Todos os contadores já estão em uso" : "O projeto ainda não expõe contadores próprios"} value={null} options={options} onPick={(name) => addGroups([groupFor(name, metrics)])} />
                </motion.div>
            )}
            {listError && (
                <p role="alert" className="text-xs text-destructive">
                    {listError}
                </p>
            )}
            {ownSdk && (
                <div className="space-y-2 rounded-lg border p-3 sm:p-4">
                    <h3 className="text-sm font-medium">Operações do SDK</h3>
                    <OperationNames values={[...ownSdk.operations.map((value) => ({ value, exposed: true })), ...sdkNames.filter(({ value }) => !ownSdk.operations.includes(value)).map(({ value }) => ({ value, exposed: false }))]} names={sdkNames} problem={(index, field) => problem(["sdkNames", index, field])} onChange={(next) => setField("sdkNames", next)} />
                </div>
            )}
        </FormSection>
    )
}
