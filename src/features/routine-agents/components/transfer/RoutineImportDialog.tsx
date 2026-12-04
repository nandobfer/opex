"use client"

import { Repeat } from "lucide-react"
import { ImportConfirmBox } from "@/components/ui/json-import/ImportConfirmBox"
import { ImportReviewSkeleton } from "@/components/ui/json-import/ImportReviewList"
import { JsonImportDialogShell } from "@/components/ui/json-import/JsonImportDialogShell"
import { JsonImportSourceStep } from "@/components/ui/json-import/JsonImportSourceStep"
import { useImportRoutineAgentsFlow } from "../../hooks/useImportRoutineAgentsFlow"
import type { RoutineImportResultDto } from "../../transfer"
import { RoutineImportReviewStep } from "./RoutineImportReviewStep"

const EMPTY_STATE = { icon: Repeat, title: "Nenhum agente no arquivo", description: "A lista agents está vazia: exporte de novo escolhendo os agentes." }
const PLACEHOLDER = '{ "$schema": "opex-routine-agents", "version": 1, "agents": [{ "name": "Garimpeiro", "objective": "…" }] }'

/**
 * Importar agentes rotineiros (OPE-257): recebe o JSON do Exportar (arquivo ou colado), valida na tela, mostra cada
 * agente com a situação e o nome com que será criado (prévia no servidor, sem gravar) e, com a confirmação explícita,
 * cria os marcados: pausados, com os agendados desligados, e o provisionamento de cada um em seguida.
 */
export function RoutineImportDialog({ open, onOpenChange, onImported, onOpen }: { open: boolean; onOpenChange: (open: boolean) => void; onImported?: (result: RoutineImportResultDto) => void; onOpen?: (id: string) => void }) {
    const flow = useImportRoutineAgentsFlow({ onClose: () => onOpenChange(false), onImported, onOpen })
    const count = flow.summary.selected
    return (
        <JsonImportDialogShell
            open={open}
            onOpenChange={onOpenChange}
            onClose={() => {
                flow.reset()
                onOpenChange(false)
            }}
            title="Importar agentes rotineiros"
            description={
                flow.step === "review"
                    ? "Clique nos agentes que quer importar. Nada é gravado até você confirmar; os existentes nunca são alterados."
                    : "Envie o arquivo .json ou cole o JSON gerado pelo Exportar. Os agentes são listados antes de qualquer gravação."
            }
            step={flow.step}
            previewing={flow.previewing}
            importing={flow.importing}
            sourceStep={
                <JsonImportSourceStep
                    source={flow.source}
                    onSourceChange={flow.setSource}
                    text={flow.text}
                    onTextChange={flow.setText}
                    fileName={flow.fileName}
                    onFile={flow.readFile}
                    errors={flow.errors}
                    empty={flow.empty}
                    disabled={flow.previewing}
                    fileInputLabel="Escolher o arquivo JSON dos agentes rotineiros"
                    fileHint="O arquivo gerado pelo Exportar dos agentes rotineiros."
                    placeholder={PLACEHOLDER}
                    textLabel="JSON dos agentes rotineiros a importar"
                    emptyState={EMPTY_STATE}
                />
            }
            reviewSkeleton={<ImportReviewSkeleton />}
            reviewStep={<RoutineImportReviewStep items={flow.items} selected={flow.selected} summary={flow.summary} onToggle={flow.toggleSelected} onSelectAll={flow.selectAll} onClearSelection={flow.clearSelection} />}
            failure={flow.failure}
            confirm={
                <ImportConfirmBox
                    id="routine-import-confirm"
                    notice={`Isso cria ${count === 1 ? "1 agente pausado" : `${count} agentes pausados`} e inicia o provisionamento de cada um no Engramind. Os agentes existentes não são alterados.`}
                    label="Entendo que os agentes serão criados"
                    checked={flow.confirmed}
                    onCheckedChange={flow.setConfirmed}
                    disabled={flow.importing || count === 0}
                />
            }
            readLabel="Ler agentes"
            showRead={flow.source === "text"}
            canRead={flow.text.trim() !== ""}
            onRead={flow.read}
            submitLabel={count === 1 ? "Importar 1 agente" : `Importar ${count} agentes`}
            submittingLabel="Importando…"
            canSubmit={count > 0 && flow.confirmed && !flow.previewing}
            onSubmit={flow.submit}
            onBack={flow.back}
        />
    )
}
