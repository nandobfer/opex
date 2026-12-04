"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ErrorState } from "@/components/feedback/ErrorState"
import { AvailabilityNotice } from "@/components/feedback/AvailabilityNotice"
import { MetricsFiltersBar } from "@/components/metrics/MetricsFiltersBar"
import { AgentPageFrame } from "@/components/list/AgentPageFrame"
import { urlFilterCodecs, useUrlFilters, type UrlFilterCodec, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { apiErrorMessage } from "@/lib/api"
import { agentDef } from "@/features/agent-metrics/catalog"
import { AGENT_METRICS_FILTER_SCHEMA, DEFAULT_AGENT_METRICS_FILTERS } from "@/features/agent-metrics/filters"
import { METRICS_PERIOD_LABELS, METRICS_PERIODS } from "@/features/agent-metrics/period"
import { chatDisabledReason, runDisabledReason } from "../../chat"
import { ROUTINE_AGENTS_PATH, routineAgentHref, routineRunPath } from "../../constants"
import { useRoutineAgent } from "../../hooks/useRoutineAgents"
import { useRoutineRealtime } from "../../hooks/useRoutineRealtime"
import { useRoutineMurals } from "../../hooks/useRoutineMurals"
import { isMuralTab, muralIdOfTab, muralTabLabel, muralTabValue } from "../../murals/tabs"
import type { MuralSummaryDto } from "../../murals/types"
import { RoutineMuralTab } from "../murals/RoutineMuralTab"
import { ChatWithAgentButton } from "../chat/ChatWithAgentButton"
import { RoutineChatColumn, useRoutineChatCollapsed } from "../chat/RoutineChatColumn"
import { RoutineAgentEditor } from "../editor/RoutineAgentEditor"
import { RoutineCloneButton } from "../clone/RoutineCloneButton"
import { RoutineMissingSecretsNotice, routineSecretsOrigin } from "../clone/RoutineMissingSecretsNotice"
import { RoutineExportButton } from "../transfer/RoutineTransferButtons"
import { RoutineExportDialog } from "../transfer/RoutineExportDialog"
import { RoutineRunsTab } from "../runs/RoutineRunsTab"
import { RoutinePauseToggle, useRoutinePauseAction } from "../schedule/RoutinePauseToggle"
import { routineHeaderMenuItems } from "../../header-menu"
import { RoutineScheduleIndicators } from "../schedule/RoutineScheduleIndicators"
import { RunNowDialog } from "../runs/RunNowDialog"
import { RoutineEntriesTab } from "./RoutineEntriesTab"
import { RoutineMemoriesTab } from "./RoutineMemoriesTab"
import { RoutineOverviewLayout, RoutineAgentPageSkeleton } from "./RoutineOverviewLayout"
import { RoutineOverviewTab } from "./RoutineOverviewTab"
import { RoutineSecretsTab } from "./secrets/RoutineSecretsTab"

const TABS = [
    { value: "visao-geral", label: "Visão geral" },
    { value: "execucoes", label: "Execuções" },
    { value: "entradas", label: "Entradas" },
    { value: "memorias", label: "Memórias" },
    { value: "segredos", label: "Segredos" },
]
// `execucao` só lê links antigos (a gaveta da execução virou página na OPE-208) para redirecioná-los.
const PAGE_DEFAULTS = { aba: "visao-geral", execucao: "", configurar: "" }
const FIXED_TABS = new Set(TABS.map((tab) => tab.value))
/** Abas fixas ou a de um mural (`mural-<id>`, OPE-255): a lista dos murais chega depois, então o formato basta. */
const TAB_CODEC: UrlFilterCodec<string> = { parse: (raw, fallback) => (raw !== null && (FIXED_TABS.has(raw) || isMuralTab(raw)) ? raw : fallback), serialize: (value) => value }
const PAGE_SCHEMA: UrlFilterSchema<typeof PAGE_DEFAULTS> = { aba: TAB_CODEC, execucao: urlFilterCodecs.string(), configurar: urlFilterCodecs.string(["1"]) }

/** Abas da página: as fixas e, depois de Segredos, uma por mural na ordem dele (OPE-255). */
export function routineAgentTabs(murals: readonly Pick<MuralSummaryDto, "id" | "name">[] | undefined) {
    return [...TABS, ...(murals ?? []).map((mural) => ({ value: muralTabValue(mural.id), ...muralTabLabel(mural.name) }))]
}
const PERIODS = METRICS_PERIODS.map((value) => ({ value, label: METRICS_PERIOD_LABELS[value] }))

export { chatDisabledReason, runDisabledReason }

/**
 * Mural criado com a página aberta (OPE-255, ao vivo pelo `routine-mural-updated`): toast com "Abrir". A primeira
 * lista carregada só registra os murais que já existiam.
 */
function useNewMuralToast(murals: readonly MuralSummaryDto[] | undefined, open: (muralId: string) => void) {
    const known = useRef<Set<string> | null>(null)
    const openRef = useRef(open)
    useEffect(() => {
        openRef.current = open
    }, [open])
    useEffect(() => {
        if (!murals) return
        if (!known.current) {
            known.current = new Set(murals.map((mural) => mural.id))
            return
        }
        for (const mural of murals) {
            if (known.current.has(mural.id)) continue
            known.current.add(mural.id)
            const author = mural.createdBy.kind === "agent" && mural.createdBy.agentName ? mural.createdBy.agentName : "O agente"
            toast.success(`${author} criou o mural "${mural.name}"`, { id: `mural-created-${mural.id}`, action: { label: "Abrir", onClick: () => openRef.current(mural.id) } })
        }
    }, [murals])
}

/**
 * `/agentes-rotineiros/[id]` (OPE-130), no padrão das páginas de agente (`AgentPageFrame`): seta de voltar
 * para a lista (OPE-160), Configurar (abre o editor na própria página, D20), "Conversar" (OPE-160),
 * "Executar agora" e as abas na URL — Visão geral (filtro de período, KPIs e gráficos à esquerda e a
 * conversa com o agente à direita, recolhível), Execuções (cada uma abre a própria página, OPE-208), Entradas,
 * Memórias e Segredos. Atualiza em tempo real. Um link antigo com `?execucao=<id>` (da gaveta que existia antes)
 * é redirecionado para a página da execução.
 */
export function RoutineAgentPage({ id }: { id: string }) {
    const def = agentDef("rotineiros")
    const query = useRoutineAgent(id)
    useRoutineRealtime()
    const router = useRouter()
    const [{ aba, execucao, configurar }, setPage] = useUrlFilters(PAGE_DEFAULTS, PAGE_SCHEMA)
    useEffect(() => {
        if (execucao) router.replace(routineRunPath(id, execucao))
    }, [execucao, id, router])
    const [filters, setFilters, resetFilters] = useUrlFilters(DEFAULT_AGENT_METRICS_FILTERS, AGENT_METRICS_FILTER_SCHEMA)
    const params = useMemo(() => ({ periodo: filters.periodo, ...(filters.de ? { de: filters.de } : {}), ...(filters.ate ? { ate: filters.ate } : {}) }), [filters.periodo, filters.de, filters.ate])
    const { collapsed, setCollapsed } = useRoutineChatCollapsed()
    const murals = useRoutineMurals(id)
    useNewMuralToast(murals.data, (muralId) => setPage((current) => ({ ...current, aba: muralTabValue(muralId) })))
    // Diálogos abertos pelo botão da linha ou pelo menu "⋯" do cabeçalho (OPE-254): o mesmo estado.
    const [cloneOpen, setCloneOpen] = useState(false)
    const [runOpen, setRunOpen] = useState(false)
    // Exportar (OPE-257): o diálogo abre pelo botão e pelo menu "⋯"; cada abertura começa do zero (nova sessão = nova key).
    const [exportOpen, setExportOpen] = useState(false)
    const [exportSession, setExportSession] = useState(0)
    const showExport = () => {
        setExportSession((value) => value + 1)
        setExportOpen(true)
    }
    const pause = useRoutinePauseAction(query.data)
    if (query.isLoading) return <RoutineAgentPageSkeleton />
    if (query.isError || !query.data) return <ErrorState title="Não foi possível carregar o agente rotineiro" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
    const agent = query.data
    const provisioningNotice = agent.provisioning.status === "error" ? `Provisionamento com erro: ${agent.provisioning.error ?? ""} Use "Tentar de novo" em Configurar.` : null
    // "Conversar": vai para a Visão geral e expande a conversa (OPE-160).
    const openChat = () => {
        setPage((current) => ({ ...current, aba: "visao-geral" }))
        setCollapsed(false)
        requestAnimationFrame(() => document.querySelector('[data-testid="routine-chat"]')?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }))
    }
    return (
        <>
            <AgentPageFrame
                id={`rotineiro-${agent.slug}`}
                icon={def.icon}
                title={agent.title}
                description={agent.objective}
                backHref={ROUTINE_AGENTS_PATH}
                backLabel="Voltar para os agentes rotineiros"
                // D20: "Configurar" abre o editor aqui mesmo (`?configurar=1`), sem ir para a integração.
                onSettings={() => setPage((current) => ({ ...current, configurar: "1" }))}
                actions={
                    <>
                        {/* OPE-252: Clonar logo depois de Configurar; "Abrir" do toast leva ao agente novo. */}
                        <RoutineCloneButton agent={agent} open={cloneOpen} onOpenChange={setCloneOpen} onOpen={(clone) => router.push(routineAgentHref(clone.id))} />
                        {/* OPE-257: exporta só este agente (o mesmo diálogo da aba Rotineiros, com ele já marcado); também pelo menu "⋯". */}
                        <RoutineExportButton agent={agent} onClick={showExport} />
                        <RoutinePauseToggle agent={agent} action={pause} />
                        <ChatWithAgentButton disabledReason={chatDisabledReason(agent)} onOpen={openChat} />
                        <RunNowDialog agentId={agent.id} disabledReason={runDisabledReason(agent)} open={runOpen} onOpenChange={setRunOpen} />
                    </>
                }
                // OPE-254: quando a linha não cabe (celular), as mesmas ações vêm no menu "⋯", com o motivo da desligada.
                menuActions={routineHeaderMenuItems({
                    name: agent.name,
                    pause: pause && { paused: pause.paused, pending: pause.pending },
                    chatDisabledReason: chatDisabledReason(agent),
                    runDisabledReason: runDisabledReason(agent),
                    onClone: () => setCloneOpen(true),
                    onExport: showExport,
                    onTogglePause: () => pause?.toggle(),
                    onChat: openChat,
                    onRun: () => setRunOpen(true),
                })}
                notice={
                    <>
                        {/* OPE-213: gatilhos ligados e a próxima execução, acima das abas (visíveis em todas). */}
                        <RoutineScheduleIndicators agent={agent} />
                        <AvailabilityNotice reason={provisioningNotice} />
                        {/* OPE-252/OPE-257: segredos que faltam no clone ou no importado (na aba Segredos o aviso fica na própria aba). */}
                        <RoutineMissingSecretsNotice
                            names={aba === "segredos" ? [] : agent.missingSecrets}
                            origin={routineSecretsOrigin(agent)}
                            fillLabel="Ir para Segredos"
                            onFill={() => setPage((current) => ({ ...current, aba: "segredos" }))}
                        />
                    </>
                }
                tabs={routineAgentTabs(murals.data)}
                tab={aba}
                onTabChange={(value) => setPage((current) => ({ ...current, aba: value }))}
            >
                {aba === "visao-geral" && (
                    <RoutineOverviewLayout
                        filters={<MetricsFiltersBar filters={filters} onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))} onClear={resetFilters} periods={PERIODS} customPeriod="custom" clients={null} repos={null} />}
                        chat={<RoutineChatColumn agent={agent} icon={def.icon} collapsed={collapsed} onCollapsedChange={setCollapsed} />}
                    >
                        <RoutineOverviewTab agentId={agent.id} params={params} />
                    </RoutineOverviewLayout>
                )}
                {aba === "execucoes" && <RoutineRunsTab agentId={agent.id} />}
                {aba === "entradas" && <RoutineEntriesTab agentId={agent.id} />}
                {aba === "memorias" && <RoutineMemoriesTab agent={agent} />}
                {aba === "segredos" && <RoutineSecretsTab agentId={agent.id} missingSecrets={agent.missingSecrets} origin={routineSecretsOrigin(agent)} />}
                {isMuralTab(aba) && (
                    <RoutineMuralTab
                        agentId={agent.id}
                        muralId={muralIdOfTab(aba)!}
                        chatDisabledReason={chatDisabledReason(agent)}
                        runDisabledReason={runDisabledReason(agent)}
                        onOpenChat={openChat}
                        onGoOverview={() => setPage((current) => ({ ...current, aba: "visao-geral" }))}
                    />
                )}
            </AgentPageFrame>
            {exportSession > 0 ? <RoutineExportDialog key={`export-${exportSession}`} open={exportOpen} onOpenChange={setExportOpen} initialIds={[agent.id]} /> : null}
            <RoutineAgentEditor agentId={agent.id} open={configurar === "1"} onClose={() => setPage((current) => ({ ...current, configurar: "" }))} />
        </>
    )
}
