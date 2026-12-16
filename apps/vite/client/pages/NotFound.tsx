import { Home } from "lucide-react"
import { Link } from "react-router"

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-ds-md py-ds-xl text-foreground">
      <div className="flex w-full max-w-md flex-col gap-ds-md rounded-xl border border-border/50 bg-card/60 p-ds-lg shadow-xl">
        <p className="font-caption text-caption tracking-[0.14em] text-primary">
          INTERACTIVE CELL ATLAS
        </p>
        <h1 className="font-heading text-2xl font-bold tracking-[-0.03em] text-foreground">
          Page not found
        </h1>
        <p className="font-body text-sm leading-relaxed text-muted-foreground">
          This route is not part of the EXPRESSION exhibit. Return to the main cell overview to
          explore the journey from DNA to protein.
        </p>
        <div className="pt-ds-xs">
          <Link to="/" className="ds-button ds-button-primary min-h-11">
            <Home className="size-4" aria-hidden />
            Return to cell atlas
          </Link>
        </div>
      </div>
    </main>
  )
}
