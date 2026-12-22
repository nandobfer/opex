import { describe, expect, it } from "vitest"
import { isDecisionChoice, modalityOf, normalizeModality, primaryModalityAllowed, withSavedModality } from "@/features/ai/model-modality"

/** Regras da modalidade do modelo (OPE-269), compartilhadas pelo Sentinela, Secretário, Mentor, Tags e Estimar prazos. */
describe("modalidade do modelo", () => {
    it("sem a marca vale texto; o JEV é sempre decisão", () => {
        expect([modalityOf("openai", null), modalityOf("openai", "decision"), modalityOf("jev", null), modalityOf("jev", "text"), modalityOf(null, undefined)]).toEqual(["text", "decision", "decision", "decision", "text"])
    })

    it("o mesmo id é outro modelo em cada modalidade", () => {
        expect(isDecisionChoice({ provider: "openai", model: "gpt-6-luna" })).toBe(false)
        expect(isDecisionChoice({ provider: "openai", model: "gpt-6-luna", modality: "decision" })).toBe(true)
    })

    it("decisão só em Gemini, OpenAI, Vercel AI Gateway e JEV", () => {
        expect(["gemini", "openai", "vercel-gateway", "jev"].every((id) => primaryModalityAllowed(id, "decision"))).toBe(true)
        expect(["anthropic", "deepseek", "opencode", "custom-groq"].some((id) => primaryModalityAllowed(id, "decision"))).toBe(false)
        expect(primaryModalityAllowed("anthropic", "text")).toBe(true)
        expect(isDecisionChoice({ provider: "anthropic", modality: "decision" })).toBe(false)
    })

    it("configuração antiga ganha a modalidade do provedor; valor sem provedor fica como está", () => {
        expect(withSavedModality({ provider: "jev", model: "jev-1" })).toEqual({ provider: "jev", model: "jev-1", modality: "decision" })
        expect(withSavedModality({ provider: "gemini", model: "flash" })).toMatchObject({ modality: "text" })
        expect(withSavedModality({ provider: null })).toEqual({ provider: null })
        expect(withSavedModality(undefined)).toBeUndefined()
    })

    it("ao gravar, a decisão limpa só os campos de texto que existem", () => {
        expect(normalizeModality({ provider: "gemini", modality: "decision", variant: "high", temperature: 1 })).toEqual({ provider: "gemini", modality: "decision", variant: null, temperature: null })
        expect(normalizeModality({ provider: "gemini", variant: "high" })).toEqual({ provider: "gemini", modality: "text", variant: "high" })
    })
})
