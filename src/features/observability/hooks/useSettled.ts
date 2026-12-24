"use client"

import { useEffect, useState } from "react"

/** O valor depois de `delayMs` sem mudar (comparado pelo conteúdo). Evita uma conferência a cada tecla. */
export function useSettled<T>(value: T, delayMs: number): T {
    const [settled, setSettled] = useState(value)
    const key = JSON.stringify(value)
    useEffect(() => {
        const timer = setTimeout(() => setSettled(JSON.parse(key) as T), delayMs)
        return () => clearTimeout(timer)
    }, [key, delayMs])
    return settled
}
