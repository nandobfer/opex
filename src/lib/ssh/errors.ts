/**
 * Erros de conexão SSH e do Docker no host traduzidos em mensagens que dizem o que fazer (OPE-241). Puro:
 * recebe o erro do `ssh2` (ou a saída do comando) e o contexto da conexão.
 */

export type SshErrorCode =
    | "SSH_PORT_CLOSED"
    | "SSH_UNREACHABLE"
    | "SSH_AUTH_KEY"
    | "SSH_AUTH_PASSWORD"
    | "SSH_PASSPHRASE"
    | "SSH_KEY_INVALID"
    | "SSH_TIMEOUT"
    | "SSH_FAILED"
    | "DOCKER_MISSING"
    | "DOCKER_PERMISSION"
    | "DOCKER_DOWN"
    | "COMPOSE_MISSING"

export interface SshProblem {
    code: SshErrorCode
    message: string
}

export interface SshTargetInfo {
    host: string
    port: number
    username: string
    auth: "password" | "key"
}

const textOf = (error: unknown) => (error instanceof Error ? error.message : typeof error === "string" ? error : "")
const codeOf = (error: unknown) => (error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "")
const levelOf = (error: unknown) => (error && typeof error === "object" && "level" in error && typeof (error as { level?: unknown }).level === "string" ? (error as { level: string }).level : "")

/** Erro ao conectar ou autenticar. */
export function classifySshError(error: unknown, target: SshTargetInfo): SshProblem {
    const message = textOf(error)
    const code = codeOf(error)
    const level = levelOf(error)
    const where = `${target.host}:${target.port}`
    if (/passphrase|bad decrypt|integrity check failed/i.test(message)) {
        return { code: "SSH_PASSPHRASE", message: "A passphrase da chave privada está ausente ou errada: informe a passphrase correta da chave." }
    }
    if (/cannot parse privatekey|unsupported key format|privateKey value does not contain a \(valid\) private key/i.test(message)) {
        return { code: "SSH_KEY_INVALID", message: "Não foi possível ler a chave privada: envie a chave privada (não a .pub), no formato OpenSSH ou PEM." }
    }
    if (code === "ECONNREFUSED") return { code: "SSH_PORT_CLOSED", message: `A porta ${target.port} de ${target.host} recusou a conexão: confira a porta SSH e se o serviço ssh (sshd) está no ar.` }
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return { code: "SSH_UNREACHABLE", message: `O host ${target.host} não foi encontrado: confira o endereço (IP ou nome) do servidor.` }
    if (code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "ETIMEDOUT" || code === "ECONNRESET") {
        return { code: "SSH_UNREACHABLE", message: `Não foi possível alcançar ${where}: confira o host, a porta e se a rede ou o firewall deixam passar a conexão.` }
    }
    if (level === "client-timeout" || /timed out while waiting for handshake/i.test(message)) {
        return { code: "SSH_UNREACHABLE", message: `${where} não respondeu a tempo: confira o host, a porta e o firewall do servidor.` }
    }
    if (level === "client-authentication" || /all configured authentication methods failed/i.test(message)) {
        return target.auth === "key"
            ? { code: "SSH_AUTH_KEY", message: `O servidor recusou a chave: adicione a chave pública correspondente ao ~/.ssh/authorized_keys do usuário ${target.username} em ${target.host}.` }
            : { code: "SSH_AUTH_PASSWORD", message: `O servidor recusou a senha do usuário ${target.username}: confira a senha ou se o sshd aceita senha (PasswordAuthentication yes).` }
    }
    return { code: "SSH_FAILED", message: `Não foi possível conectar por SSH em ${where}${message ? `: ${message.split("\n")[0]!.slice(0, 200)}` : ""}.` }
}

/** Resultado do `docker version` ou do `docker compose version` no teste de conexão. */
export function dockerProblem(step: "docker" | "compose", result: { exitCode: number | null; output: string }, username: string): SshProblem | null {
    if (result.exitCode === 0) return null
    const output = result.output
    if (step === "compose") {
        if (result.exitCode === 127 || /is not a docker command|unknown command|'compose' is not/i.test(output)) {
            return { code: "COMPOSE_MISSING", message: "O Docker Compose v2 não está instalado: instale o plugin docker compose (pacote docker-compose-plugin) no servidor." }
        }
        return { code: "COMPOSE_MISSING", message: `O docker compose falhou: ${lastLineOf(output) || "sem saída"}.` }
    }
    if (result.exitCode === 127 || /command not found|not found: docker/i.test(output)) return { code: "DOCKER_MISSING", message: "O Docker não está instalado no servidor: instale o Docker (docs.docker.com/engine/install) e teste de novo." }
    if (/permission denied/i.test(output)) {
        return { code: "DOCKER_PERMISSION", message: `O usuário ${username} não tem acesso ao Docker: adicione-o ao grupo docker (sudo usermod -aG docker ${username}) ou use o Docker rootless.` }
    }
    if (/cannot connect to the docker daemon|is the docker daemon running/i.test(output)) return { code: "DOCKER_DOWN", message: "O Docker está instalado, mas o serviço não está no ar: inicie o Docker no servidor (systemctl start docker)." }
    return { code: "DOCKER_DOWN", message: `O docker version falhou: ${lastLineOf(output) || "sem saída"}.` }
}

function lastLineOf(output: string): string {
    return (
        output
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .pop() ?? ""
    ).slice(0, 200)
}
