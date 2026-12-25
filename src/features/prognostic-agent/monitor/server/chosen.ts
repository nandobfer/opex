import { isDeepStrictEqual } from "node:util"
import type { IPrognosticRun } from "@/lib/db/models/Prognostic"
import type { MonitorAttempt } from "@/lib/db/models/PrognosticMonitor"
import { settingsForRun } from "../../server/settings"
import { loadRun } from "../../server/store"

/** Configuração da próxima análise da rotina e a do próximo ciclo, que diferem quando há uma nova tentativa pendente. */

export interface ChosenSettings {
    /** A do próximo ciclo: é a que a tela mostra e o dono autoriza. */
    current: Awaited<ReturnType<typeof settingsForRun>>
    /** A nova tentativa repete a configuração congelada da análise que falhou: um padrão novo só vale no ciclo seguinte. */
    chosen: Awaited<ReturnType<typeof settingsForRun>>
    /** Análise que falhou, quando a configuração dela já não é a atual. */
    outdated: IPrognosticRun | null
}

export async function chosenSettings(epicId: string, attempt: MonitorAttempt | null | undefined): Promise<ChosenSettings> {
    const [current, failed] = await Promise.all([settingsForRun(epicId), attempt?.retryOf ? loadRun(attempt.retryOf) : null])
    if (!failed) return { current, chosen: current, outdated: null }
    const { source, settings } = failed.config
    return { current, chosen: { source, settings }, outdated: isDeepStrictEqual(settings, current.settings) ? null : failed }
}
