<h1 align="center">
  <img src="docs/assets/expression-wordmark.svg" alt="EXPRESSION" width="672" />
</h1>

<p align="center"><strong>From gene to protein</strong></p>

<p align="center">
  <a href="LICENSE"><img src="docs/assets/badges/license.svg" alt="License: MIT" /></a>
  <a href="#run-locally"><img src="docs/assets/badges/node.svg" alt="Node.js 22 or later" /></a>
  <a href="#design"><img src="docs/assets/badges/rendering.svg" alt="WebGL with an SVG fallback" /></a>
  <a href=".github/workflows/ci.yml"><img src="docs/assets/badges/checks.svg" alt="CI configuration: typecheck and build" /></a>
</p>

EXPRESSION is an interactive 3D lesson about how a eukaryotic cell reads a protein-coding gene. Follow one illustrative messenger RNA (mRNA) from its first transcription in the nucleus to a ribosome releasing a short chain of amino acids.

The lesson is designed to make the handoffs visible. You can identify a structure, pause at the moment it acts, then scrub backward to see what changed. The same message connects the chapters, so the cap, joined exons, and tail remain recognizable as the view changes scale.

## The journey

| Chapter        | What you explore                                                                      |
| -------------- | ------------------------------------------------------------------------------------- |
| The cell       | Orient yourself in a cutaway cell and trace the route from the nucleus to a ribosome. |
| Transcription  | Watch RNA polymerase copy the gene and release a capped RNA transcript.               |
| RNA processing | See the intron removed, the exons joined, and a poly(A) tail added.                   |
| Nuclear export | Follow the mature message through a nuclear pore into the cytoplasm.                  |
| Translation    | Watch the ribosome read codons, extend the peptide, and release it at the stop codon. |

Choose a chapter or press **Play** to follow the guided tour. Drag to orbit, scroll or pinch to zoom, and select a structure to read its explanation. Use the playhead to revisit a phase or **Focus structure** to move the camera to a visible selection.

The model uses illustrative spatial scales and timings. The example ends with a released peptide. For the underlying biology, see [How do genes direct the production of proteins?](https://medlineplus.gov/genetics/understanding/howgeneswork/makingprotein/) and [How Cells Read the Genome: From DNA to Protein](https://www.ncbi.nlm.nih.gov/books/NBK21050/).

## Design

The interface takes its cues from a science museum exhibit. A dark stage gives the model room, while the nearby context panel explains what you are seeing. Across chapters, cool blues mark DNA, amber marks RNA, muted violet marks molecular machinery, and cream-gold marks the peptide. The wordmark uses the DNA and RNA colors in its crossing X. [Design tokens and visual direction](apps/vite/design/DESIGN.md)

React and TypeScript drive the lesson, and Three.js with React Three Fiber renders its procedural scenes. The scene, event caption, and translation codon strip read the same chapter playhead. That lets the lesson show the same event whether you arrive through playback or by scrubbing.

If WebGL fails or is unavailable, the app switches to an illustrated SVG view. Chapter navigation, playback, captions, and explanations remain available. The camera and ambient effects respect the system's reduced-motion preference.

## Run locally

Use **Node.js 22 or later** and the pnpm version in [`package.json`](package.json). If you manage pnpm with Corepack, run `corepack enable` first.

From the repository root, install and start the app.

```sh
pnpm install --frozen-lockfile
pnpm --filter @vibe/app-vite dev
```

Open the URL printed by Vite. The app runs in the browser and requires no API keys or environment variables.

## Build and verify

Run the app and shared UI typechecks, then build the static site.

```sh
pnpm --filter @vibe/app-vite typecheck
pnpm --filter @vibe/ui exec tsc --noEmit
pnpm --filter @vibe/app-vite build:client
```

Serve the build locally with `pnpm --filter @vibe/app-vite preview`. Add `?xp-fallback=1` to the URL to check the illustrated view.

### Static hosting

Publish `apps/vite/dist/` and configure the host to serve `index.html` for direct app routes. The default build serves from the domain root. To build for a subpath such as `/expression/`, use `pnpm --filter @vibe/app-vite exec vite build --base /expression/`.

On Vercel, use the repository root as the project root. The project configuration defines the workspace install, app build, output directory, and single-page app fallback. [Vercel configuration](vercel.json)

## Contributing

Create a topic branch and follow the repository's [contributor instructions and verification checklist](AGENTS.md). For an interaction or scene change, include the affected chapter, view, and playhead position in the pull request so a reviewer can reproduce it. Record user-visible changes in the [changelog](CHANGELOG.md).

The lesson and scene code live in [`apps/vite/client`](apps/vite/client). The shared UI primitives and TypeScript settings live under [`packages`](packages).

## License

EXPRESSION is released under the [MIT License](LICENSE).
