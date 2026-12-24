import type { PrometheusTarget } from "@nandobfer/integracoes/telemetria/integration/server"
import type { IObservabilitySignal } from "@/lib/db/models/Observability"

/** Situação de cada fonte, gravada em `observability_state` pela rotina e pela edição do cadastro. */

export const stateId = (project: string) => `${project}|production`

export const signal = (state: IObservabilitySignal["state"], message: string, now: Date): IObservabilitySignal => ({ state, message, checkedAt: now })

export const prometheusSignal = (target: PrometheusTarget | undefined, now: Date) => {
    if (!target) return signal("missing", "O projeto não está entre os alvos do Prometheus.", now)
    return target.up ? signal("ok", "O alvo responde à coleta.", now) : signal("unavailable", "O Prometheus não alcança o alvo do projeto.", now)
}

export const websiteSignal = (website: { domain: string } | null, now: Date) =>
    website ? signal("ok", `Site ${website.domain} encontrado no Umami.`, now) : signal("missing", "Nenhum site escolhido: o painel fica sem visitas e eventos. Edite o projeto para escolher.", now)
