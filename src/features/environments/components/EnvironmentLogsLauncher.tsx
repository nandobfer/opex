"use client"

import { useEffect, useRef, useState } from "react"
import { useEnvironmentAction } from "../hooks/useEnvironments"
import { LogsDialog } from "./LogsDialog"

/**
 * "Logs do ambiente" aberto pelo modal do deploy (OPE-247): pede as últimas linhas ao montar e mostra o `LogsDialog` de
 * sempre. Falha vira o toast da ação e fecha.
 */
export function EnvironmentLogsLauncher({ environmentId, name, onClose }: { environmentId: string; name: string; onClose: () => void }) {
    const action = useEnvironmentAction(environmentId)
    const [output, setOutput] = useState<string | null>(null)
    const started = useRef(false)
    const { mutate } = action
    const closeRef = useRef(onClose)
    useEffect(() => {
        closeRef.current = onClose
    }, [onClose])
    useEffect(() => {
        if (started.current) return
        started.current = true
        mutate({ action: "logs" }, { onSuccess: (result) => setOutput(result.output ?? ""), onError: () => closeRef.current() })
    }, [mutate])
    return <LogsDialog title={name} output={output} onClose={onClose} />
}
