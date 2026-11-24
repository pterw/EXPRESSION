// Discrete one-line captions derived only from chapter + progress (same p → same caption).
// Thresholds mirror the scene choreography in scenes/*.tsx and timeline.ts.
import { CODONS, TL_CYCLES_END, tlU } from "./timeline"

export function eventCaption(chapter: number, p: number): string {
  switch (chapter) {
    case 0:
      if (p < 0.1) return "The gene's DNA stays inside the nucleus"
      if (p < 0.85) return "A messenger RNA copy travels out to a ribosome"
      return "The ribosome can now read the message"
    case 1:
      if (p < 0.12) return "RNA polymerase assembles at the start of the gene"
      if (p < 0.16) return "The double helix unzips at the polymerase"
      if (p < 0.9) return "RNA letters pair with the template strand, one by one"
      return "The RNA copy peels away; the DNA zips closed again"
    case 2:
      if (p < 0.06) return "The first copy: exon · intron · exon"
      if (p < 0.2) return "The spliceosome recognises GU, the branch A and AG"
      if (p < 0.37) return "Cut 1: the intron's start is cut and looped to the branch A"
      if (p < 0.53) return "Cut 2: the intron's end is cut and the exons are joined"
      if (p < 0.69) return "The looped intron (lariat) is released and recycled"
      if (p < 0.86) return "A poly(A) tail is added at the 3′ end"
      if (p < 0.95) return "Export receptors bind the finished message"
      return "Mature mRNA, escorted and ready to leave the nucleus"
    case 3:
      if (p < 0.08) return "Export receptors bring the mRNA to the pore's basket"
      if (p < 0.42) return "Cap first, the mRNA slips into the central channel"
      if (p < 0.62) return "It emerges on the cytoplasmic side"
      if (p < 0.92) return "The receptors let go of the message"
      return "The mRNA is free to meet a ribosome"
    default: {
      if (p < 0.04) return "The start codon AUG sits in the P site with its tRNA"
      if (p < TL_CYCLES_END) {
        const k = Math.min(4, Math.floor((p - 0.04) / 0.18) + 1)
        const u = tlU(k, p)
        if (u < 0.4) return `A tRNA matching ${CODONS[k].codon} brings ${CODONS[k].aa}`
        if (u < 0.6) return `A peptide bond adds ${CODONS[k].aa} to the chain`
        return "The ribosome moves one codon along; the empty tRNA exits"
      }
      if (p < 0.86) return "Stop codon UAA: a release factor binds instead of a tRNA"
      return "The finished chain is released"
    }
  }
}
