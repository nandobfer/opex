import { createHash } from "node:crypto"

/** Impressão digital SHA256 de uma chave pública SSH (o mesmo texto do `ssh-keygen -lf`). Só no servidor. */
export function fingerprintOf(key: Buffer | Uint8Array): string {
    return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`
}

/** Host de uma URL (`http://192.168.0.64:5050` → `192.168.0.64`); inválida ou vazia → `null`. */
export function hostOfUrl(url: string | undefined | null): string | null {
    if (!url) return null
    try {
        return new URL(url).hostname || null
    } catch {
        return null
    }
}
