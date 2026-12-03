import { DomainError } from "@/lib/api/route"

/**
 * Servidor do Opex pronto para os comandos (OPE-241)? Senão, 409 com o que fazer. As ações dos ambientes chamam
 * antes de rodar qualquer comando (o executor SSH também recusa, mas aqui o motivo chega antes de criar o deploy).
 */
export function assertServerReady(access: { serverAvailable: boolean; serverReason: string | null }): void {
    if (!access.serverAvailable) throw new DomainError(409, access.serverReason ?? "O Servidor do Opex não está pronto: confira em Ambientes › Servidores", "ENV_SERVER_NOT_READY")
}
