import { parse } from "yaml"
import type { VerificationSettings } from "./schemas"

interface Job {
    name?: string
    if?: string
    "runs-on": string
    strategy?: { matrix?: Record<string, unknown[]> }
    steps?: { name?: string; run?: string; uses?: string; with?: { ref?: string }; if?: string }[]
}
interface Workflow {
    on: Record<string, { inputs?: Record<string, { required?: boolean; default?: unknown }>; branches?: string[] } | null>
    jobs: Record<string, Job>
}

export function safePush(text: string, branch: string) {
    const events = (parse(text) as Workflow).on
    if (!events || typeof events !== "object" || Array.isArray(events)) return false
    if ("create" in events || "workflow_run" in events) return false
    if (!("push" in events)) return true
    const branches = events.push?.branches
    return !!branches?.length && branches.every((b) => /^[\w./-]+$/.test(b) && b !== branch)
}

// Contratos explícitos de dispatch. Expressões desconhecidas exigem revisão do dono.
export function requiredJobs(
    text: string,
    settings: VerificationSettings,
    remote: boolean,
    scope: "both" | "tests" | "types" = "both",
    validationSteps?: Record<string, string>,
) {
    const { on, jobs } = parse(text) as Workflow
    if (!on || typeof on !== "object" || !("workflow_dispatch" in on) || !jobs) return null
    const inputs = on.workflow_dispatch?.inputs ?? {}
    if (
        remote &&
        (parse(text)["run-name"] !== "preview-${{ inputs.attempt }}" ||
            !jobs.preview?.steps?.some((s) => s.uses?.startsWith("actions/checkout@") && s.with?.ref === "${{ inputs.sha }}"))
    )
        return null
    if ((scope === "types" && Object.hasOwn(jobs, settings.tests)) || (scope === "tests" && Object.hasOwn(jobs, settings.types))) return null
    const supplied = remote ? ["sha", "attempt", "preview_url"] : []
    if (supplied.some((k) => !(k in inputs)) || Object.entries(inputs).some(([k, i]) => i.required && i.default === undefined && !supplied.includes(k)))
        return null
    const expected: string[] = []
    for (const [key, j] of Object.entries(jobs)) {
        if (key !== settings.tests && key !== settings.types) {
            if (remote && key === "preview" && j.name === "Build e artefato" && j["runs-on"] === "ubuntu-latest" && !("environment" in j) && !("needs" in j))
                continue
            if (remote) return null
            if (
                ![
                    "github.event_name == 'push' && github.ref == 'refs/heads/main'",
                    "github.event_name != 'pull_request' && github.ref == 'refs/heads/main'",
                ].includes(j.if ?? "")
            )
                return null
            continue
        }
        if (
            j.if !== undefined &&
            j.if !==
                (remote
                    ? "${{ !inputs.image_only }}"
                    : "github.event_name == 'pull_request' || (github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main')")
        )
            return null
        if (
            j["runs-on"] !== "ubuntu-latest" ||
            !j.steps?.length ||
            "environment" in j ||
            "continue-on-error" in j ||
            "container" in j ||
            "services" in j ||
            "defaults" in j ||
            j.steps.some((s) => "continue-on-error" in s || "shell" in s || "working-directory" in s)
        )
            return null
        const checkout = j.steps.find((s) => s.uses?.startsWith("actions/checkout@"))
        if (
            !checkout ||
            j.steps.filter((s) => s.uses?.startsWith("actions/checkout@")).length !== 1 ||
            (checkout.with && ("repository" in checkout.with || "path" in checkout.with)) ||
            checkout.with?.ref !== (remote ? "${{ inputs.sha }}" : undefined)
        )
            return null
        const command =
            key === settings.types
                ? "pnpm exec tsc --noEmit"
                : j.strategy?.matrix
                  ? "pnpm test --shard=${{ matrix.shard }}/${{ strategy.job-total }}"
                  : "pnpm test"
        if (
            !j.steps.some((s) => s.run === command) ||
            j.steps.some(
                (s) =>
                    s.if !== undefined ||
                    (s.uses
                        ? !/^(actions\/(checkout|setup-node)|pnpm\/action-setup)@[\w.-]+$/.test(s.uses)
                        : s.run !== command &&
                          s.run !== "pnpm install --frozen-lockfile" &&
                          !(remote && s.run?.trim() === '[[ "$ATTEMPT" =~ ^[A-Za-z0-9_-]+$ ]] && [[ "$SHA" =~ ^[a-f0-9]{40}$ ]]')),
            )
        )
            return null
        const matrix = j.strategy?.matrix
        const shards = matrix?.shard
        if (matrix && (!Array.isArray(shards) || !shards.length || Object.keys(matrix).length !== 1 || shards.some((n, i) => n !== i + 1))) return null
        const check = j.steps.find((s) => s.run === command)!
        for (const shard of shards ?? [null]) {
            const expand = (value: string) =>
                value.replaceAll("${{ matrix.shard }}", String(shard)).replaceAll("${{ strategy.job-total }}", String(shards?.length))
            const name = expand(j.name ?? key)
            if (name.includes("${") || expected.includes(name)) return null
            if (validationSteps) validationSteps[name] = expand(check.name ?? `Run ${command}`)
            expected.push(name)
        }
    }
    return (scope === "types" || Object.hasOwn(jobs, settings.tests)) && (scope === "tests" || Object.hasOwn(jobs, settings.types)) && (!remote || jobs.preview)
        ? expected
        : null
}

export function supportsImageOnly(text: string, settings: VerificationSettings) {
    const { on, jobs } = parse(text) as Workflow
    return (
        !!on.workflow_dispatch?.inputs?.image_only &&
        jobs[settings.tests]?.if === "${{ !inputs.image_only }}" &&
        (!jobs[settings.types] || jobs[settings.types]?.if === "${{ !inputs.image_only }}")
    )
}
