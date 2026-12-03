"use client"

import { useEffect, useRef, useState } from "react"
import { useEnvironmentAction } from "../hooks/useEnvironments"
import { LogsDialog } from "./LogsDialog"

/**
 * "Logs do ambiente" aberto pelo modal do deploy (OPE-247): pede as últimas linhas ao montar e, só quando elas chegam,
 * avisa `onLoaded` (quem usa fecha o modal do deploy) e mostra o `LogsDialog` de sempre. Recusa vira o toast da ação e o
 * modal do deploy continua aberto.
 */
export function EnvironmentLogsLauncher({ environmentId, name, onLoaded, onClose }: { environmentId: string; name: string; onLoaded: () => void; onClose: () => void }) {
    const action = useEnvironmentAction(environmentId)
    const [output, setOutput] = useState<string | null>(null)
    const started = useRef(false)
    const { mutate } = action
    const callbacks = useRef({ onLoaded, onClose })
    useEffect(() => {
        callbacks.current = { onLoaded, onClose }
    }, [onLoaded, onClose])
    useEffect(() => {
        if (started.current) return
        started.current = true
        mutate(
            { action: "logs" },
            {
                onSuccess: (result) => {
                    callbacks.current.onLoaded()
                    setOutput(result.output ?? "")
                },
                onError: () => callbacks.current.onClose(),
            },
        )
    }, [mutate])
    return <LogsDialog title={name} output={output} onClose={onClose} />
}
