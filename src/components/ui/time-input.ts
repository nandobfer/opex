/**
 * Digitação de horário `HH:mm` (24 h) do `TimePicker` (OPE-253): máscara, conversão e o horário da
 * lista mais próximo do que foi digitado. Funções puras.
 */

const toMinutes = (time: string) => {
    const [h, m] = time.split(":").map(Number)
    return (h ?? 0) * 60 + (m ?? 0)
}
const pad = (value: number) => String(value).padStart(2, "0")

/**
 * Máscara 24 h: só dígitos (até 4) e o `:` inserido sozinho. "1430" → "14:30"; "9" → "09" (hora de
 * um dígito de 3 a 9); "143" → "14:3". Com o `:` já presente, cada lado só é limpo (até 2 dígitos), sem
 * completar a hora: trocar "08" de "08:45" por "20" passa por "2:45" e chega a "20:45" (a hora curta é
 * normalizada ao gravar, por `parseTypedTime`).
 */
export function maskTimeInput(raw: string): string {
    const colon = raw.indexOf(":")
    if (colon >= 0) {
        const side = (text: string) => text.replace(/\D/g, "").slice(0, 2)
        return `${side(raw.slice(0, colon))}:${side(raw.slice(colon + 1))}`
    }
    let digits = raw.replace(/\D/g, "")
    if (/^[3-9]/.test(digits)) digits = `0${digits}`
    digits = digits.slice(0, 4)
    return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits
}

/**
 * Texto digitado → `HH:mm`, ou `null` se não for um horário válido. Aceita `HH:mm`, `H:mm`, `HH:`,
 * `HHmm`, `Hmm`, `H` e `HH` (os dois últimos viram `HH:00`).
 */
export function parseTypedTime(draft: string): string | null {
    const text = draft.trim()
    let hours: string
    let minutes: string
    const colon = /^(\d{1,2}):(\d{2})?$/.exec(text)
    if (colon) {
        hours = colon[1]!
        minutes = colon[2] ?? "00"
    } else if (/^\d{1,4}$/.test(text)) {
        if (text.length <= 2) [hours, minutes] = [text, "00"]
        else if (text.length === 3) [hours, minutes] = [text.slice(0, 1), text.slice(1)]
        else [hours, minutes] = [text.slice(0, 2), text.slice(2)]
    } else return null
    const h = Number(hours)
    const m = Number(minutes)
    if (h > 23 || m > 59) return null
    return `${pad(h)}:${pad(m)}`
}

/**
 * Horário da lista mais próximo do que está sendo digitado (o primeiro igual ou depois; senão o
 * último), para rolar a lista enquanto se digita. "14" → 14:00; "1" → 10:00; "14:3" → 14:30.
 */
export function nearestSlot(slots: readonly string[], draft: string): string | undefined {
    const digits = draft.replace(/\D/g, "").slice(0, 4)
    if (!digits || slots.length === 0) return undefined
    // Um dígito só ainda é o começo da hora ("1" → 10:00); a partir de dois, vale o horário normalizado.
    const typed = digits.length > 1 ? parseTypedTime(draft) : null
    let target: number
    if (typed) target = toMinutes(typed)
    else if (draft.includes(":")) {
        // Parcial com o `:` (ex.: "2:4"): cada lado vale por si, sem juntar os dígitos.
        const [left = "", right = ""] = draft.split(":")
        const hours = Math.min(Number(left.replace(/\D/g, "") || "0"), 23)
        const minutes = Math.min(Number(right.replace(/\D/g, "").padEnd(2, "0")), 59)
        target = hours * 60 + minutes
    } else {
        const hours = Math.min(digits.length === 1 ? Number(digits) * 10 : Number(digits.slice(0, 2)), 23)
        const minutes = Math.min(Number(digits.slice(2).padEnd(2, "0") || "0"), 59)
        target = hours * 60 + minutes
    }
    return slots.find((slot) => toMinutes(slot) >= target) ?? slots[slots.length - 1]
}
