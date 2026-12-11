import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import path from "path"

export default defineConfig({
  // Absolute so the router basename and asset URLs resolve on deep links.
  // Publish and HTML export pass their own base.
  base: "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./client"),
    },
  },
  optimizeDeps: {
    // Scan the linked UI source for dependencies resolved from that workspace.
    entries: ["index.html", "client/**/*.{ts,tsx}", "../../packages/ui/src/**/*.{ts,tsx}"],
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react-router-dom",
      "lucide-react",
      "next-themes",
    ],
  },
  server: {
    port: 5173,
    hmr: {
      overlay: false,
    },
  },
})
