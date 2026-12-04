"use client"

import { ImportReviewList } from "@/components/ui/json-import/ImportReviewList"
import { ImportSelectionActions } from "@/components/ui/json-import/ImportSelectionActions"
import { IMPORT_CHIP_CLASSES, ImportSummaryBar } from "@/components/ui/json-import/ImportSummaryBar"
import type { RoutineImportItemDto, RoutineImportSummary } from "../../transfer"
import { RoutineImportAgentCard } from "./RoutineImportAgentCard"

const CARD_ESTIMATE = 132

/** Resumo do topo: marcados, novos, já existentes e repetidos no arquivo. */
export function RoutineImportSummaryBar({ summary }: { summary: RoutineImportSummary }) {
    return (
        <ImportSummaryBar
            chips={[
                { key: "selected", value: summary.selected, label: summary.selected === 1 ? "selecionado" : "selecionados", className: IMPORT_CHIP_CLASSES.selected },
                { key: "new", value: summary.new, label: summary.new === 1 ? "novo" : "novos", className: IMPORT_CHIP_CLASSES.new },
                { key: "exists", value: summary.exists, label: summary.exists === 1 ? "já existe" : "já existem", className: IMPORT_CHIP_CLASSES.secondary },
                { key: "repeated", value: summary.repeated, label: summary.repeated === 1 ? "repetido" : "repetidos", className: IMPORT_CHIP_CLASSES.muted, hideWhenZero: true },
            ]}
        />
    )
}

/**
 * Etapa 2 do Importar (OPE-257): o resumo, Selecionar todos / Limpar seleção e um card por agente (todos começam
 * desmarcados; clicar no card marca). Virtualizada.
 */
export function RoutineImportReviewStep({ items, selected, summary, onToggle, onSelectAll, onClearSelection }: { items: readonly RoutineImportItemDto[]; selected: ReadonlySet<number>; summary: RoutineImportSummary; onToggle: (key: number) => void; onSelectAll: () => void; onClearSelection: () => void }) {
    return (
        <ImportReviewList
            header={
                <>
                    <RoutineImportSummaryBar summary={summary} />
                    <ImportSelectionActions importable={items.length} selected={summary.selected} onSelectAll={onSelectAll} onClearSelection={onClearSelection} allLabel="Selecionar todos" />
                </>
            }
            items={items}
            getKey={(item) => String(item.key)}
            estimateSize={CARD_ESTIMATE}
            listLabel="Agentes do arquivo"
            renderItem={(item) => <RoutineImportAgentCard item={item} selected={selected.has(item.key)} onToggle={() => onToggle(item.key)} />}
        />
    )
}
