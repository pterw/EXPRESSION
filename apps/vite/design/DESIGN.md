---
colors:
  primitives:
    expressive:
      intron:
        "100": 268.4 48.7% 92.4%
        "300": 267.8 38.3% 79%
        "500": 267.9 33.7% 66.3%
        "700": 265.1 27.8% 47.3%
        "900": 263.7 34.5% 21.6%
      machinery:
        "100": 252 33.3% 91.2%
        "300": 251.2 32% 80.4%
        "500": 251.4 26.3% 68.6%
        "700": 251 19.5% 49.2%
        "900": 251.1 24.8% 21.4%
      peptide:
        "100": 43.2 64.1% 92.4%
        "300": 44.3 60% 86.3%
        "500": 43.3 59.2% 79.8%
        "700": 42.3 33.6% 58.6%
        "900": 44.2 32.2% 23.1%
      primary:
        "100": 174.2 58.5% 89.6%
        "300": 173.6 58.9% 78%
        "500": 174.4 56.1% 66.1%
        "700": 175 43.6% 43.1%
        "900": 183 55.6% 7.1%
      secondary:
        "100": 39.2 89.1% 89.2%
        "300": 37.9 85.1% 76.3%
        "500": 36.6 83.2% 64.9%
        "700": 36.2 65.2% 43.9%
        "900": 34.1 64.4% 17.6%
      tertiary:
        "100": 190.3 54.7% 89.6%
        "300": 190.9 47.8% 68.4%
        "500": 198.5 41.2% 55.3%
        "700": 199.2 40.2% 38%
        "900": 203.4 47.1% 17.1%
      trna:
        "100": 125.5 23.4% 90.8%
        "300": 127.8 20.7% 78.2%
        "500": 132.7 18% 64.1%
        "700": 133.1 14.4% 43.5%
        "900": 136 16.5% 17.8%
    neutral:
      ink:
        "100": 160 20% 94.1%
        "300": 198.5 17.1% 70.2%
        "500": 203.2 24.4% 24.9%
        "700": 206.4 35.2% 13.9%
        "900": 210 46.7% 5.9%
      surface:
        "100": 205.4 26.5% 19.2%
        "300": 205.4 31.7% 16.1%
        "500": 206.4 35.2% 13.9%
        "700": 210 38.5% 10.2%
        "900": 208.2 43.6% 7.6%
    status:
      danger:
        "100": 4.1 78.4% 92.7%
        "300": 4.6 75.2% 79.4%
        "500": 3.9 70.1% 65.9%
        "700": 3.9 47% 45.1%
        "900": 4.1 52.7% 10.8%
      success:
        "100": 139.1 47.8% 91%
        "300": 140 44.3% 76.1%
        "500": 142.1 40% 58.8%
        "700": 142.5 37.1% 38%
        "900": 142.5 46.2% 10.2%
      warning:
        "100": 40.5 83.3% 90.6%
        "300": 39.2 78.5% 76.3%
        "500": 38.2 77% 60.8%
        "700": 38.1 66.3% 39.6%
        "900": 37.5 76.9% 10.2%
  semantic:
    accent: "{color.neutral.surface.100}"
    accent-foreground: "{color.neutral.ink.100}"
    background: "{color.neutral.ink.900}"
    border: "{color.neutral.ink.500}"
    card: "{color.neutral.surface.700}"
    card-foreground: "{color.neutral.ink.100}"
    destructive: "{color.status.danger.500}"
    destructive-foreground: "{color.status.danger.900}"
    foreground: "{color.neutral.ink.100}"
    input: "{color.neutral.ink.500}"
    muted: "{color.neutral.surface.700}"
    muted-foreground: "{color.neutral.ink.300}"
    popover: "{color.neutral.surface.500}"
    popover-foreground: "{color.neutral.ink.100}"
    primary: "{color.expressive.primary.500}"
    primary-foreground: "{color.expressive.primary.900}"
    ring: "{color.expressive.secondary.500}"
    secondary: "{color.neutral.surface.500}"
    secondary-foreground: "{color.neutral.ink.100}"
    success: "{color.status.success.500}"
    success-foreground: "{color.status.success.900}"
    warning: "{color.status.warning.500}"
    warning-foreground: "{color.status.warning.900}"
description: "Dark matte science-museum exhibit: near-black depth, restrained
  teal UI accent, and molecular semantics in which amber marks RNA, two cool
  blues mark DNA, muted violet marks machinery, and cream-gold marks the
  peptide. The 3D model is the hero; the UI is a quiet instrument."
font:
  ibm-plex-sans:
    cssFamilyName: IBM Plex Sans
    fallback: sans-serif
    source: google
    sourceFamilyId: IBM Plex Sans
  jetbrains-mono:
    cssFamilyName: JetBrains Mono
    fallback: monospace
    source: google
    sourceFamilyId: JetBrains Mono
  space-grotesk:
    cssFamilyName: Space Grotesk
    fallback: sans-serif
    source: google
    sourceFamilyId: Space Grotesk
radii:
  full: 9999px
  lg: 0.625rem
  md: 0.375rem
  none: 0px
  sm: 0.25rem
  xl: 0.875rem
spacing:
  2xl: 3rem
  3xl: 4rem
  lg: 1.5rem
  md: 1rem
  sm: 0.5rem
  xl: 2rem
  xs: 0.25rem
type:
  scale:
    body:
      fontKey: ibm-plex-sans
      fontSize: 1rem
      fontStyle: normal
      letterSpacing: normal
      lineHeight: "1.5"
    caption:
      fontKey: jetbrains-mono
      fontSize: 0.8125rem
      fontStyle: normal
      letterSpacing: 0.01em
      lineHeight: "1.4"
    display:
      fontKey: space-grotesk
      fontSize: 3.5rem
      fontStyle: normal
      letterSpacing: -0.045em
      lineHeight: "1.02"
    heading:
      fontKey: space-grotesk
      fontSize: 1.5rem
      fontStyle: normal
      letterSpacing: -0.025em
      lineHeight: "1.15"
    label:
      fontKey: space-grotesk
      fontSize: 0.9375rem
      fontStyle: normal
      letterSpacing: normal
      lineHeight: "1.3"
  weights:
    body: 400
    caption: 400
    display: 700
    heading: 600
    label: 500
version: 1
---

Dark matte science-museum exhibit: near-black depth, restrained teal UI accent, and molecular semantics in which amber marks RNA, two cool blues mark DNA, muted violet marks machinery, and cream-gold marks the peptide. The 3D model is the hero; the UI is a quiet instrument.
