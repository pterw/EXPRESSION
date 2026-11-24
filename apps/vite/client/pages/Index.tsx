import { useEffect } from "react"
import "../components/expression/expression.css"
import { Header } from "../components/expression/Header"
import { MobileChapterSelect } from "../components/expression/MobileChapterSelect"
import { Stage } from "../components/expression/Stage"
import { JourneyDock } from "../components/expression/JourneyDock"
import { ContextPanel } from "../components/expression/ContextPanel"
import { startEngine } from "../components/expression/store"

export default function Index() {
  useEffect(() => startEngine(), [])
  return (
    <main className="xp-shell min-h-screen bg-background text-foreground">
      <Header />
      <MobileChapterSelect />
      <Stage />
      <JourneyDock />
      <ContextPanel />
    </main>
  )
}
