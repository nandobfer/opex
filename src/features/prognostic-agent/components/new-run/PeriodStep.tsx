"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Field } from "@/components/ui/field"
import { OptionTabs } from "@/components/ui/option-tabs"
import { PresetDateRangeFilter } from "@/components/ui/preset-date-range-filter"
import { apiErrorMessage } from "@/lib/api"
import { WINDOW_PERIOD_LABELS, WINDOW_PERIODS } from "../../constants"
import { formatExactWindow } from "../../format"
import type { NewRunState } from "../../hooks/useNewRun"
import type { PeriodChoice } from "../../logic/selection"
import { InfoList } from "../InfoList"

const OPTIONS = [...WINDOW_PERIODS.map((value) => ({ value, label: WINDOW_PERIOD_LABELS[value] })), { value: "custom" as const, label: "Outro" }]

/** Etapa 2: o período analisado e o anterior, de mesma duração, usado na comparação. */
export function PeriodStep({ state: { period, setPeriod, preview, query } }: { state: NewRunState }) {
    return (
        <div className="space-y-4">
            <Field id="new-run-period" label="Período">
                <OptionTabs<PeriodChoice["kind"]> id="new-run-period" aria-label="Período" className="w-full overflow-x-auto" options={OPTIONS} value={period.kind} onChange={(kind) => setPeriod(kind === "custom" ? { kind, start: "", end: "" } : { kind })} />
            </Field>
            <AnimatePresence initial={false}>
                {period.kind === "custom" && (
                    <motion.div key="custom" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <Field id="new-run-range" label="Datas">
                            <PresetDateRangeFilter presets={[]} startDate={period.start} endDate={period.end} onChange={({ startDate, endDate }) => setPeriod({ kind: "custom", start: startDate, end: endDate })} />
                        </Field>
                    </motion.div>
                )}
            </AnimatePresence>
            {query.isError ? (
                <p role="alert" className="text-sm text-destructive">
                    {apiErrorMessage(query.error, "Não foi possível usar este período.")}
                </p>
            ) : (
                preview && (
                    <InfoList
                        items={[
                            { label: "Período analisado", value: formatExactWindow(preview.window) },
                            { label: "Comparado com", value: formatExactWindow({ from: preview.window.previousFrom, to: preview.window.from }) },
                        ]}
                    />
                )
            )}
        </div>
    )
}
