export type SwatchKind = "dna" | "dnaAlt" | "rna" | "machinery" | "peptide" | "intron" | "trna"
export type FlowStep = "dna" | "rna" | "protein"

export interface Hotspot {
  id: string
  name: string
  description: string
  /** Shown as a projected label without being selected or hovered. */
  defaultLabel?: boolean
  /** Shown as a quick chip before the full catalog is expanded (cell chapter). */
  primary?: boolean
  /** Optional explicit call to action in the selected card; clicking the model never navigates. */
  cta?: { chapter: number; label: string }
}

export interface StageLabel {
  id: string
  text: string
  priority: number
  defaultLabel: boolean
  hotspot?: Hotspot
}

export interface LegendItem {
  label: string
  kind: SwatchKind
  dashed?: boolean
}

export interface Chapter {
  id: string
  number: string
  name: string
  subtitle: string
  headline: string
  takeaway: string
  flow: FlowStep[]
  location: string
  stageView: string
  scale: string
  copy: string
  note?: string
  duration: number
  views?: [string, string]
  hotspots: Hotspot[]
  extraLabels?: { id: string; text: string; priority: number }[]
  legend: LegendItem[]
}

export const CHAPTERS: Chapter[] = [
  {
    id: "cell",
    number: "01",
    name: "The cell",
    subtitle: "Where it begins",
    headline: "A world within.",
    takeaway: "One cell. Many possibilities.",
    flow: ["dna"],
    location: "Animal cell",
    stageView: "cutaway view",
    scale: "Cell scale · µm · illustrative",
    copy: "DNA is stored in the nucleus. Most of this cell's proteins are made by ribosomes in the cytoplasm. Follow one message to see how.",
    note: "Select any structure to learn what it does.",
    duration: 10,
    views: ["Cutaway", "Whole"],
    hotspots: [
      {
        id: "cell.nucleus",
        name: "Nucleus",
        description: "The nucleus contains most of the cell's DNA. Genes are read here to make RNA.",
        defaultLabel: true,
        primary: true,
        cta: { chapter: 1, label: "Explore transcription" },
      },
      {
        id: "cell.ribosome",
        name: "Ribosome",
        description: "Ribosomes read messenger RNA and join amino acids into a chain. Free ribosomes work in the cytoplasm; others attach to rough ER.",
        defaultLabel: true,
        primary: true,
        cta: { chapter: 4, label: "Explore translation" },
      },
      {
        id: "cell.membrane",
        name: "Cell membrane",
        description: "The cell membrane is a flexible boundary that helps control what enters and leaves the cell. The cutaway lets us see inside.",
        defaultLabel: true,
        primary: true,
      },
      {
        id: "cell.mitochondria",
        name: "Mitochondrion",
        description: "Mitochondria produce much of the ATP the cell uses for energy. Their folded inner membrane provides more surface area for these reactions.",
        primary: true,
      },
      {
        id: "cell.er",
        name: "Rough ER",
        description: "The rough endoplasmic reticulum has attached ribosomes. It helps make and process proteins destined for places such as membranes or secretion.",
        primary: true,
      },
      {
        id: "cell.golgi",
        name: "Golgi apparatus",
        description: "The Golgi apparatus modifies, sorts and packages proteins and lipids for delivery.",
        primary: true,
      },
      {
        id: "cell.nucleolus",
        name: "Nucleolus",
        description: "This region makes ribosomal RNA and helps assemble the subunits of ribosomes.",
      },
      {
        id: "cell.chromatin",
        name: "Chromatin",
        description: "DNA is packaged with proteins into chromatin. This helps fit DNA inside the nucleus and regulate access to genes.",
      },
      {
        id: "cell.envelope",
        name: "Nuclear envelope",
        description: "Two membranes surround the nucleus and separate it from the cytoplasm.",
      },
      {
        id: "cell.pore",
        name: "Nuclear pore",
        description: "Nuclear pores control movement between the nucleus and cytoplasm, including the export of messenger RNA.",
        cta: { chapter: 3, label: "Explore nuclear export" },
      },
      {
        id: "cell.vesicle",
        name: "Vesicle",
        description: "Small membrane-bound sacs help carry materials between parts of the cell.",
      },
      {
        id: "cell.cytoplasm",
        name: "Cytoplasm",
        description: "The cytoplasm is the region outside the nucleus where many cellular activities occur, including translation.",
      },
    ],
    legend: [
      { label: "RNA message", kind: "rna" },
      { label: "DNA", kind: "dna" },
    ],
  },
  {
    id: "transcription",
    number: "02",
    name: "Transcription",
    subtitle: "Copy the instructions",
    headline: "Reading the code.",
    takeaway: "The information is copied. The DNA stays.",
    flow: ["dna", "rna"],
    location: "Nucleus",
    stageView: "molecular view",
    scale: "Schematic · nm",
    copy: "RNA polymerase reads one DNA strand and builds a complementary RNA copy of a gene.",
    note: "One DNA strand is used as a template; RNA uses U instead of T.",
    duration: 16,
    views: ["Overview", "Reveal"],
    hotspots: [
      {
        id: "tx.pol",
        name: "RNA polymerase",
        description: "RNA polymerase II opens a short stretch of DNA, reads one strand as a template and joins RNA nucleotides in order.",
        defaultLabel: true,
      },
      {
        id: "tx.dna",
        name: "DNA",
        description: "DNA is a double helix. Only the stretch being read opens up; the two strands pair again behind the enzyme.",
        defaultLabel: true,
      },
      {
        id: "tx.rna",
        name: "RNA",
        description: "The growing RNA is single-stranded. Its bases are complementary to the template strand, with U in place of T.",
        defaultLabel: true,
      },
    ],
    legend: [
      { label: "DNA", kind: "dna" },
      { label: "RNA", kind: "rna" },
      { label: "Polymerase", kind: "machinery" },
    ],
  },
  {
    id: "processing",
    number: "03",
    name: "RNA processing",
    subtitle: "Prepare the message",
    headline: "Refine the message.",
    takeaway: "Many RNA transcripts are processed while they are being made.",
    flow: ["rna"],
    location: "Nucleus",
    stageView: "RNA view",
    scale: "Schematic · nm",
    copy: "The RNA message is edited: introns are removed, exons are joined, and protective features are added.",
    note: "Shown one step at a time for clarity; in cells the cap is added early and these steps often overlap.",
    duration: 12,
    hotspots: [
      {
        id: "pr.exon",
        name: "Exon",
        description: "Exons are the parts of the RNA that are kept. They are joined together into one continuous message.",
        defaultLabel: true,
      },
      {
        id: "pr.intron",
        name: "Intron",
        description: "Introns are stretches of RNA that are removed. Here the intron loops away before it is released.",
        defaultLabel: true,
      },
      {
        id: "pr.mature",
        name: "Mature mRNA",
        description: "The mature mRNA has a 5′ cap at its start and a poly(A) tail at its end. These help protect it and support export and translation.",
        defaultLabel: true,
      },
    ],
    legend: [
      { label: "Exon", kind: "rna" },
      { label: "Intron", kind: "intron", dashed: true },
    ],
  },
  {
    id: "export",
    number: "04",
    name: "Nuclear export",
    subtitle: "Carry it outside",
    headline: "A message in motion.",
    takeaway: "A message leaves. The DNA remains inside.",
    flow: ["rna"],
    location: "Nuclear envelope",
    stageView: "pore cross-section",
    scale: "Pore ≈ 100 nm · approximate",
    copy: "The mature messenger RNA travels through a nuclear pore into the cytoplasm, where ribosomes can read it.",
    duration: 10,
    hotspots: [
      {
        id: "ex.pore",
        name: "Nuclear pore",
        description: "Each nuclear pore is a large ring of proteins with eightfold symmetry. It controls what passes between nucleus and cytoplasm.",
        defaultLabel: true,
      },
      {
        id: "ex.mrna",
        name: "mRNA",
        description: "The mature mRNA, accompanied by carrier proteins, passes through the pore's central channel into the cytoplasm.",
        defaultLabel: true,
      },
      {
        id: "ex.envelope",
        name: "Nuclear envelope",
        description: "The nuclear envelope is two membranes that join at each pore. The basket marks the nuclear side; the filaments reach into the cytoplasm.",
        defaultLabel: true,
      },
    ],
    extraLabels: [
      { id: "ex.cyto", text: "Cytoplasmic side (filaments)", priority: 0.5 },
      { id: "ex.nuc", text: "Nuclear side (basket)", priority: 0.6 },
    ],
    legend: [
      { label: "mRNA", kind: "rna" },
      { label: "Pore proteins", kind: "machinery" },
    ],
  },
  {
    id: "translation",
    number: "05",
    name: "Translation",
    subtitle: "Build a protein",
    headline: "Building a protein.",
    takeaway: "A chain of amino acids is made. It can fold and be modified.",
    flow: ["rna", "protein"],
    location: "Cytoplasm",
    stageView: "molecular view",
    scale: "Schematic · nm",
    copy: "A ribosome reads the RNA three letters at a time. Transfer RNAs bring amino acids, which are joined into a chain.",
    duration: 20,
    views: ["Overview", "Reveal"],
    hotspots: [
      {
        id: "tl.ribosome",
        name: "Ribosome",
        description: "A ribosome has a small and a large subunit. The mRNA runs between them and is read one codon at a time.",
        defaultLabel: true,
      },
      {
        id: "tl.trna",
        name: "tRNA",
        description: "Each transfer RNA pairs with one codon and carries the matching amino acid at its other end.",
        defaultLabel: true,
      },
      {
        id: "tl.mrna",
        name: "mRNA",
        description: "The ribosome moves along the mRNA from its 5′ end toward its 3′ end until it reaches a stop codon.",
        defaultLabel: true,
      },
    ],
    extraLabels: [{ id: "tl.peptide", text: "Amino acid chain", priority: 1.5 }],
    legend: [
      { label: "mRNA", kind: "rna" },
      { label: "tRNA", kind: "trna" },
      { label: "Amino acids", kind: "peptide" },
    ],
  },
]

export const END_COPY = "The chain can fold and, in many cases, be further modified to become a functional protein."

export function chapterLabels(ch: Chapter): StageLabel[] {
  const base: StageLabel[] = ch.hotspots.map((h, i) => ({
    id: h.id,
    text: h.name,
    priority: i,
    defaultLabel: !!h.defaultLabel,
    hotspot: h,
  }))
  const extra: StageLabel[] = (ch.extraLabels ?? []).map((l) => ({ ...l, defaultLabel: true }))
  return [...base, ...extra].sort((a, b) => a.priority - b.priority)
}
