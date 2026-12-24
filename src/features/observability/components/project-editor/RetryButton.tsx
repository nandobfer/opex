import { RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"

export const RetryButton = ({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) => (
    <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 bg-transparent text-xs" disabled={disabled} onClick={onClick}>
        <RotateCw className="h-3 w-3" aria-hidden /> Tentar de novo
    </Button>
)
