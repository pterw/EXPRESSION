// Discrete one-line captions derived only from chapter + progress (same p → same caption).
// Thresholds mirror the scene choreography in scenes/*.tsx and timeline.ts.
import { CODONS, TL_CYCLES_END, tlU } from "./timeline"

export function eventCaption(chapter: number, p: number): string {
  switch (chapter) {
    case 0:
      if (p < 0.1) return "DNA waits inside the nucleus"
      if (p < 0.85) return "An illustrative message travels to a ribosome"
      return "The message reaches a ribosome"
    case 1:
      if (p < 0.12) return "RNA polymerase assembles on the gene"
      if (p < 0.14) return "The DNA begins to open"
      if (p < 0.9) return "DNA opens and an RNA copy grows"
      return "The RNA copy leaves; the DNA closes again"
    case 2:
      if (p < 0.12) return "One continuous RNA copy"
      if (p < 0.45) return "The intron loops out"
      if (p < 0.66) return "The exons join"
      return "A cap and tail protect the message"
    case 3:
      if (p < 0.05) return "The message waits at a nuclear pore"
      if (p < 0.5) return "The message enters the pore"
      if (p < 0.95) return "It emerges into the cytoplasm"
      return "Ready for a ribosome"
    default: {
      if (p < 0.04) return "The start codon AUG sits in place"
      if (p < TL_CYCLES_END) {
        const k = Math.min(4, Math.floor((p - 0.04) / 0.18) + 1)
        const u = tlU(k, p)
        if (u < 0.4) return `A tRNA brings ${CODONS[k].aa}`
        if (u < 0.6) return "A peptide bond forms"
        return "The ribosome moves one codon"
      }
      if (p < 0.86) return "A stop codon is reached"
      return "A chain is released"
    }
  }
}
