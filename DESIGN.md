# Design System: EgressProof

Generated with the Google Stitch taste-design skill methodology, anti-generic premium standards. Stitch MCP generation was not used because no Stitch API key is configured, this file is the source of truth applied directly in code.

## 1. Visual Theme and Atmosphere

Cockpit dense, offset asymmetric, fluid CSS motion. A security operator console, not a marketing landing page. Density 8, variance 7, motion 5. The interface reads like an instrument panel for one job: prove traffic went through the mixnet and prove the data that came back can be trusted. Whitespace is deliberate, hierarchy comes from scale contrast and rules, never from decorative cards.

## 2. Color Palette and Roles

- Off-Black Canvas (#0A0A0B) primary background, never pure black.
- Zinc Panel (#131316) raised surfaces and the terminal.
- Charcoal Line (#26262B) structural borders and dividers.
- Bone Text (#EDEDEA) primary text.
- Muted Zinc (#8E8E96) secondary text and metadata.
- Signal Amber (#D9A404) the single accent, saturation held below neon, used for primary action, live state, and focus.
- Pass Green (#3FA46A) and Fail Red (#C4453C) are semantic status colors only, never decoration.

## 3. Typography Rules

- Display: Outfit, track-tight, weight-driven hierarchy, controlled scale.
- Body: Outfit, relaxed leading, maximum 65 characters per line.
- Mono: JetBrains Mono for every number, hash, address, latency, and log line. Density above 7 means numbers are always mono.
- Banned: Inter, generic serifs, gradient headline text.

## 4. Component Stylings

- Buttons: flat, squared with small radius, tactile translate on active, no outer glow. One primary amber action per zone, ghost actions are text with a rule.
- Sections: border-top dividers and negative space instead of equal cards. Elevation only for the terminal panel.
- Inputs: label above, mono value, amber focus ring, error below.
- Status: small square indicator plus mono label, pulse only on live tunnel state.
- Log: terminal panel, mono, timestamped lines, no fake metrics.

## 5. Layout Principles

Asymmetric split hero, headline left, live instrument right. No centered hero, no three equal cards. CSS grid, max width 1400px, single column collapse below 768px, no horizontal scroll, touch targets at least 44px, full-height areas use dynamic viewport units.

## 6. Motion and Interaction

Spring-feel transitions on transform and opacity only. Staggered reveal on load. Perpetual micro-motion limited to the live status pulse. No linear easing, no animated layout properties.

## 7. Anti-Patterns Banned

No emojis, no Inter, no pure black, no neon glow, no purple or blue AI gradient, no equal card rows, no fabricated metrics or statistics, no AI copywriting cliches, no filler scroll text, no overlapping elements, no generic placeholder names.
