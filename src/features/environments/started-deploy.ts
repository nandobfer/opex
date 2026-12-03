/**
 * Deploy recém-iniciado na lista (OPE-247). Módulo puro: o POST da ação já devolveu o id, mas a lista só traz o deploy na
 * próxima leitura (que espera a inspeção dos Dockers). Até lá o item já mostra "Implantando" com o Ver log desse deploy;
 * a leitura seguinte do servidor substitui tudo (reconcilia).
 */
import { clockSkewMs } from "./deploy-progress"
import type { DeployKind, EnvironmentDeployProgressDto, EnvironmentDeploySummaryDto, EnvironmentsListDto } from "./types"

/** Lista no cache do cliente: a resposta do servidor e o instante (do navegador) em que ela chegou. */
export type EnvironmentsListData = EnvironmentsListDto & { receivedAt?: number }

/**
 * Diferença do relógio do navegador para o do servidor pela resposta real da lista (`checkedAt` × chegada). As escritas
 * otimistas copiam os dois carimbos, então não recalibram a barra (ao contrário do `dataUpdatedAt` da consulta).
 */
export function listSkewMs(list: Pick<EnvironmentsListData, "checkedAt" | "receivedAt">): number {
    return list.receivedAt === undefined ? 0 : clockSkewMs(list.checkedAt, list.receivedAt)
}

export interface StartedDeploy {
    environmentId: string
    deployId: string
    kind: DeployKind
    ref: string | null
    buildOn?: "server" | "pc"
    runOn?: "server" | "pc"
    /** Início e estimativa do servidor (a mesma fonte do `meta` do modal), devolvidos pela ação. */
    progress?: EnvironmentDeployProgressDto | null
    /** O servidor já encerrou o deploy (ex.: falhou na hora): o item mostra o resultado, nunca "Implantando". */
    finished?: EnvironmentDeploySummaryDto | null
}

/**
 * O item do ambiente com o deploy devolvido pelo POST em andamento. Com o `progress` do servidor, a barra do card usa o
 * mesmo início e a mesma estimativa do modal; sem ele (leitura falhou), início pelo relógio do servidor e sem estimativa.
 */
export function withStartedDeploy(list: EnvironmentsListData, started: StartedDeploy, clientNow: number): EnvironmentsListData {
    const server = started.progress?.deployId === started.deployId ? started.progress : null
    const startedAt = server?.startedAt ?? new Date(clientNow - listSkewMs(list)).toISOString()
    return {
        ...list,
        items: list.items.map((env) => {
            if (env.id !== started.environmentId || env.lastDeploy?.id === started.deployId) return env
            if (started.finished?.id === started.deployId) return { ...env, lastDeploy: started.finished, deployProgress: null }
            return {
                ...env,
                lastDeploy: {
                    id: started.deployId,
                    kind: started.kind,
                    status: "running",
                    ref: started.ref,
                    commit: null,
                    buildOn: started.buildOn ?? env.buildOn,
                    runOn: started.runOn ?? env.runOn,
                    error: null,
                    startedAt,
                    finishedAt: null,
                    durationMs: null,
                    version: null,
                    skipBuild: false,
                    resumed: false,
                    composeVersion: null,
                },
                deployProgress: server ?? { deployId: started.deployId, startedAt, estimateMs: null, sampleSize: 0, initial: false },
            }
        }),
    }
}
