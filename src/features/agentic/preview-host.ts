/**
 * Endereço da prévia (`config.environment.previewHost`) — módulo PURO.
 *
 * O link da mesa ("Prévia: http://<host>:<porta>"), o teste de saúde e o `OPEX_PREVIEW_URL` do compose saem desse
 * campo. Numa máquina remota (VPS) `localhost` só abre no próprio servidor, então o campo recusa endereços de
 * loopback e pede o IP (ou domínio) do servidor.
 */

export const LOOPBACK_PREVIEW_HOST_MESSAGE = "Use o IP ou o domínio do servidor: localhost não abre fora da máquina do servidor."
export const EMPTY_PREVIEW_HOST_MESSAGE = "Configure o Endereço da prévia da central com o IP do servidor (Central › Ambiente)."

/** `localhost`, `*.localhost`, `127.0.0.0/8`, `0.0.0.0` e `::1` (com ou sem colchetes). */
export function isLoopbackHost(host: string | null | undefined): boolean {
    const value = (host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "")
    if (!value) return false
    if (value === "localhost" || value.endsWith(".localhost")) return true
    if (value === "::1" || value === "0:0:0:0:0:0:0:1") return true
    if (value === "0.0.0.0") return true
    return /^127(\.\d{1,3}){3}$/.test(value)
}

/** Host de uma URL (`http://189.24.7.73:3100/x` → `189.24.7.73`); inválida → `""`. */
function hostOfUrl(raw: string | undefined): string {
    const value = raw?.trim()
    if (!value) return ""
    try {
        return new URL(value).hostname.replace(/^\[|\]$/g, "")
    } catch {
        return ""
    }
}

/**
 * Padrão do "Endereço da prévia": o host público do próprio Opex (`NEXT_PUBLIC_APP_URL`, depois `APP_URL`) quando
 * não é loopback; senão `""` (o dono informa). Nenhum IP fica fixo no código.
 */
export function defaultPreviewHost(env: Record<string, string | undefined> = process.env): string {
    for (const key of ["NEXT_PUBLIC_APP_URL", "APP_URL"]) {
        const host = hostOfUrl(env[key])
        if (host && !isLoopbackHost(host)) return host
    }
    return ""
}
