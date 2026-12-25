"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { randomId } from "@/lib/random-id"
import { DEFAULT_PERIOD, prognosticRunPath } from "../constants"
import { toggleDelivery } from "../logic/branch"
import { periodInput, selectionOf, type PeriodChoice } from "../logic/selection"
import { DEFAULT_PROGNOSTIC_SETTINGS, prognosticSettingsSchema, type PrognosticSettings } from "../schemas"
import { conflictingRunId, useEngineCheck, useRunPreview, useStartRun } from "./usePrognostic"

export const NEW_RUN_STEPS = ["Escopo", "Período", "Vínculos", "Motor"] as const

export interface NewRunOptions {
    /** Entregas já marcadas; ausente = todas as publicadas. */
    taskIds?: string[]
    /** Quem abriu continua na própria tela; ausente = abre a página da análise. */
    onStarted?: (runId: string) => void
}

/** Estado da nova análise: escopo, período, configuração e o disparo. */
export function useNewRun(initialEpicId: string, { taskIds, onStarted }: NewRunOptions = {}) {
    const router = useRouter()
    /** A mesma chave em todos os cliques deste diálogo: nunca saem duas análises. */
    const [clickKey] = useState(randomId)
    const [epicId, setEpicId] = useState(initialEpicId)
    const [step, setStep] = useState(0)
    const [period, setPeriod] = useState<PeriodChoice>({ kind: DEFAULT_PERIOD })
    const [picked, setPicked] = useState<string[] | null>(taskIds ?? null)
    const [custom, setCustom] = useState(false)
    const form = useForm<PrognosticSettings>({ resolver: zodResolver(prognosticSettingsSchema), mode: "onChange", defaultValues: DEFAULT_PROGNOSTIC_SETTINGS })
    const values = useWatch({ control: form.control })

    const range = periodInput(period)
    const query = useRunPreview(epicId ? { epicId, ...(range ?? { period: DEFAULT_PERIOD }) } : null)
    // Ao trocar de épico, os dados do anterior não valem nem por um instante.
    const preview = query.data?.epic.id === epicId ? query.data : undefined
    const selection = selectionOf(preview, picked)

    const parsed = custom ? prognosticSettingsSchema.safeParse(values) : null
    const settings = parsed ? (parsed.data ?? null) : (preview?.settings.settings ?? null)
    // As instruções não mudam a conferência do motor: fora da chave, digitar não refaz a consulta.
    const check = useEngineCheck(settings && step === NEW_RUN_STEPS.length - 1 ? { ...settings, instructions: "" } : null)
    const start = useStartRun()
    /** O estado da mutação só chega na renderização seguinte: segura o segundo clique antes dela. */
    const sending = useRef(false)

    const scopeReason = !epicId ? "Escolha o épico" : !preview ? "Aguarde os dados do épico" : (preview.blocked ?? (selection.ids.length === 0 ? "Escolha ao menos uma entrega" : null))
    const periodReason = !range ? "Escolha o início e o fim do período" : query.isError ? "O período escolhido não pode ser usado" : null
    const engineReason = !settings ? "Corrija os campos destacados" : check.isError ? "Não foi possível conferir o motor" : check.isPending || check.isPlaceholderData ? "Conferindo o motor" : check.data?.ok ? null : (check.data?.reason ?? "O motor não está disponível")
    const activeReason = preview?.activeRun ? "Já há uma análise deste épico em andamento" : null
    const earlier = periodReason ?? scopeReason
    /** Por que não dá para seguir da etapa atual. */
    const blockedReason = [scopeReason, earlier, earlier, activeReason ?? earlier ?? engineReason][step] ?? null

    // `replace`: o Voltar do navegador não reabre este diálogo.
    const openRun = (id: string) => (onStarted ? onStarted(id) : router.replace(prognosticRunPath(id)))
    const submit = () => {
        if (blockedReason || !range || sending.current) return
        sending.current = true
        start.mutate(
            { key: clickKey, epicId, taskIds: selection.whole ? [] : selection.ids, ...range, ...(custom && settings ? { settings } : {}) },
            {
                onSuccess: ({ id }) => openRun(id),
                onError: (error) => {
                    sending.current = false
                    const running = conflictingRunId(error)
                    if (running) openRun(running)
                },
            },
        )
    }
    return {
        epicId,
        chooseEpic: (id: string) => {
            setEpicId(id)
            setPicked(null)
            setCustom(false)
        },
        step,
        setStep,
        period,
        setPeriod,
        query,
        preview,
        selection,
        toggle: (taskId: string) => {
            if (!preview) return
            const selectable = new Set(preview.deliveries.filter((delivery) => delivery.selectable).map((delivery) => delivery.taskId))
            setPicked(toggleDelivery(selection.ids, taskId, preview.dependents, selectable))
        },
        toggleAll: () => setPicked(selection.whole ? [] : null),
        custom,
        changeCustom: (next: boolean) => {
            if (next && preview) form.reset(preview.settings.settings)
            setCustom(next)
        },
        form,
        check,
        blockedReason,
        submit,
        submitting: start.isPending || start.isSuccess,
    }
}

export type NewRunState = ReturnType<typeof useNewRun>
