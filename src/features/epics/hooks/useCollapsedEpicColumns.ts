"use client"

import { useCallback, useMemo } from "react"
import { z } from "zod"
import { usePersistentState } from "@/hooks/usePersistentState"

const STORAGE_KEY = "opex:epic-columns-collapsed:v1"
const schema = z.array(z.string().max(60))
const NONE: string[] = []

/** Colunas de épico recolhidas no quadro (preferência salva no navegador). */
export function useCollapsedEpicColumns() {
    const { value, setValue } = usePersistentState<string[]>(STORAGE_KEY, schema, NONE)
    const collapsed = useMemo(() => new Set(value), [value])
    const toggle = useCallback((key: string) => setValue((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key])), [setValue])
    return { collapsed, toggle }
}
