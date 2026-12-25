import { z } from "zod"
import { MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import { DEFAULT_PERIOD, SEVERITIES, WINDOW_PERIODS } from "../constants"
import { DEFAULT_FREQUENCY_DAYS, DEFAULT_MIN_INTERVAL_HOURS, DEFAULT_NOTICE_SEVERITY, MAX_FREQUENCY_DAYS } from "./constants"

/** Contratos do acompanhamento: os mesmos na API e no formulário. Motor, modelo e limites ficam na configuração do agente. */

const whole = (message: string) => z.number({ error: message }).int("Use um número inteiro")

export const monitorConfigSchema = z.object({
    /** O Opex só registra versões publicadas em produção. */
    environment: z.literal("production"),
    frequencyDays: whole("Informe a frequência").min(1, "Mínimo de 1 dia").max(MAX_FREQUENCY_DAYS, `Máximo de ${MAX_FREQUENCY_DAYS} dias`),
    afterPublication: z.boolean(),
    observation: z.enum(WINDOW_PERIODS),
    minIntervalHours: whole("Informe o intervalo").min(1, "Mínimo de 1 hora").max(720, "Máximo de 720 horas"),
    minSample: whole("Informe a amostra").min(MIN_SAMPLE_COMPARE, `Mínimo de ${MIN_SAMPLE_COMPARE} medições`).max(100_000, "Máximo de 100 mil medições"),
    monthlyTokens: whole("Informe o orçamento de tokens").min(10_000, "Mínimo de 10 mil tokens").max(500_000_000, "Máximo de 500 milhões de tokens"),
    /** Obrigatório quando a cobrança é por uso; `null` = sem orçamento em dólares. */
    monthlyUsd: z.number({ error: "Informe um valor" }).positive("Informe um valor maior que zero").max(10_000, "Máximo de US$ 10.000").nullable(),
    noticeSeverity: z.enum(SEVERITIES),
})
export type MonitorConfig = z.infer<typeof monitorConfigSchema>

/** Sem o orçamento, que o dono informa ao ativar. */
export const DEFAULT_MONITOR_CONFIG: Omit<MonitorConfig, "monthlyTokens"> = {
    environment: "production",
    frequencyDays: DEFAULT_FREQUENCY_DAYS,
    afterPublication: true,
    observation: DEFAULT_PERIOD,
    minIntervalHours: DEFAULT_MIN_INTERVAL_HOURS,
    minSample: MIN_SAMPLE_COMPARE,
    monthlyUsd: null,
    noticeSeverity: DEFAULT_NOTICE_SEVERITY,
}

/** Origem de cobrança vista pelo dono: se mudou desde a leitura, nada é gravado. */
const billing = z.string().regex(/^[a-f0-9]{64}$/, "Confira a cobrança de novo")

/** Ativa ou edita. `billing` autoriza a origem mostrada; ausente mantém a autorização que já existe. */
export const saveMonitorSchema = z.object({ config: monitorConfigSchema, billing: billing.optional() })
export type SaveMonitorData = z.infer<typeof saveMonitorSchema>

export const authorizeMonitorSchema = z.object({ billing })
