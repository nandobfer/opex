"use client"

import { useEffect, useRef } from "react"
import { useNodesState, type Node } from "@xyflow/react"
import { animate } from "framer-motion"

const MOVE_SECONDS = 0.3

/** Lista nova sem trocar o objeto de quem não mudou; quem mudou mantém a medida e a posição atual (o deslize vem depois). */
export function reconcileNodes<N extends Node>(current: readonly N[], target: readonly N[]): N[] {
    const known = new Map(current.map((node) => [node.id, node]))
    return target.map((node) => {
        const own = known.get(node.id)
        if (!own) return node
        if (own.data === node.data && own.type === node.type) return own
        return { ...node, position: own.position, measured: own.measured, dragging: own.dragging }
    })
}

/**
 * Nós controlados do canvas. Mudança de layout desliza só os cartões que saem do lugar; o que está sendo arrastado não é
 * tocado, e um evento que não muda posição não anima nada.
 */
export function useFlowNodes<N extends Node>(target: N[], animated: boolean) {
    const [nodes, setNodes, onNodesChange] = useNodesState<N>(target)
    const latest = useRef(nodes)
    useEffect(() => {
        latest.current = nodes
    }, [nodes])

    useEffect(() => {
        const next = reconcileNodes(latest.current, target)
        const current = latest.current
        const goal = new Map(target.map((node) => [node.id, node.position]))
        const moves = new Map(
            next.flatMap((node) => {
                const to = goal.get(node.id)!
                return node.dragging || (node.position.x === to.x && node.position.y === to.y) ? [] : [[node.id, { from: node.position, to }] as const]
            }),
        )
        const apply = (progress: number) =>
            setNodes((list) =>
                list.map((node) => {
                    const move = moves.get(node.id)
                    if (!move || node.dragging) return node
                    const position = progress >= 1 ? move.to : { x: move.from.x + (move.to.x - move.from.x) * progress, y: move.from.y + (move.to.y - move.from.y) * progress }
                    return { ...node, position }
                }),
            )
        if (next.length !== current.length || next.some((node, index) => node !== current[index])) setNodes(next)
        if (!moves.size) return
        if (!animated) return apply(1)
        const controls = animate(0, 1, { duration: MOVE_SECONDS, ease: "easeOut", onUpdate: apply, onComplete: () => apply(1) })
        return () => controls.stop()
    }, [target, animated, setNodes])

    return { nodes, onNodesChange }
}
