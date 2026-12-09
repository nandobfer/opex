/**
 * Textos do modal do deploy (OPE-247). Módulo puro: título, a linha de onde/ref/início e o resultado final.
 */
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import type { DeployKind, EnvironmentDeploySummaryDto, PortalDeploySummaryDto } from "./types"
import { placementLabel } from "./view"

/** Id de deploy aceito pelo modal (ObjectId): qualquer outra coisa vinda de um link vira "Deploy não encontrado" sem requisição. */
export const isDeployId = (value: string): boolean => /^[a-f0-9]{24}$/i.test(value)

export const DEPLOY_TITLE_PREFIX: Record<DeployKind, string> = { deploy: "Deploy de", move: "Mudança de máquina de", delete: "Remoção de" }

/** "Deploy de Loja" / "Mudança de máquina de Loja" / "Remoção de Loja". */
export const deployTitle = (kind: DeployKind, environmentName: string) => `${DEPLOY_TITLE_PREFIX[kind]} ${environmentName}`

/** `ref @ commit` (commit com 8 caracteres); `null` sem nenhum dos dois. */
export function deployRefText(deploy: Pick<EnvironmentDeploySummaryDto, "ref" | "commit">): string | null {
    if (!deploy.ref && !deploy.commit) return null
    return `${deploy.ref ?? ""}${deploy.commit ? `${deploy.ref ? " " : ""}@ ${deploy.commit.slice(0, 8)}` : ""}`
}

/** Linha abaixo do título: onde (build → execução), ref @ commit e o início. */
export function deployDescription(deploy: PortalDeploySummaryDto): string {
    const started = `iniciado em ${format(new Date(deploy.startedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}`
    return [placementLabel(deploy.buildOn, deploy.runOn), deployRefText(deploy), started].filter(Boolean).join(" · ")
}

/** Resultado de um deploy concluído com sucesso: "Implantado · v1.2.3 · main @ abc12345"; `null` fora do sucesso. */
export function deployResultText(deploy: PortalDeploySummaryDto): string | null {
    if (deploy.status !== "success") return null
    const head = deploy.kind === "move" ? "Movido e implantado" : deploy.kind === "delete" ? "Removido" : "Implantado"
    return [head, deploy.version ? `v${deploy.version}` : null, deployRefText(deploy)].filter(Boolean).join(" · ")
}
