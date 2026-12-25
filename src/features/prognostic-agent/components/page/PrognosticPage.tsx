"use client"

import { useMemo } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { urlFilterCodecs, useUrlFilters, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { AgentPage, type AgentPageTab } from "@/features/agent-metrics/components/AgentPage"
import { RUNS_TAB } from "../../constants"
import { usePrognosticRealtime } from "../../hooks/usePrognostic"
import { NewRunDialog } from "../new-run/NewRunDialog"
import { EpicSettingsTab } from "../settings/EpicSettingsTab"
import { RunsTab } from "./RunsTab"

/** `nova` = id do épico já escolhido, ou `1` para escolher no diálogo. */
const NEW_DEFAULTS = { nova: "" }
const NEW_SCHEMA: UrlFilterSchema<typeof NEW_DEFAULTS> = { nova: urlFilterCodecs.string() }
const CHOOSE = "1"
const EPIC_ID = /^[a-f0-9]{24}$/i

/** Agente Prognóstico (`/agente-prognostico`, OPE-277): Visão geral, Análises e Configuração. */
export function PrognosticPage() {
    usePrognosticRealtime()
    const [{ nova }, setNew] = useUrlFilters(NEW_DEFAULTS, NEW_SCHEMA)
    const tabs = useMemo<AgentPageTab[]>(
        () => [
            { value: RUNS_TAB, label: "Análises", render: () => <RunsTab onNew={(epicId) => setNew({ nova: epicId || CHOOSE })} /> },
            { value: "configuracao", label: "Configuração", render: () => <EpicSettingsTab /> },
        ],
        [setNew],
    )
    return (
        <>
            <AgentPage
                agent="prognostico"
                tabs={tabs}
                actions={
                    <Button type="button" size="sm" className="h-9" onClick={() => setNew({ nova: CHOOSE })}>
                        <Plus aria-hidden /> Nova análise
                    </Button>
                }
            />
            <NewRunDialog open={nova !== ""} epicId={EPIC_ID.test(nova) ? nova : ""} onClose={() => setNew({ nova: "" })} />
        </>
    )
}
