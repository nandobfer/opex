"use client"

import { useState } from "react"
import Link from "next/link"
import { Settings2 } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { agentSettingsHref } from "@/features/agent-metrics/catalog"
import { EpicPicker } from "../EpicPicker"
import { MonitorCard } from "../monitor/MonitorCard"
import { EpicSettingsForm } from "./EpicSettingsForm"

/** Aba Configuração: ajuste por épico. O padrão do agente fica em Integrações › Agentes. */
export function EpicSettingsTab() {
    const [epicId, setEpicId] = useState("")
    return (
        <div className="space-y-4">
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Configuração por épico</CardTitle>
                    <CardDescription>Vale nas próximas análises. As já feitas guardam a configuração com que rodaram.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                    <Field id="prognostic-settings-epic" label="Épico">
                        <EpicPicker id="prognostic-settings-epic" value={epicId} onChange={setEpicId} />
                    </Field>
                    {epicId ? (
                        <EpicSettingsForm key={epicId} epicId={epicId} />
                    ) : (
                        <EmptyState icon={Settings2} title="Escolha um épico" description="Sem ajuste próprio, o épico usa o padrão do agente.">
                            <Button asChild size="sm" variant="outline">
                                <Link href={agentSettingsHref("prognostico")}>Editar o padrão do agente</Link>
                            </Button>
                        </EmptyState>
                    )}
                </CardContent>
            </Card>
            {epicId && <MonitorCard key={epicId} epicId={epicId} linkCycles />}
        </div>
    )
}
