import { observabilityReadSchema } from "@/features/observability/schemas"
import { READ_TOOL_DESCRIPTION, READ_TOOL_NAME } from "@/features/observability/tool"
import { defineTool } from "./define"

/** Observabilidade (OPE-276): só leitura. Confirmar ou recusar uma associação é decisão do dono, pela tela. */
export const observabilityTools = [
    defineTool({
        name: READ_TOOL_NAME,
        group: "observability",
        label: "Ler a observabilidade",
        risk: "read",
        description: READ_TOOL_DESCRIPTION,
        input: observabilityReadSchema,
        execute: async (input) => (await import("@/features/observability/server/contract")).runObservabilityRead(input, { kind: "agent" }),
    }),
]
