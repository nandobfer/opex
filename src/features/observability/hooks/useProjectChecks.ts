"use client"

import { useWatch } from "react-hook-form"
import { checkObservabilityProjectSchema, type CheckObservabilityProjectInput, type CheckPart } from "../project-schemas"
import type { ProjectEditor } from "./useProjectEditor"
import { useProjectCheck } from "./useObservabilityProjects"
import { useSettled } from "./useSettled"

const CHECK_DELAY_MS = 700

/** Conferência de cada fonte depois de cada escolha. Cada uma depende só dos próprios campos: trocar o site não relê o Prometheus. */
export function useProjectChecks({ form, project, groups }: Pick<ProjectEditor, "form" | "project" | "groups">) {
    const [websiteId, environmentId, repository] = useWatch({ control: form.control, name: ["websiteId", "environmentId", "repository"] })
    const current = { project, groups, websiteId, environmentId, repository }
    const settled = useSettled(current, CHECK_DELAY_MS)
    const usePart = (part: CheckPart, fields: readonly (keyof typeof current)[]) => {
        const pick = (values: typeof current) => Object.fromEntries(fields.map((field) => [field, values[field]]))
        const input = { project: settled.project, ...pick(settled) } as CheckObservabilityProjectInput
        const valid = checkObservabilityProjectSchema.safeParse(input).success
        const query = useProjectCheck(part, valid ? input : null)
        const waiting = JSON.stringify([project, pick(current)]) !== JSON.stringify([settled.project, pick(settled)])
        return {
            data: valid ? query.data : undefined,
            /** O resultado é das escolhas atuais, e não das anteriores. */
            current: valid && !waiting && !query.isPlaceholderData && query.data !== undefined,
            checking: waiting || query.isFetching,
            incomplete: !valid && !waiting,
            error: query.isError ? query.error : null,
            retry: () => void query.refetch(),
        }
    }
    return { prometheus: usePart("prometheus", ["groups"]), umami: usePart("umami", ["websiteId"]), releases: usePart("releases", ["environmentId", "repository"]) }
}

export type ProjectChecks = ReturnType<typeof useProjectChecks>
