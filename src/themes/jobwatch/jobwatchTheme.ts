// JobWatch's theme: Astryx neutral (Lucide icons) with a teal accent, a cool
// neutral and IBM Plex Sans (loaded by next/font in src/app/layout.tsx under
// the --font-plex-sans and --font-plex-mono variables).
import {defineTheme} from '@astryxdesign/core/theme';
import {themePalette} from '@astryxdesign/core/palette';
import {neutralTheme} from '@astryxdesign/theme-neutral';

export const jobwatchTheme = defineTheme({
  name: 'jobwatch',
  extends: neutralTheme,
  palette: themePalette({
    accent: '#0f766e',
    neutral: '#64748b',
    vibrancy: 50,
    recipe: 'astryx-oklch-v2',
  }),
  typography: {
    scale: {base: 14, ratio: 1.2},
    body: {family: 'var(--font-plex-sans)', fallbacks: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif'},
    heading: {family: 'var(--font-plex-sans)', fallbacks: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif'},
    code: {family: 'var(--font-plex-mono)', fallbacks: 'ui-monospace, "SF Mono", Menlo, monospace'},
  },
});
