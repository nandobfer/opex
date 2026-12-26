import { describe, expect, it } from "vitest"
import { pushSupport, type PushEnvironment } from "@/features/push/support"

const base: PushEnvironment = { production: true, secureContext: true, apis: true, ios: false, standalone: false, permission: "default" }

describe("pushSupport", () => {
    it.each([
        ["ready", {}],
        ["blocked", { permission: "denied" }],
        ["insecure", { secureContext: false, apis: false }],
        ["ios-install", { ios: true, apis: false }],
        ["ready", { ios: true, standalone: true }],
        ["unsupported", { apis: false }],
        ["development", { production: false }],
    ] as [string, Partial<PushEnvironment>][])("%s com %o", (expected, overrides) => {
        expect(pushSupport({ ...base, ...overrides })).toBe(expected)
    })
})
