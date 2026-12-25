/** Arquivos que o agente pode ler na versão publicada: nunca ambiente, chaves, credenciais ou arquivos gerados. */

const BLOCKED = [
    /(^|\/)\.env(\.|$)/i,
    /(^|\/)\.(npmrc|netrc|pgpass|git-credentials|htpasswd)$/i,
    /(^|\/)\.(ssh|aws|gnupg|docker|kube)\//i,
    /\.(pem|key|p12|pfx|jks|keystore|asc|crt|cer|der)$/i,
    /(^|\/)id_(rsa|dsa|ecdsa|ed25519)/i,
    /(^|\/)[^/]*(secret|credential|password|senha|token)s?[^/]*\.(json|ya?ml|txt|ini|toml|conf|cfg|properties)$/i,
    /(^|\/)(node_modules|dist|build|\.next)\//,
    /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$/,
]

export const isReadablePath = (path: string) => !path.startsWith("/") && !path.split("/").includes("..") && !path.includes("\\") && !path.includes("\0") && !BLOCKED.some((pattern) => pattern.test(path))
