"use client"

import { useRef, useState } from "react"
import type { ImportParseIssue } from "@/lib/json-import"
import type { JsonImportSource } from "./JsonImportSourceStep"

/**
 * Estado da origem do Importar em JSON (OPE-237, extraído na OPE-257): arquivo ou texto, o nome do arquivo, os erros
 * por campo e o "arquivo sem itens". A geração descarta leituras antigas: fechar, voltar ou ler de novo invalida a
 * leitura de arquivo e a prévia em andamento (`isCurrent`). `onRead` recebe o texto e a geração da leitura.
 */
export function useJsonImportSource({ onRead, fileHint = "Envie um arquivo .json, como o gerado pelo Exportar" }: { onRead: (text: string, generation: number) => void; fileHint?: string }) {
    const [source, setSourceState] = useState<JsonImportSource>("file")
    const [text, setTextState] = useState("")
    const [fileName, setFileName] = useState<string | null>(null)
    const [errors, setErrors] = useState<ImportParseIssue[]>([])
    const [empty, setEmpty] = useState(false)
    const generation = useRef(0)
    const nextGeneration = () => ++generation.current
    const isCurrent = (id: number) => generation.current === id

    const read = (raw: string) => {
        setEmpty(false)
        onRead(raw, nextGeneration())
    }

    const readFile = async (file: File) => {
        const id = nextGeneration()
        setFileName(file.name)
        // O arquivo novo substitui o anterior: some o estado vazio, os erros e o texto lido antes.
        setEmpty(false)
        setErrors([])
        setTextState("")
        if (!/\.json$/i.test(file.name) && file.type !== "application/json") return setErrors([{ path: "", message: fileHint }])
        let content: string
        try {
            content = await file.text()
        } catch {
            if (isCurrent(id)) setErrors([{ path: "", message: "Não foi possível ler o arquivo" }])
            return
        }
        if (!isCurrent(id)) return
        setTextState(content)
        read(content)
    }

    const reset = () => {
        nextGeneration()
        setSourceState("file")
        setTextState("")
        setFileName(null)
        setErrors([])
        setEmpty(false)
    }

    return {
        source,
        setSource: (next: JsonImportSource) => {
            setSourceState(next)
            setErrors([])
            setEmpty(false)
        },
        text,
        setText: (next: string) => {
            setTextState(next)
            setErrors([])
            setEmpty(false)
        },
        fileName,
        errors,
        setErrors,
        empty,
        setEmpty,
        read: () => read(text),
        readFile: (file: File) => void readFile(file),
        isCurrent,
        nextGeneration,
        reset,
    }
}
