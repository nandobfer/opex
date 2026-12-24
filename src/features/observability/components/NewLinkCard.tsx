"use client"

import { useState } from "react"
import { Link2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ReasonButton } from "@/components/ui/reason-button"
import { useOperationLink } from "../hooks/useObservability"
import type { ObservabilityOptionsDto } from "../types"
import { FieldPicker } from "./FieldPicker"

/** Vínculo que o sistema não sugeriu. */
export function NewLinkCard({ project, options }: { project: string; options: ObservabilityOptionsDto | undefined }) {
    const link = useOperationLink(project)
    const [operation, setOperation] = useState("")
    const [taskId, setTaskId] = useState("")
    const save = () =>
        link.mutate(
            { operation, taskId, state: "confirmed", origin: "manual" },
            {
                onSuccess: () => {
                    setOperation("")
                    setTaskId("")
                },
            },
        )
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-sm">Vincular uma operação</CardTitle>
                <CardDescription className="text-xs">O vínculo confirmado passa a valer nos filtros por tarefa e épico.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 pt-2 md:flex-row md:items-end">
                <FieldPicker label="Operação" placeholder="Escolha a operação" emptyText="Nenhuma operação medida" value={operation} options={(options?.operations ?? []).map(({ value, label }) => ({ value, label, description: value }))} onPick={setOperation} />
                <FieldPicker label="Entrega" placeholder="Escolha a tarefa" emptyText="Nenhuma entrega neste projeto" value={taskId} options={options?.tasks ?? []} onPick={setTaskId} />
                <ReasonButton className="h-10" disabledReason={operation && taskId ? null : "Escolha a operação e a entrega"} disabled={link.isPending} onClick={save}>
                    <Link2 className="h-4 w-4" aria-hidden /> Vincular
                </ReasonButton>
            </CardContent>
        </Card>
    )
}
