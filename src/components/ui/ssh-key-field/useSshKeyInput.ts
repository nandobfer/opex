"use client"

import { useCallback, useRef, useState } from "react"
import { classifyPrivateKey, normalizePrivateKey, privateKeyMeta } from "@/lib/ssh/private-key"

/** Metadados da chave carregada (o texto da chave nunca é exibido). */
export interface LoadedKeyMeta {
    type: string | null
    fingerprint: string | null
    encrypted: boolean
    fileName: string | null
}

/** Chave carregada no campo: o texto (vai no mesmo campo do formulário) e o nome do arquivo, quando veio por upload. */
export interface SshKeyValue {
    text: string
    fileName: string | null
}

/** Maior arquivo aceito como chave privada (uma RSA 16384 tem ~13 KB). */
export const SSH_KEY_MAX_BYTES = 32_000

/**
 * Estado do campo da chave privada: valida ao carregar (colar ou arquivo, lido no navegador), calcula o tipo e
 * a impressão digital (OpenSSH aqui; PEM pelo `inspect` do servidor) e guarda só os metadados para exibir.
 */
export function useSshKeyInput({ onChange, inspect }: { onChange: (value: SshKeyValue | null, meta: LoadedKeyMeta | null) => void; inspect?: (text: string) => Promise<{ type: string | null; fingerprint: string | null }> }) {
    const [meta, setMeta] = useState<LoadedKeyMeta | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [loading, setLoading] = useState(false)
    const attempt = useRef(0)

    const load = useCallback(
        async (raw: string, fileName: string | null) => {
            const current = ++attempt.current
            const check = classifyPrivateKey(raw)
            if (!check.ok) {
                setError(check.message)
                return false
            }
            setLoading(true)
            try {
                let info = await privateKeyMeta(check)
                // O servidor confirma toda chave (estrutura completa, PEM e o tipo/impressão que o navegador não deriva).
                if (inspect) {
                    try {
                        const inspected = await inspect(normalizePrivateKey(raw))
                        info = { ...info, type: inspected.type ?? info.type, fingerprint: inspected.fingerprint ?? info.fingerprint }
                    } catch (failure) {
                        if (current !== attempt.current) return false
                        setError(failure instanceof Error && failure.message ? failure.message : "Não foi possível ler a chave privada: envie a chave de novo")
                        return false
                    }
                }
                if (current !== attempt.current) return false
                const loaded: LoadedKeyMeta = { ...info, fileName }
                setError(null)
                setMeta(loaded)
                onChange({ text: normalizePrivateKey(raw), fileName }, loaded)
                return true
            } finally {
                if (current === attempt.current) setLoading(false)
            }
        },
        [inspect, onChange],
    )

    const loadFile = useCallback(
        async (file: File) => {
            if (file.size === 0) return setError("Arquivo vazio: envie a chave privada")
            if (file.size > SSH_KEY_MAX_BYTES) return setError("Arquivo grande demais para ser uma chave privada: envie o arquivo da chave (ex.: id_ed25519)")
            await load(await file.text(), file.name)
        },
        [load],
    )

    const clear = useCallback(() => {
        attempt.current++
        setMeta(null)
        setError(null)
        setLoading(false)
        onChange(null, null)
    }, [onChange])

    return { meta, error, loading, load, loadFile, clear, setError }
}
