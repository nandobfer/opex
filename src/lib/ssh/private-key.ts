/**
 * Leitura pura (navegador e servidor) de uma chave privada SSH colada ou enviada por arquivo (OPE-241):
 * reconhece o formato (OpenSSH ou PEM), recusa a chave pública, o vazio e o desconhecido e detecta a
 * chave protegida por senha. No formato OpenSSH o bloco público fica no cabeçalho sem cifra, então o tipo
 * e a impressão digital SHA256 saem daqui mesmo de uma chave com senha (`privateKeyMeta`).
 */

export type PrivateKeyFormat = "openssh" | "pem-rsa" | "pem-ec" | "pem-dsa" | "pkcs8" | "pkcs8-encrypted"

export type PrivateKeyProblem = "empty" | "public" | "unknown" | "invalid"

export type PrivateKeyCheck =
    | { ok: false; problem: PrivateKeyProblem; message: string }
    | {
          ok: true
          format: PrivateKeyFormat
          /** Protegida por senha (passphrase). */
          encrypted: boolean
          /** Tipo curto (`ed25519`, `rsa`, `ecdsa`…) quando dá para saber sem decifrar. */
          type: string | null
          /** Bloco público (formato da linha `ssh-ed25519 AAAA…`) quando está no cabeçalho sem cifra (OpenSSH). */
          publicBlob: Uint8Array | null
      }

export const PRIVATE_KEY_MESSAGES: Record<PrivateKeyProblem, string> = {
    empty: "Arquivo vazio: envie a chave privada",
    public: "Esta é a chave pública (.pub). Envie o arquivo sem .pub (ex.: id_ed25519)",
    unknown: "Formato desconhecido: envie uma chave OpenSSH ou PEM",
    invalid: "Chave OpenSSH corrompida: envie o arquivo de novo, sem alterar o conteúdo",
}

const fail = (problem: PrivateKeyProblem): PrivateKeyCheck => ({ ok: false, problem, message: PRIVATE_KEY_MESSAGES[problem] })

/** Texto da chave com quebras `\n` e uma quebra no fim (o `ssh2` e o OpenSSH exigem). */
export function normalizePrivateKey(text: string): string {
    const trimmed = text.replace(/\r\n?/g, "\n").trim()
    return trimmed ? `${trimmed}\n` : ""
}

const PUBLIC_LINE = /^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-\S+|sk-\S+)\s+AAAA/
const PUBLIC_PEM = /-----BEGIN (SSH2 |RSA )?PUBLIC KEY-----/

function base64ToBytes(text: string): Uint8Array | null {
    try {
        const binary = atob(text.replace(/\s+/g, ""))
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
        return bytes
    } catch {
        return null
    }
}

/** Lê os campos `string` (uint32 + bytes) do formato SSH. */
class SshReader {
    private offset = 0
    constructor(private readonly bytes: Uint8Array) {}
    uint32(): number {
        if (this.offset + 4 > this.bytes.length) throw new Error("fim inesperado")
        const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 4)
        this.offset += 4
        return view.getUint32(0)
    }
    string(): Uint8Array {
        const length = this.uint32()
        if (this.offset + length > this.bytes.length) throw new Error("fim inesperado")
        const value = this.bytes.subarray(this.offset, this.offset + length)
        this.offset += length
        return value
    }
    text(): string {
        return new TextDecoder().decode(this.string())
    }
    skip(length: number): void {
        this.offset += length
    }
}

const MAGIC = "openssh-key-v1\0"

/** Nome curto do tipo da chave a partir do algoritmo SSH. */
export function shortKeyType(algorithm: string): string {
    if (algorithm === "ssh-ed25519") return "ed25519"
    if (algorithm === "ssh-rsa") return "rsa"
    if (algorithm === "ssh-dss") return "dsa"
    if (algorithm.startsWith("ecdsa-sha2-")) return "ecdsa"
    if (algorithm.startsWith("sk-ssh-ed25519")) return "ed25519-sk"
    if (algorithm.startsWith("sk-ecdsa")) return "ecdsa-sk"
    return algorithm
}

/**
 * Confere a parte privada do formato OpenSSH: sem cifra, os dois `checkint` batem e a chave declarada é a mesma do
 * bloco público; com cifra, só dá para conferir o tamanho (múltiplo do bloco da cifra, ao menos um bloco).
 */
function privateSectionLooksValid(secret: Uint8Array, cipher: string, algorithm: string): boolean {
    if (cipher !== "none") return secret.length >= 16 && secret.length % 8 === 0
    if (secret.length < 8 || secret.length % 8 !== 0) return false
    try {
        const reader = new SshReader(secret)
        if (reader.uint32() !== reader.uint32()) return false
        return reader.text() === algorithm
    } catch {
        return false
    }
}

function parseOpenSsh(body: string): PrivateKeyCheck {
    const bytes = base64ToBytes(body)
    if (!bytes || bytes.length < MAGIC.length) return fail("invalid")
    if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC) return fail("invalid")
    try {
        const reader = new SshReader(bytes)
        reader.skip(MAGIC.length)
        const cipher = reader.text()
        const kdf = reader.text()
        reader.string() // opções do kdf
        const keys = reader.uint32()
        if (keys < 1) return fail("invalid")
        const publicBlob = reader.string()
        for (let index = 1; index < keys; index++) reader.string()
        const algorithm = new SshReader(publicBlob).text()
        // A parte privada precisa estar inteira (um arquivo cortado depois do bloco público não é uma chave).
        const secret = reader.string()
        if (!privateSectionLooksValid(secret, cipher, algorithm)) return fail("invalid")
        return { ok: true, format: "openssh", encrypted: kdf !== "none", type: shortKeyType(algorithm), publicBlob: new Uint8Array(publicBlob) }
    } catch {
        return fail("invalid")
    }
}

/** Formato da chave colada ou enviada (sem decifrar). */
export function classifyPrivateKey(text: string): PrivateKeyCheck {
    const value = normalizePrivateKey(text)
    if (!value) return fail("empty")
    if (PUBLIC_LINE.test(value) || PUBLIC_PEM.test(value)) return fail("public")
    const openssh = /-----BEGIN OPENSSH PRIVATE KEY-----\n([\s\S]*?)\n-----END OPENSSH PRIVATE KEY-----/.exec(value)
    if (openssh) return parseOpenSsh(openssh[1]!)
    const pem = /-----BEGIN (RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----\n[\s\S]*?\n-----END \1?PRIVATE KEY-----/.exec(value)
    if (!pem) return fail("unknown")
    const procEncrypted = /Proc-Type:\s*4,ENCRYPTED/i.test(value)
    switch (pem[1]?.trim()) {
        case "RSA":
            return { ok: true, format: "pem-rsa", encrypted: procEncrypted, type: "rsa", publicBlob: null }
        case "EC":
            return { ok: true, format: "pem-ec", encrypted: procEncrypted, type: "ecdsa", publicBlob: null }
        case "DSA":
            return { ok: true, format: "pem-dsa", encrypted: procEncrypted, type: "dsa", publicBlob: null }
        case "ENCRYPTED":
            return { ok: true, format: "pkcs8-encrypted", encrypted: true, type: null, publicBlob: null }
        default:
            return { ok: true, format: "pkcs8", encrypted: false, type: null, publicBlob: null }
    }
}

/** `SHA256:<base64 sem =>` do bloco público (o mesmo do `ssh-keygen -lf`), por WebCrypto (navegador e Node). */
export async function sha256Fingerprint(blob: Uint8Array): Promise<string> {
    const copy = new Uint8Array(blob)
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", copy.buffer))
    let binary = ""
    for (const byte of digest) binary += String.fromCharCode(byte)
    return `SHA256:${btoa(binary).replace(/=+$/, "")}`
}

export interface PrivateKeyMeta {
    type: string | null
    fingerprint: string | null
    encrypted: boolean
}

/** Tipo, impressão digital (quando o bloco público está à vista) e se tem senha. */
export async function privateKeyMeta(check: Extract<PrivateKeyCheck, { ok: true }>): Promise<PrivateKeyMeta> {
    return { type: check.type, fingerprint: check.publicBlob ? await sha256Fingerprint(check.publicBlob) : null, encrypted: check.encrypted }
}

/** Impressão digital no formato do OpenSSH (`SHA256:` + 43 caracteres). */
export const FINGERPRINT_PATTERN = /^SHA256:[A-Za-z0-9+/]{43}$/
