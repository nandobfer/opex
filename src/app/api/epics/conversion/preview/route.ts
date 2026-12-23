import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { conversionPreviewSchema } from "@/features/epics/schemas"
import { previewConversion } from "@/features/epics/server/conversion-preview"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/conversion/preview — o que a conversão encontraria. Só leitura. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, conversionPreviewSchema)
    if (!body.ok) return body.response
    return ok(await previewConversion(body.data.taskId))
})
