import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { parse } from "yaml"
import { requiredJobs, safePush, supportsImageOnly } from "@/features/agentic/verification-workflow"
import { DEFAULT_VERIFICATION as config } from "@/features/agentic/schemas"
const ci = readFileSync(".github/workflows/ci-cd.yml", "utf8")
const preview = readFileSync(".github/workflows/preview.yml", "utf8")
describe("contrato de verificação", () => {
    it("identifica etapas de validação e exige o desvio de todos os jobs para reconstrução", () => {
        const steps: Record<string, string> = {}
        requiredJobs(preview, config, true, "both", steps)
        expect(steps).toMatchObject({ "Vitest (1/4)": "Testes (shard)", TypeScript: "Run pnpm exec tsc --noEmit" })
        expect(supportsImageOnly(preview, config)).toBe(true)
        expect(supportsImageOnly(preview.replace("if: ${{ !inputs.image_only }}", ""), config)).toBe(false)
    })
    it("exige que o complemento rode somente o TypeScript", () => {
        // Resolva as âncoras compartilhadas antes de remover um dos jobs.
        const without = (text: string, job: string) => {
            const workflow = parse(text)
            delete workflow.jobs[job]
            return JSON.stringify(workflow)
        }
        const types = without(ci, "vitest")
        expect(requiredJobs(types, config, false, "types")).toEqual(["TypeScript"])
        expect(requiredJobs(ci, config, false, "types")).toBeNull()
        expect(requiredJobs(without(preview, "typecheck"), config, true, "tests")).toHaveLength(4)
    })
    it.each([ci, preview])("reconhece a matriz e os tipos no YAML real %#", (text) => {
        expect(safePush(text, "feat/task")).toBe(true)
        expect(requiredJobs(text, config, text === preview)).toEqual(["Vitest (1/4)", "Vitest (2/4)", "Vitest (3/4)", "Vitest (4/4)", "TypeScript"])
    })
    it("aceita o padrão do Dndicas e recusa deploy, inputs obrigatórios e jobs condicionais", () => {
        const standard = ci.replaceAll(/    if: github.event_name == 'pull_request'.*\n/g, "").replaceAll("!= 'pull_request'", "== 'push'")
        expect(requiredJobs(standard, config, false)).toHaveLength(5)
        expect(safePush(ci, "main")).toBe(false)
        for (const text of [
            ci.replace("workflow_dispatch:", "workflow_call:"),
            ci.replace("workflow_dispatch:", "workflow_dispatch:\n    inputs: {missing: {required: true}}"),
            ci.replace("  typecheck:", "  other:"),
            ci.replace(/if: github.event_name == 'pull_request'.*/, "if: github.event_name == 'pull_request'"),
            ci.replace(/if: github.event_name != .*/, "if: always()"),
        ])
            expect(requiredJobs(text, config, false)).toBeNull()
    })
})
