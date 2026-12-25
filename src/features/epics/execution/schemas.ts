import { z } from "zod"
import { TASK_AGENTIC_FLOWS } from "@/features/tasks/constants"
import { EPIC_MAX_CHILDREN } from "../constants"
import { EPIC_EXECUTION_MODES, MAX_PARALLEL_MAX, MAX_PARALLEL_MIN, PAUSE_REASON_MAX } from "./constants"

/** Contratos da execução: os mesmos na tela, na API e nas ferramentas dos agentes. */

const taskId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido")

export const epicExecutionConfigSchema = z.object({
    mode: z.enum(EPIC_EXECUTION_MODES),
    /** `null` = só o limite de mesas da central. */
    maxParallel: z
        .number("Informe um número")
        .int("Informe um número inteiro")
        .min(MAX_PARALLEL_MIN, `Mínimo de ${MAX_PARALLEL_MIN}`)
        .max(MAX_PARALLEL_MAX, `Máximo de ${MAX_PARALLEL_MAX}`)
        .nullable(),
    /** `null` = o padrão da central. */
    flow: z.enum(TASK_AGENTIC_FLOWS).nullable(),
})
export type EpicExecutionConfig = z.infer<typeof epicExecutionConfigSchema>

export const updateEpicExecutionSchema = epicExecutionConfigSchema.partial().refine((value) => Object.values(value).some((item) => item !== undefined), "Nada para atualizar")
export type UpdateEpicExecutionInput = z.infer<typeof updateEpicExecutionSchema>

export const pauseEpicExecutionSchema = z.object({ reason: z.string().trim().max(PAUSE_REASON_MAX, `Máximo de ${PAUSE_REASON_MAX} caracteres`).optional() })

export const startEpicTasksSchema = z.object({ taskIds: z.array(taskId).min(1, "Escolha ao menos uma entrega").max(EPIC_MAX_CHILDREN) })

/** `return` devolve à automação o card que o dono retirou; `retry` tenta abrir de novo a mesa que falhou; `release` libera a tarefa aprovada numa análise. */
export const epicTaskExecutionSchema = z.object({ action: z.enum(["return", "retry", "release"]) })
export type EpicTaskExecutionAction = z.infer<typeof epicTaskExecutionSchema>["action"]

export const reopenEpicSchema = z.object({ reason: z.string().trim().max(PAUSE_REASON_MAX, `Máximo de ${PAUSE_REASON_MAX} caracteres`).optional() })
