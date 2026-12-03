"use client"

import { useEffect, useRef, useState } from "react"
import { useEnvironmentAction } from "../hooks/useEnvironments"
import { LogsDialog } from "./LogsDialog"

/**
 * "Logs do ambiente" aberto pelo modal do deploy (OPE-247): pede as últimas linhas ao montar e, só quando elas chegam,
 * pergunta a `onLoaded` se ainda valem (o modal que pediu continua aberto; quem usa o fecha e devolve `true`) e mostra o
 * `LogsDialog` de sempre. Resposta que não vale mais é descartada; recusa vira o toast da ação e o modal continua aberto.
 */
export function EnvironmentLogsLauncher({ environmentId, name, onLoaded, onClose }: { environmentId: string; name: string; onLoaded: () => boolean; onClose: () => void }) {
    const action = useEnvironmentAction(environmentId)
    const [output, setOutput] = useState<string | null>(null)
    const started = useRef(false)
    const { mutate } = action
    const callbacks = useRef({ onLoaded, onClose })
    useEffect(() => {
        callbacks.current = { onLoaded, onClose }
    }, [onLoaded, onClose])
    // Desmontado (o pedido foi descartado ao fechar ou trocar o modal): a resposta não faz mais nada.
    const alive = useRef(true)
    useEffect(() => {
        alive.current = true
        return () => {
            alive.current = false
        }
    }, [])
    useEffect(() => {
        if (started.current) return
        started.current = true
        mutate(
            { action: "logs" },
            {
                onSuccess: (result) => {
                    if (!alive.current) return
                    if (callbacks.current.onLoaded()) setOutput(result.output ?? "")
                    else callbacks.current.onClose()
                },
                onError: () => {
                    if (alive.current) callbacks.current.onClose()
                },
            },
        )
    }, [mutate])
    return <LogsDialog title={name} output={output} onClose={onClose} />
}
