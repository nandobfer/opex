import type { ServerAuthKind } from "./server-schemas"
import type { EnvironmentServerDto, ServerReadiness } from "./types"

/** Regras puras dos servidores dos ambientes (OPE-241): prontidão, motivos e rótulos. */

export interface ReadinessInput {
    host: string | null
    username: string | null
    authKind: ServerAuthKind
    hasPassword: boolean
    hasPrivateKey: boolean
    hostFingerprint: string | null
    hostKeyMismatch: { fingerprint: string } | null
}

export const SERVER_KEY_MISSING_REASON = "Envie a chave SSH para gerenciar ambientes neste servidor"
export const SERVER_PASSWORD_MISSING_REASON = "Informe a senha SSH para gerenciar ambientes neste servidor"
export const SERVER_ADDRESS_MISSING_REASON = "Informe o host e o usuário do servidor em Ambientes › Servidores"
export const SERVER_UNTRUSTED_REASON = "Confie na identidade do servidor: abra Ambientes › Servidores e use Testar conexão"
export const serverMismatchReason = (fingerprint: string) => `A identidade do servidor mudou (${fingerprint}): confira a máquina e confie de novo em Ambientes › Servidores`

/** Prontidão para os comandos e o que fazer quando não está pronto. */
export function serverReadiness(server: ReadinessInput): { readiness: ServerReadiness; reason: string | null } {
    const credentialMissing = server.authKind === "key" ? !server.hasPrivateKey : !server.hasPassword
    const credentialReason = server.authKind === "key" ? SERVER_KEY_MISSING_REASON : SERVER_PASSWORD_MISSING_REASON
    // Instalação sem SSH (nada migrado): o aviso da chave vem primeiro, com o que mais falta.
    if (!server.host || !server.username) return { readiness: "incomplete", reason: credentialMissing ? `${credentialReason}. ${SERVER_ADDRESS_MISSING_REASON}` : SERVER_ADDRESS_MISSING_REASON }
    if (credentialMissing) return { readiness: "incomplete", reason: credentialReason }
    if (server.hostKeyMismatch) return { readiness: "host-key-mismatch", reason: serverMismatchReason(server.hostKeyMismatch.fingerprint) }
    if (!server.hostFingerprint) return { readiness: "untrusted", reason: SERVER_UNTRUSTED_REASON }
    return { readiness: "ready", reason: null }
}

export const READINESS_LABELS: Record<ServerReadiness, string> = { ready: "Pronto", incomplete: "Incompleto", untrusted: "Identidade não confiada", "host-key-mismatch": "Identidade mudou" }
export const READINESS_VARIANTS: Record<ServerReadiness, "success" | "warning" | "destructive"> = { ready: "success", incomplete: "warning", untrusted: "warning", "host-key-mismatch": "destructive" }

/** `usuário@host:porta` (com `?` no que falta). */
export const serverAddress = (server: Pick<EnvironmentServerDto, "host" | "port" | "username">) => `${server.username ?? "usuário?"}@${server.host ?? "host?"}:${server.port}`

/** "3 ambientes" / "1 ambiente" / "Nenhum ambiente". */
export const environmentCountLabel = (count: number) => (count === 0 ? "Nenhum ambiente" : count === 1 ? "1 ambiente" : `${count} ambientes`)

/** Servidores que precisam de atenção (aviso do topo da página Servidores). */
export const serversNeedingAttention = (servers: readonly EnvironmentServerDto[]) => servers.filter((server) => server.readiness !== "ready")
