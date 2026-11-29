// Discrete one-line captions derived only from chapter + progress (same p → same caption).
// Captions read the same phase descriptors as the scenes (message.ts / timeline.ts), so a caption can
// never announce an event the animation has not reached.
import { exportPhaseId, processingPhase, txPhase } from "./message"
import {
  CODONS,
  CYCLE_LEN,
  CYCLE_START,
  TL_CYCLES_END,
  TL_INIT_TRNA,
  TL_RELEASE_START,
  TL_SCAN,
  tlPresent,
  tlSplit,
  tlU,
} from "./timeline"

const TX_CAPTION = {
  assemble: "RNA polymerase and its helper factors engage the start of the gene",
  open: "The double helix unzips at the polymerase",
  elongate: "RNA letters pair with the template strand, one by one",
  cap: "A 5′ cap is added as soon as the RNA's front end emerges",
  release: "The RNA is cut free at the end of the gene and released",
  terminate: "The polymerase runs on briefly, then lets go; the DNA zips closed",
  hold: "The released, capped RNA copy is ready to be processed",
} as const

const PR_CAPTION = {
  intact: "The capped first copy: exon · intron · exon",
  recognition: "U1 binds the intron's GU start; U2 binds the branch-point A",
  activation: "The spliceosome rearranges: U1 leaves and the machine becomes active",
  reaction1: "Cut 1: the intron's start is cut and joined to the branch A, forming a loop",
  reaction2: "Cut 2: the intron's end is cut and the two exons are joined",
  departure: "The looped intron (lariat) leaves with the spliceosome",
  polyA: "Poly(A) polymerase adds a tail of A letters at the 3′ end",
  recruitment: "Adaptor proteins load export receptors onto the finished message",
  mature: "Mature mRNA, escorted and ready to leave the nucleus",
} as const

const EX_CAPTION = {
  basket: "Export receptors bring the mRNA to the pore's basket",
  channel: "Cap first, the mRNA slips into the central channel",
  emerge: "It emerges on the cytoplasmic side",
  release: "The receptors let go of the message",
  free: "The mRNA is free to meet a ribosome",
} as const

export function eventCaption(chapter: number, p: number): string {
  switch (chapter) {
    case 0:
      if (p < 0.08) return "Overview: the gene's DNA stays inside the nucleus"
      if (p < 0.72) return "Preview: a finished messenger RNA travels out to a ribosome"
      return "Next, follow how that message is made, step by step"
    case 1:
      return TX_CAPTION[txPhase(p).id]
    case 2:
      return PR_CAPTION[processingPhase(p).id]
    case 3:
      return EX_CAPTION[exportPhaseId(p)]
    default: {
      if (p < TL_INIT_TRNA[0])
        return "The same capped, tailed message, free in the cytoplasm: no ribosome or tRNA bound yet"
      if (p < TL_SCAN[0])
        return "A small ribosomal subunit carrying the initiator tRNA (Met) binds at the 5′ cap"
      if (p < TL_SCAN[1]) return "The small subunit scans along the message to the AUG start codon"
      if (p < CYCLE_START) return "The large subunit locks on: AUG and Met sit in the P site"
      if (p < TL_CYCLES_END) {
        const k = Math.min(4, Math.floor((p - CYCLE_START) / CYCLE_LEN) + 1)
        const u = tlU(k, p)
        if (u < 0.4) return `A tRNA matching ${CODONS[k].codon} brings ${CODONS[k].aa}`
        if (u < 0.6) return `A peptide bond adds ${CODONS[k].aa} to the chain`
        return "The ribosome moves one codon along; the empty tRNA exits"
      }
      if (p < TL_RELEASE_START)
        return "Stop codon UAA codes for no amino acid; a release factor binds instead"
      if (tlPresent(p) <= 0) return "The release factor frees the finished chain"
      if (tlPresent(p) < 1)
        return "The release factor leaves; the freed chain drifts out of the tunnel"
      if (tlSplit(p) < 1)
        return "The subunits separate, releasing the empty tRNA and the message for reuse"
      return "Released polypeptide: five amino acids, ready to fold"
    }
  }
}
