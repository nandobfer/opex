"use client"

import { useState } from "react"
import { ImportReviewList, ImportReviewSkeleton as SharedImportReviewSkeleton } from "@/components/ui/json-import/ImportReviewList"
import { ImportSelectionActions } from "@/components/ui/json-import/ImportSelectionActions"
import { IMPORT_CHIP_CLASSES, ImportSummaryBar as SharedImportSummaryBar } from "@/components/ui/json-import/ImportSummaryBar"
import type { ImportSummary } from "../import-logic"
import type { OpencodeImportItemDto } from "../types"
import { ImportAccountCard } from "./ImportAccountCard"

const CARD_ESTIMATE = 84

interface ImportReviewStepProps {
    items: readonly OpencodeImportItemDto[]
    selected: ReadonlySet<number>
    renew: ReadonlySet<number>
    /** Falhas da última tentativa, pelo id da conta no arquivo. */
    failures: ReadonlyMap<string, string>
    summary: ImportSummary
    onToggle: (key: number) => void
    onRenewChange: (key: number, on: boolean) => void
    onSelectAll: () => void
    onClearSelection: () => void
}

/** Resumo do topo: quantas de cada situação e quantas estão marcadas para importar. */
export function ImportSummaryBar({ summary }: { summary: ImportSummary }) {
    return (
        <SharedImportSummaryBar
            chips={[
                { key: "selected", value: summary.selected, label: summary.selected === 1 ? "selecionada" : "selecionadas", className: IMPORT_CHIP_CLASSES.selected },
                { key: "new", value: summary.new, label: summary.new === 1 ? "nova" : "novas", className: IMPORT_CHIP_CLASSES.new },
                { key: "update", value: summary.update, label: summary.update === 1 ? "atualiza" : "atualizam", className: IMPORT_CHIP_CLASSES.secondary },
                { key: "unchanged", value: summary.unchanged, label: "sem alteração", className: IMPORT_CHIP_CLASSES.muted },
                { key: "blocked", value: summary.blocked, label: summary.blocked === 1 ? "não importável" : "não importáveis", className: IMPORT_CHIP_CLASSES.blocked, hideWhenZero: true },
            ]}
        />
    )
}

/**
 * Etapa 2 do Importar: o resumo, Selecionar todas / Limpar seleção e um card por conta (todas começam desmarcadas;
 * clicar no card marca). Virtualizada.
 */
export function ImportReviewStep({ items, selected, renew, failures, summary, onToggle, onRenewChange, onSelectAll, onClearSelection }: ImportReviewStepProps) {
    // Instante de referência dos vencimentos: o da abertura da revisão.
    const [now] = useState(() => Date.now())
    const importable = summary.new + summary.update
    return (
        <ImportReviewList
            header={
                <>
                    <ImportSummaryBar summary={summary} />
                    <ImportSelectionActions importable={importable} selected={summary.selected} onSelectAll={onSelectAll} onClearSelection={onClearSelection} />
                </>
            }
            items={items}
            getKey={(item) => String(item.key)}
            estimateSize={CARD_ESTIMATE}
            listLabel="Contas do arquivo"
            renderItem={(item) => (
                <ImportAccountCard
                    item={item}
                    selected={selected.has(item.key)}
                    renew={renew.has(item.key)}
                    failure={selected.has(item.key) ? (failures.get(item.id) ?? null) : null}
                    onToggle={() => onToggle(item.key)}
                    onRenewChange={(on) => onRenewChange(item.key, on)}
                    now={now}
                />
            )}
        />
    )
}

/** Skeleton da revisão enquanto o servidor compara as contas: o resumo e três cards. */
export function ImportReviewSkeleton() {
    return <SharedImportReviewSkeleton />
}
