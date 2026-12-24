"use client"

import { motion } from "framer-motion"
import { Activity, Layers, Settings2, Terminal } from "lucide-react"
import type { PublicFieldDef } from "@nandobfer/integracoes"
import { DetailActions, DetailHeader, IntegrationDebugConsole, IntegrationTabs, PublicFieldsCard, SecretFieldsCard, useIntegrationTab, type IntegrationEditorFormProps, type IntegrationTabDef } from "@nandobfer/integracoes/react"
import { TELEMETRIA_ENVIRONMENT_FIELDS, UMAMI_API_KEY_MIN_VERSION } from "@nandobfer/integracoes/telemetria/integration"
import { TELEMETRY_TABS, type TelemetryTab } from "../constants"
import { useTelemetryRealtime } from "../hooks/useTelemetryData"
import { CoverageTab } from "./CoverageTab"
import { DiagnosticsTab } from "./DiagnosticsTab"

const TABS: IntegrationTabDef<TelemetryTab>[] = [
    { id: "geral", label: "Geral", icon: Settings2 },
    { id: "diagnostico", label: "Diagnóstico", icon: Activity },
    { id: "cobertura", label: "Cobertura", icon: Layers },
    { id: "debug", label: "Debug", icon: Terminal },
]

const COLLECTION_FIELDS = new Set<string>([...Object.values(TELEMETRIA_ENVIRONMENT_FIELDS), "samplePercent"])
const isCollectionField = ({ key }: PublicFieldDef) => COLLECTION_FIELDS.has(key)

function UmamiInstructions() {
    return (
        <section aria-label="Como dar acesso ao Umami" className="space-y-3 rounded-xl border border-border bg-card p-6 text-sm">
            <h3 className="text-base font-semibold">Como dar acesso ao Umami</h3>
            <p className="text-muted-foreground">Preencha um dos dois acessos. Com os dois, vale a chave de API. O acesso é usado só para ler.</p>
            <ul className="list-disc space-y-2 pl-5 text-muted-foreground">
                <li>
                    <strong className="text-foreground">Usuário e senha:</strong> no Umami, crie um usuário só de leitura, inclua-o na equipe dona dos sites e informe os dados aqui. Funciona em qualquer versão, mas esse usuário não pode ter verificação em duas etapas.
                </li>
                <li>
                    <strong className="text-foreground">Chave de API:</strong> no Umami {UMAMI_API_KEY_MIN_VERSION} ou mais recente, abra Settings › API keys, crie uma chave e cole o valor aqui.
                </li>
            </ul>
        </section>
    )
}

/** Integrações › Telemetria: coleta por ambiente, acesso às fontes, diagnóstico e cobertura dos projetos. */
export function TelemetryEditorForm({ def, data, draft, setDraft, dirty, pending, onSave, onUndo }: IntegrationEditorFormProps) {
    useTelemetryRealtime({ data: true })
    const tabs = useIntegrationTab(TELEMETRY_TABS, "geral", dirty, onUndo)
    const fields = { data, publicValues: draft.publicValues, setPublic: (key: string, value: (typeof draft.publicValues)[string]) => setDraft((prev) => ({ ...prev, publicValues: { ...prev.publicValues, [key]: value } })) }
    return (
        <motion.div initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} className="flex min-w-0 flex-col gap-6">
            <DetailHeader def={def} data={data} hasAnySecret={Object.values(data.secrets).some(({ configured }) => configured)} />
            <IntegrationTabs tabs={TABS} active={tabs.tab} onSelect={tabs.requestTab} pendingTab={tabs.pendingTab} onConfirmDiscard={tabs.confirmDiscard} onCancelDiscard={tabs.cancelDiscard} label="Seções da Telemetria">
                {tabs.tab === "geral" && (
                    <form
                        className="flex flex-col gap-6"
                        onSubmit={(event) => {
                            event.preventDefault()
                            void onSave()
                        }}
                    >
                        <PublicFieldsCard {...fields} fields={def.publicFields.filter(isCollectionField)} title="Coleta" description="Vale em até 15 segundos, sem reiniciar o Opex. Nada digitado nas telas é coletado." />
                        <PublicFieldsCard {...fields} fields={def.publicFields.filter((field) => !isCollectionField(field))} title="Fontes" description="Usadas só para ler o que cada uma recebeu." />
                        <SecretFieldsCard fields={def.secretFields} data={data} draft={draft} setDraft={setDraft} canReveal />
                        <UmamiInstructions />
                        <DetailActions dirty={dirty} pending={pending} onUndo={onUndo} />
                    </form>
                )}
                {tabs.tab === "diagnostico" && <DiagnosticsTab />}
                {tabs.tab === "cobertura" && <CoverageTab />}
                {tabs.tab === "debug" && <IntegrationDebugConsole integrationId="telemetria" title="Debug da Telemetria" />}
            </IntegrationTabs>
        </motion.div>
    )
}
