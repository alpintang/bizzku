import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

/**
 * Bizzku brand theme for Astryx components.
 * Extends the neutral theme and re-points its tokens to the Bizzku palette:
 * Bizz Blue #2A3AFF leads, Bizz Yellow #FFE35B is the spark, Midnight #0F0F31
 * carries text, Cloud #F4F4FE is the page ground and Lavender #E4E6FD the
 * quiet surface. Bricolage Grotesque draws headings, DM Sans the body.
 */
export const bizzkuTheme = defineTheme({
  name: 'bizzku',
  extends: neutralTheme,
  typography: {
    scale: { base: 15, ratio: 1.22 },
    body: {
      family: 'DM Sans',
      fallbacks: '"DM Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
    },
    heading: {
      family: 'Bricolage Grotesque',
      fallbacks: '"Bricolage Grotesque", "DM Sans", system-ui, sans-serif',
      weights: { 3: 'bold', 4: 'bold' },
    },
    code: {
      family: 'ui-monospace',
      fallbacks: '"SF Mono", Monaco, Consolas, "Liberation Mono", monospace',
    },
  },
  motion: { fast: 140, medium: 220, slow: 420, ratio: 0.75 },
  tokens: {
    '--color-background-body': ['#F4F4FE', '#0F0F31'],
    '--color-background-surface': ['#FFFFFF', '#16163F'],
    '--color-background-card': ['#FFFFFF', '#16163F'],
    '--color-background-popover': ['#FFFFFF', '#1B1B4A'],
    '--color-background-muted': ['#E4E6FD', '#1D1D4A'],
    '--color-skeleton': ['#E4E6FD', '#222255'],

    '--color-accent': ['#2A3AFF', '#FFE35B'],
    '--color-accent-muted': ['#E4E6FD', '#26265E'],
    '--color-on-accent': ['#FFFFFF', '#0F0F31'],

    '--color-text-primary': ['#0F0F31', '#F4F4FE'],
    '--color-text-secondary': ['#53557A', '#B9BCE0'],
    '--color-text-accent': ['#2A3AFF', '#FFE35B'],
    '--color-text-disabled': ['#8E90B0', '#5A5C86'],
    '--color-on-dark': '#F4F4FE',
    '--color-on-light': '#0F0F31',

    '--color-border': ['#D9DCF8', '#2A2A5C'],
    '--color-border-emphasized': ['#B9BDEB', '#3C3C78'],
    '--color-border-control': ['#9EA2D8', '#565893'],

    '--color-icon-primary': ['#0F0F31', '#F4F4FE'],
    '--color-icon-secondary': ['#53557A', '#B9BCE0'],
    '--color-icon-accent': ['#2A3AFF', '#FFE35B'],

    '--color-error': ['#C22B38', '#FF8A94'],
    '--color-error-muted': ['#FBE4E6', '#3A1A1E'],
    '--color-text-error': ['#C22B38', '#FF8A94'],

    '--color-shadow': ['#0F0F31', '#000000'],
    '--color-tint-hover': ['#2A3AFF', '#FFE35B'],

    '--color-background-yellow': ['#FFF6CC', '#3A3618'],
    '--color-border-yellow': ['#F0D96A', '#6A6030'],
    '--color-text-yellow': ['#6B5A00', '#FFE35B'],
  },
});

export const colorModes = ['light', 'dark'] as const;
