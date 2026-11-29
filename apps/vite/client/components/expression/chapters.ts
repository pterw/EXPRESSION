export type SwatchKind =
  | "dna"
  | "dnaAlt"
  | "rna"
  | "machinery"
  | "peptide"
  | "intron"
  | "trna"
  | "receptor"
  | "u1"
  | "u2"
  | "factor"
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
  /** Stage metadata per view mode (a, b) when the chapter has views; overrides stageView. */
  stageViews?: [string, string]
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
    takeaway: "Instructions stay in the nucleus. Proteins are built outside it.",
    flow: ["dna"],
    location: "Animal cell",
    stageView: "cutaway view",
    stageViews: ["cutaway view", "translucent membrane · organelles still cut away"],
    scale: "Cell scale · µm · illustrative",
    copy: "Your DNA holds the instructions for making proteins, but it never leaves the nucleus. Instead, the cell makes a temporary copy of a gene, a messenger RNA, and sends it out to a ribosome, which reads it and builds the protein. Follow one message on that journey.",
    note: "Select any structure to learn what it does. Sizes are exaggerated so small parts stay visible.",
    duration: 16,
    views: ["Cutaway", "Translucent"],
    hotspots: [
      {
        id: "cell.nucleus",
        name: "Nucleus",
        description:
          "The cell's control centre. It stores almost all of the DNA and is where genes are copied into RNA. Keeping DNA here protects it from damage in the busy cytoplasm.",
        defaultLabel: true,
        primary: true,
        cta: { chapter: 1, label: "Explore transcription" },
      },
      {
        id: "cell.ribosome",
        name: "Ribosome",
        description:
          "A molecular machine that reads messenger RNA and links amino acids into a protein chain. Free ribosomes make proteins that stay in the cytoplasm; ribosomes on the rough ER make proteins for membranes or for export.",
        defaultLabel: true,
        primary: true,
        cta: { chapter: 4, label: "Explore translation" },
      },
      {
        id: "cell.membrane",
        name: "Cell membrane",
        description:
          "A thin, flexible double layer of lipids around the cell. Proteins embedded in it act as gates and pumps, deciding what enters and leaves. Here part of it is cut away so you can see inside.",
        defaultLabel: true,
        primary: true,
      },
      {
        id: "cell.mitochondria",
        name: "Mitochondrion",
        description:
          "The cell's power station. It turns sugars and oxygen into ATP, the energy that drives processes such as protein building. The folded inner membrane (cristae) gives these reactions more surface area.",
        primary: true,
      },
      {
        id: "cell.er",
        name: "Rough ER",
        description:
          "Parallel stacks of flattened, interconnected membrane sacs (cisternae) right beside the nucleus. The innermost sac continues directly from the outer nuclear membrane, and the stack wraps part of the nucleus rather than enclosing it. Ribosomes stud the outer faces, giving the 'rough' look, and feed new proteins straight inside to be folded and checked.",
        primary: true,
      },
      {
        id: "cell.ser",
        name: "Smooth ER",
        description:
          "A network of branching tubes that continues on from the rough ER but has no ribosomes. It makes lipids for the cell's membranes, stores calcium and helps break down some toxins.",
        primary: true,
      },
      {
        id: "cell.golgi",
        name: "Golgi apparatus",
        description:
          "The cell's sorting and shipping centre. Proteins arriving from the ER are modified here, for example by adding sugar groups, then packed into vesicles addressed to their destination.",
        primary: true,
      },
      {
        id: "cell.nucleolus",
        name: "Nucleolus",
        description:
          "A dense region inside the nucleus with no membrane of its own. It makes ribosomal RNA and assembles the two parts of each ribosome, which are then exported through nuclear pores.",
      },
      {
        id: "cell.chromatin",
        name: "Chromatin",
        description:
          "DNA wrapped around proteins called histones, like thread on spools. Tight packing fits about two metres of DNA into the nucleus; loosening it lets the cell read the genes it needs.",
      },
      {
        id: "cell.envelope",
        name: "Nuclear envelope",
        description:
          "Two membranes surround the nucleus, with a narrow space between them. The outer membrane is continuous with the rough ER. The two membranes fuse wherever there is a nuclear pore.",
      },
      {
        id: "cell.pore",
        name: "Nuclear pore",
        description:
          "An opening where the nuclear envelope's two membranes curve towards each other and fuse, lined by a large protein ring. Thousands of them stud the nucleus. Small molecules pass freely, but large ones such as messenger RNA need escort proteins to get through.",
        cta: { chapter: 3, label: "Explore nuclear export" },
      },
      {
        id: "cell.vesicle",
        name: "Vesicle",
        description:
          "A small bubble of membrane, much larger than a ribosome, with cargo inside. Vesicles bud off the ER and the Golgi and carry newly made proteins along the route to the cell surface, where some fuse with the membrane to release their contents.",
      },
      {
        id: "cell.lysosome",
        name: "Lysosome",
        description:
          "A small sac filled with digestive enzymes. It breaks down worn-out organelles, unneeded proteins and material taken in from outside so the parts can be reused.",
      },
      {
        id: "cell.peroxisome",
        name: "Peroxisome",
        description:
          "A small oxidative sac with a dense crystalline enzyme core. It breaks down fatty acids and neutralises reactive peroxides. Unlike lysosomal enzymes from the rough ER, its proteins are built on free ribosomes and imported directly.",
      },
      {
        id: "cell.centrosome",
        name: "Centrosome",
        description:
          "Two centrioles at right angles, each a short cylinder of nine microtubule triplets. The centrosome organises the microtubules and helps pull chromosomes apart when the cell divides.",
      },
      {
        id: "cell.cytoplasm",
        name: "Cytoplasm",
        description:
          "Everything inside the cell membrane but outside the nucleus: a crowded gel of water, proteins and organelles. Translation, the final step of making a protein, happens here.",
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
    takeaway: "The gene is copied into RNA. The DNA itself is unchanged.",
    flow: ["dna", "rna"],
    location: "Nucleus",
    stageView: "molecular view",
    stageViews: ["molecular view", "molecular view · clamp see-through"],
    scale: "Schematic · nm",
    copy: "First, RNA polymerase engages the start of a gene. It then unzips a short stretch of the double helix and moves along one strand, the template, adding RNA letters that pair with each DNA base. Behind it, the DNA zips back together. Early on, a protective 5′ cap is added to the RNA's front end. At the end of the gene the RNA is cut free, and the polymerase soon lets go of the DNA.",
    note: "Base pairing: A pairs with T and G with C in DNA. In the RNA copy, U takes the place of T. The copy already contains the exon · intron · exon pattern you will see spliced next. Shown in simplified order and scale.",
    duration: 26,
    views: ["Overview", "Reveal"],
    hotspots: [
      {
        id: "tx.pol",
        name: "RNA polymerase",
        description:
          "The enzyme that copies a gene. It clamps onto the DNA, opens a bubble about 14 base pairs long, reads the template strand and joins matching RNA nucleotides into a chain. Reveal makes its front clamp see-through so you can watch the active site.",
        defaultLabel: true,
      },
      {
        id: "tx.dna",
        name: "DNA",
        description:
          "Two strands twisted into a double helix. Each rung is a base pair held together by weak bonds: A with T, G with C. Those weak bonds let the polymerase open the helix briefly and let it close again afterwards.",
        defaultLabel: true,
      },
      {
        id: "tx.rna",
        name: "RNA",
        description:
          "The new single-stranded copy. Each letter is chosen by pairing with the template strand, so the RNA matches the gene's other strand, except that it uses U instead of T. It peels away from the DNA as it grows, and is cut free and released at the end of the gene.",
        defaultLabel: true,
      },
      {
        id: "tx.cap",
        name: "5′ cap",
        description:
          "A specially linked G nucleotide added by capping enzymes as soon as the RNA's front (5′) end leaves the polymerase. It protects the message and later helps it leave the nucleus and be read by ribosomes.",
        defaultLabel: true,
      },
    ],
    legend: [
      { label: "DNA", kind: "dna" },
      { label: "RNA exon", kind: "rna" },
      { label: "RNA intron", kind: "intron", dashed: true },
      { label: "Polymerase", kind: "machinery" },
    ],
  },
  {
    id: "processing",
    number: "03",
    name: "RNA processing",
    subtitle: "Prepare the message",
    headline: "Refine the message.",
    takeaway: "Splicing cuts out the introns, leaving one continuous message.",
    flow: ["rna"],
    location: "Nucleus",
    stageView: "RNA view",
    scale: "Schematic · nm",
    copy: "The first RNA copy contains extra stretches, called introns, between the useful parts, called exons. A machine called the spliceosome finds short signal sequences at each end of an intron, cuts the intron out as a loop, and joins the exons together. A poly(A) tail is added to the 3′ end, and adaptor proteins load export receptors, ready for the trip out of the nucleus.",
    note: "Splicing takes two cuts. Cut 1 frees the intron's start and ties it to a branch point, forming a loop called a lariat. Cut 2 frees the intron's end as the exons are joined. The cap was added during transcription. In cells these steps overlap; they are shown one after another for clarity.",
    duration: 30,
    hotspots: [
      {
        id: "pr.exon",
        name: "Exon",
        description:
          "The sections that are kept. After splicing they are joined end to end into one continuous coding message. Some genes can join their exons in different combinations to make related proteins.",
        defaultLabel: true,
      },
      {
        id: "pr.spliceosome",
        name: "Spliceosome",
        description:
          "A large machine built from small RNAs and many proteins. Its U1 part (indigo) recognises the 5′ splice site, its U2 part (green) the branch point. Once assembled, it carries out both cuts and joins the exons. Shown here in simplified form.",
        defaultLabel: true,
      },
      {
        id: "pr.u1",
        name: "U1 snRNP",
        description:
          "The first spliceosome part to arrive. Its small RNA pairs with the GU at the intron's start, marking exactly where the first cut will be made.",
        defaultLabel: true,
      },
      {
        id: "pr.u2",
        name: "U2 snRNP",
        description:
          "Binds the branch-point A near the intron's end and holds it out, so that A can attack the 5′ splice site and close the intron into a loop.",
        defaultLabel: true,
      },
      {
        id: "pr.intron",
        name: "Intron",
        description:
          "A stretch removed from the message. It starts with GU, ends with AG and has a branch-point A near its end. After the first cut it forms a loop (a lariat). Once released, it is broken down and recycled.",
        defaultLabel: true,
      },
      {
        id: "pr.mature",
        name: "Mature mRNA",
        description:
          "The finished message. A 5′ cap at the front and a poly(A) tail of many A letters at the back protect it from being broken down and help it leave the nucleus and be read by ribosomes.",
        defaultLabel: true,
      },
      {
        id: "pr.cap",
        name: "5′ cap",
        description:
          "Added during transcription, as soon as the front end of the RNA emerged from the polymerase. It protects the message and is later recognised during export and translation.",
        defaultLabel: true,
      },
      {
        id: "pr.tail",
        name: "Poly(A) tail",
        description:
          "A run of A letters added to the 3′ end after the RNA has been cut free. Real tails are often around 200 letters long; a short tail is shown here.",
        defaultLabel: true,
      },
      {
        id: "pr.pap",
        name: "Poly(A) polymerase",
        description:
          "An enzyme that adds A letters one at a time to the 3′ end. Unlike RNA polymerase, it needs no template.",
        defaultLabel: true,
      },
      {
        id: "pr.adaptor",
        name: "Export adaptor",
        description:
          "Adaptor proteins (for example the TREX complex) are loaded onto the processed message and recruit the export receptor. Shown here as small grey-rose proteins.",
        defaultLabel: true,
      },
      {
        id: "pr.receptor",
        name: "Export receptor",
        description:
          "Escort proteins (in humans NXF1–NXT1) recruited by the adaptors once processing is well under way. They mark the message as ready to leave and carry it through a nuclear pore in the next step.",
        defaultLabel: true,
      },
    ],
    extraLabels: [
      { id: "pr.site5", text: "5′ splice site · GU", priority: -0.3 },
      { id: "pr.branch", text: "Branch point · A", priority: -0.2 },
      { id: "pr.site3", text: "3′ splice site · AG", priority: -0.1 },
    ],
    legend: [
      { label: "Exon", kind: "rna" },
      { label: "Intron", kind: "intron", dashed: true },
      { label: "Spliceosome", kind: "machinery" },
      { label: "U1", kind: "u1" },
      { label: "U2", kind: "u2" },
      { label: "Export receptor", kind: "receptor" },
    ],
  },
  {
    id: "export",
    number: "04",
    name: "Nuclear export",
    subtitle: "Carry it outside",
    headline: "A message in motion.",
    takeaway: "The message leaves the nucleus. The DNA stays inside.",
    flow: ["rna"],
    location: "Nuclear envelope",
    stageView: "pore cross-section",
    scale: "Pore ≈ 100 nm · approximate",
    copy: "The mature mRNA cannot cross the nuclear envelope on its own. Export receptor proteins bind it and carry it through a nuclear pore, 5′ cap first. On the cytoplasmic side, the receptors let go and the message is free to meet a ribosome.",
    note: "The pore's channel is filled with a loose mesh of flexible protein strands. It blocks large molecules unless they carry an export or import receptor.",
    duration: 16,
    hotspots: [
      {
        id: "ex.pore",
        name: "Nuclear pore",
        description:
          "One of the largest structures in the cell, built from about 30 kinds of protein in eight-fold symmetry. Rings anchor it in both membranes, filaments reach into the cytoplasm, and a basket hangs on the nuclear side.",
        defaultLabel: true,
      },
      {
        id: "ex.mrna",
        name: "mRNA",
        description:
          "The processed message travels with proteins attached to it. It enters the basket, slips through the central channel cap-first and emerges into the cytoplasm ready to be translated.",
        defaultLabel: true,
      },
      {
        id: "ex.envelope",
        name: "Nuclear envelope",
        description:
          "The cut face shows two separate membranes with a narrow space between them. Each membrane is a lipid bilayer (two rows of phospholipids, too fine to draw at this scale). At each pore the membranes curve towards each other and fuse into a single smooth wall.",
        defaultLabel: true,
      },
      {
        id: "ex.adaptor",
        name: "Export adaptor",
        description:
          "Adaptor proteins (such as the TREX complex) loaded during RNA processing stay bound to the message and link it to the rose export receptors as the mRNP travels through the pore, then release on the cytoplasmic side during remodelling.",
        defaultLabel: false,
      },
      {
        id: "ex.receptor",
        name: "Export receptor",
        description:
          "A carrier protein (rose) docked onto its export adaptor at the end of processing that now slides the mRNP through the pore's mesh. On the cytoplasmic side the RNA is remodelled and both receptor and adaptor release to return to the nucleus.",
        defaultLabel: true,
      },
    ],
    extraLabels: [
      { id: "ex.cyto", text: "Cytoplasm · filaments", priority: 0.5 },
      { id: "ex.nuc", text: "Nucleus · basket", priority: 0.6 },
      { id: "ex.cap", text: "5′ cap", priority: 0.7 },
    ],
    legend: [
      { label: "mRNA", kind: "rna" },
      { label: "Pore proteins", kind: "machinery" },
      { label: "Export receptor", kind: "receptor" },
    ],
  },
  {
    id: "translation",
    number: "05",
    name: "Translation",
    subtitle: "Build a protein",
    headline: "Building a protein.",
    takeaway: "Each sense codon adds one amino acid; a stop codon adds none and ends the chain.",
    flow: ["rna", "protein"],
    location: "Cytoplasm",
    stageView: "molecular view",
    stageViews: ["molecular view · coding region", "molecular view · front see-through"],
    scale: "Schematic · nm · coding region magnified",
    copy: "A small ribosomal subunit, already carrying an initiator tRNA with methionine, binds the mRNA at its 5′ cap and scans along it to the AUG start codon, where the large subunit locks on. The ribosome then reads the message three letters at a time: each codon is matched by a transfer RNA carrying one amino acid, which is linked to the chain before the ribosome moves one codon along. At the stop codon a release factor frees the chain, and the two subunits separate, letting go of the last tRNA and the message.",
    note: "Sites in the ribosome: A accepts the incoming tRNA, P holds the growing chain and E is where the empty tRNA exits. Reveal makes the front of the large subunit see-through. This is a close-up of the same message: its 5′ cap leads on the left and its poly(A) tail trails off to the right.",
    duration: 40,
    views: ["Overview", "Reveal"],
    hotspots: [
      {
        id: "tl.ribosome",
        name: "Ribosome",
        description:
          "Two subunits made of RNA and protein. The small one holds the mRNA and checks codon matches; the large one joins amino acids together. The chain leaves through a tunnel in the large subunit.",
        defaultLabel: true,
      },
      {
        id: "tl.trna",
        name: "tRNA",
        description:
          "An L-shaped adapter. One end has three letters (the anticodon) that pair with a codon; the other end carries the matching amino acid. After handing it over, the empty tRNA leaves and is reloaded.",
        defaultLabel: true,
      },
      {
        id: "tl.mrna",
        name: "mRNA",
        description:
          "The message is read from its 5′ end towards its 3′ end, starting at the AUG start codon. When a stop codon such as UAA reaches the A site, a release factor binds and the finished chain is set free.",
        defaultLabel: true,
      },
    ],
    extraLabels: [
      { id: "tl.peptide", text: "Polypeptide chain", priority: 1.5 },
      { id: "tl.factor", text: "Release factor", priority: 1.6 },
      { id: "tl.cap", text: "5′ cap", priority: 1.7 },
    ],
    legend: [
      { label: "mRNA", kind: "rna" },
      { label: "tRNA", kind: "trna" },
      { label: "Amino acids", kind: "peptide" },
      { label: "Release factor", kind: "factor" },
    ],
  },
]

export const END_COPY =
  "The released chain folds into a precise 3D shape, often with help from other proteins, and may be modified further. Its shape determines its job, whether as an enzyme, a signal or a structural part of the cell."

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
