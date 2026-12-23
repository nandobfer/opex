import type { EpicDivergenceDto } from "./types"

/** O que cada lado faz ao resolver uma divergência (módulo puro). */
export const DIVERGENCE_ACTIONS: Record<EpicDivergenceDto["divergence"], { opex: string; github: string }> = {
    missing_on_github: { opex: "Enviar ao GitHub", github: "Remover no Opex" },
    extra_on_github: { opex: "Remover do GitHub", github: "Trazer para o Opex" },
    closed_on_github: { opex: "Reabrir a issue", github: "Concluir o épico" },
    reopened_on_github: { opex: "Fechar a issue", github: "Reabrir o épico" },
}
