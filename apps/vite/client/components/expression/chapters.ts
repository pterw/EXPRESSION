export type SwatchKind = "dna" | "dnaAlt" | "rna" | "machinery" | "peptide" | "intron" | "trna"

export interface Hotspot {
  id: string
  name: string
  description: string
  /** Chapter index opened when this structure is clicked in the 3D stage. */
  navigate?: number
}

export interface StageLabel {
  id: string
  text: string
  priority: number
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
  location: string
  stageView: string
  scale: string
  question: string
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
    name: "Cell",
    location: "Animal cell",
    stageView: "cutaway view",
    scale: "Cell scale · µm",
    question: "Where does it happen?",
    copy: "DNA is stored in the nucleus. Most of this cell's proteins are made by ribosomes in the cytoplasm. Follow one message to see how.",
    duration: 8,
    views: ["Cutaway", "Whole"],
    hotspots: [
      {
        id: "cell.nucleus",
        name: "Nucleus",
        description: "The nucleus holds the cell's DNA inside a double membrane. Genes are read here, so this is where the message begins.",
        navigate: 1,
      },
      {
        id: "cell.ribosome",
        name: "Ribosome",
        description: "Ribosomes are small molecular machines that build proteins. Many float free in the cytoplasm; others sit on the endoplasmic reticulum.",
        navigate: 4,
      },
      {
        id: "cell.membrane",
        name: "Cell membrane",
        description: "The cell membrane encloses the cytoplasm. Part of it is cut away here so you can see inside. Shapes and positions are illustrative.",
      },
    ],
    legend: [{ label: "RNA message", kind: "rna" }],
  },
  {
    id: "transcription",
    number: "02",
    name: "Transcription",
    location: "Nucleus",
    stageView: "molecular view",
    scale: "Schematic · nm",
    question: "How is DNA read?",
    copy: "RNA polymerase reads one DNA strand and builds a complementary RNA copy of a gene.",
    note: "One DNA strand is used as a template; RNA uses U instead of T.",
    duration: 12,
    views: ["Overview", "Reveal"],
    hotspots: [
      {
        id: "tx.pol",
        name: "RNA polymerase",
        description: "RNA polymerase II opens a short stretch of DNA, reads one strand as a template and joins RNA nucleotides in order.",
      },
      {
        id: "tx.dna",
        name: "DNA",
        description: "DNA is a double helix. Only the stretch being read opens up; the two strands pair again behind the enzyme.",
      },
      {
        id: "tx.rna",
        name: "RNA",
        description: "The growing RNA is single-stranded. Its bases are complementary to the template strand, with U in place of T.",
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
    name: "Processing",
    location: "Nucleus",
    stageView: "RNA view",
    scale: "Schematic · nm",
    question: "How is the message prepared?",
    copy: "The RNA message is edited: introns are removed, exons are joined, and protective features are added.",
    note: "Many RNA transcripts are processed while they are being made.",
    duration: 9,
    hotspots: [
      {
        id: "pr.exon",
        name: "Exon",
        description: "Exons are the parts of the RNA that are kept. They are joined together into one continuous message.",
      },
      {
        id: "pr.intron",
        name: "Intron",
        description: "Introns are stretches of RNA that are removed. Here the intron loops away before it is released.",
      },
      {
        id: "pr.mature",
        name: "Mature mRNA",
        description: "The mature mRNA has a 5′ cap at its start and a poly(A) tail at its end. These help protect it and support export and translation.",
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
    name: "Export",
    location: "Nuclear envelope",
    stageView: "cytoplasm above · nucleus below",
    scale: "Pore ≈ 100 nm · approximate",
    question: "How does RNA leave?",
    copy: "The mature messenger RNA travels through a nuclear pore into the cytoplasm, where ribosomes can read it.",
    duration: 7,
    hotspots: [
      {
        id: "ex.pore",
        name: "Nuclear pore",
        description: "Each nuclear pore is a large ring of proteins with eightfold symmetry. It controls what passes between nucleus and cytoplasm.",
      },
      {
        id: "ex.mrna",
        name: "mRNA",
        description: "The mature mRNA, accompanied by carrier proteins, passes through the pore's central channel into the cytoplasm.",
      },
      {
        id: "ex.envelope",
        name: "Nuclear envelope",
        description: "The nuclear envelope is two membranes that join at each pore. The nucleus is below in this view; the cytoplasm is above.",
      },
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
    location: "Cytoplasm",
    stageView: "molecular view",
    scale: "Schematic · nm",
    question: "How is a protein made?",
    copy: "A ribosome reads the RNA three letters at a time. Transfer RNAs bring amino acids, which are joined into a chain.",
    duration: 16,
    views: ["Overview", "Reveal"],
    hotspots: [
      {
        id: "tl.ribosome",
        name: "Ribosome",
        description: "A ribosome has a small and a large subunit. The mRNA runs between them and is read one codon at a time.",
      },
      {
        id: "tl.trna",
        name: "tRNA",
        description: "Each transfer RNA pairs with one codon and carries the matching amino acid at its other end.",
      },
      {
        id: "tl.mrna",
        name: "mRNA",
        description: "The ribosome moves along the mRNA from its 5′ end toward its 3′ end until it reaches a stop codon.",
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
  const base: StageLabel[] = ch.hotspots.map((h, i) => ({ id: h.id, text: h.name, priority: i, hotspot: h }))
  return [...base, ...(ch.extraLabels ?? [])].sort((a, b) => a.priority - b.priority)
}

export const SWATCH: Record<SwatchKind, string> = {
  dna: "bg-[hsl(198.5_41.2%_55.3%)]",
  dnaAlt: "bg-[hsl(190.9_47.8%_68.4%)]",
  rna: "bg-[hsl(36.6_83.2%_64.9%)]",
  machinery: "bg-[hsl(251.4_26.3%_68.6%)]",
  peptide: "bg-[hsl(43.3_59.2%_79.8%)]",
  intron: "bg-[repeating-linear-gradient(90deg,hsl(267.9_33.7%_66.3%)_0_4px,transparent_4px_7px)]",
  trna: "bg-[hsl(132.7_18%_64.1%)]",
}
