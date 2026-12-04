"use client"

import { motion, useReducedMotion } from "framer-motion"
import { useFillViewportHeight } from "@/hooks/useFillViewportHeight"
import { MURAL_IFRAME_SANDBOX } from "../../murals/document"
import type { MuralDataDto, MuralDetailDto } from "../../murals/types"
import { MuralErrorNotice } from "./MuralErrorNotice"
import { MURAL_BODY, MURAL_FRAME, MURAL_MIN_HEIGHT_PX } from "./mural-layout"
import { useMuralBridge } from "./useMuralBridge"

/**
 * O mural em si (OPE-255): `<iframe sandbox>` sem `allow-same-origin`, com o `srcdoc` montado pela ponte. A altura é a
 * maior entre a do conteúdo (informada pelo SDK) e a altura útil da tela (D5): só a página rola. Aparece com fade
 * quando o SDK avisa que está pronto (movimento reduzido respeitado).
 */
export function MuralFrame({ agentId, detail, data, activeTab }: { agentId: string; detail: MuralDetailDto; data: MuralDataDto | undefined; activeTab: string }) {
    const reduce = useReducedMotion()
    const { ref: bodyRef, height: fillHeight } = useFillViewportHeight<HTMLDivElement>(MURAL_MIN_HEIGHT_PX)
    const { iframeRef, srcDoc, ready, contentHeight, layoutError, onLoad } = useMuralBridge({ agentId, detail, data, activeTab, containerRef: bodyRef })
    const minHeight = fillHeight ?? MURAL_MIN_HEIGHT_PX
    const height = Math.max(contentHeight ?? 0, minHeight)
    return (
        <>
            <MuralErrorNotice message={layoutError} />
            <div ref={bodyRef} className={MURAL_BODY} style={{ minHeight }} data-testid="mural-body">
                {srcDoc && (
                    <motion.div initial={false} animate={{ opacity: ready ? 1 : 0 }} transition={{ duration: reduce ? 0 : 0.2 }}>
                        <iframe
                            ref={iframeRef}
                            title={`Mural ${detail.name}`}
                            sandbox={MURAL_IFRAME_SANDBOX}
                            referrerPolicy="no-referrer"
                            srcDoc={srcDoc}
                            onLoad={onLoad}
                            className={MURAL_FRAME}
                            style={{ height }}
                            data-testid="mural-frame"
                        />
                    </motion.div>
                )}
            </div>
        </>
    )
}
