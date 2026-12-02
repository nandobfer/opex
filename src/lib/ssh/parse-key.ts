import { utils } from "ssh2"
import { fingerprintOf } from "./fingerprint"
import { classifyPrivateKey, normalizePrivateKey, privateKeyMeta, shortKeyType, type PrivateKeyMeta } from "./private-key"

/**
 * Inspeção da chave privada no servidor (`ssh2.utils.parseKey`): tipo e impressão digital também do PEM
 * (que o navegador não deriva) e a conferência da passphrase. Nada é gravado nem registrado em log.
 */

export interface InspectedKey extends PrivateKeyMeta {
    /** `null` = não conferida (chave sem senha, ou com senha e sem passphrase informada). */
    passphraseOk: boolean | null
}

export class PrivateKeyError extends Error {
    constructor(
        message: string,
        public readonly reason: "empty" | "public" | "unknown" | "invalid" | "passphrase",
    ) {
        super(message)
        this.name = "PrivateKeyError"
    }
}

type ParsedKey = { type: string; getPublicSSH(): Buffer }

function parse(text: string, passphrase?: string): ParsedKey | Error {
    const result = utils.parseKey(text, passphrase) as unknown as ParsedKey | ParsedKey[] | Error
    if (result instanceof Error) return result
    return Array.isArray(result) ? result[0]! : result
}

/** Lança `PrivateKeyError` (mensagem acionável) se a chave não serve. */
export async function inspectPrivateKeyText(raw: string, passphrase?: string | null): Promise<InspectedKey> {
    const text = normalizePrivateKey(raw)
    const check = classifyPrivateKey(text)
    if (!check.ok) throw new PrivateKeyError(check.message, check.problem)
    const meta = await privateKeyMeta(check)
    if (check.encrypted && !passphrase) return { ...meta, passphraseOk: null }
    const parsed = parse(text, check.encrypted ? (passphrase ?? undefined) : undefined)
    if (parsed instanceof Error) {
        if (check.encrypted) return { ...meta, passphraseOk: false }
        throw new PrivateKeyError("Não foi possível ler a chave privada: envie a chave de novo (OpenSSH ou PEM)", "invalid")
    }
    return { type: shortKeyType(parsed.type), fingerprint: fingerprintOf(parsed.getPublicSSH()), encrypted: check.encrypted, passphraseOk: check.encrypted ? true : null }
}
