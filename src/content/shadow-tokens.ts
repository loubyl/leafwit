export const SHADOW_TOKENS_CSS = `
  :host {
    all: initial;
    color-scheme: light dark;

    --paper: #f2f3f1;
    --surface: #ffffff;
    --surface-sunken: #f1f2f0;
    --surface-hover: #e7e9e6;
    --ink: #161a17;
    --ink-2: #4a514c;
    --ink-3: #5f6661;
    --line: #e5e7e4;
    --line-strong: #808782;
    --leaf: #1d7047;
    --leaf-strong: #14533a;
    --leaf-soft: #e7f3eb;
    --leaf-line: #9fcdb2;
    --on-leaf: #ffffff;
    --mark: #e5f5ad;
    --on-mark: #161a17;
    --cloud: #2b4f8a;
    --cloud-soft: #eaf0fa;
    --cloud-line: #a9bfe6;
    --warn: #6f4c05;
    --warn-soft: #fcf2da;
    --danger: #962a20;
    --danger-soft: #fbeae8;

    --shadow-card: 0 1px 2px rgba(22, 26, 23, 0.04), 0 8px 24px rgba(22, 26, 23, 0.05);
    --shadow-float: 0 6px 18px rgba(22, 26, 23, 0.16), 0 1px 3px rgba(22, 26, 23, 0.1);

    --font-sans: "Instrument Sans Variable", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP",
      system-ui, sans-serif;

    position: fixed;
    inset: 0;
    pointer-events: none;
    font-family: var(--font-sans);
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-color-scheme: dark) {
    :host {
      --paper: #111312;
      --surface: #1a1d1b;
      --surface-sunken: #232724;
      --surface-hover: #2c312d;
      --ink: #eceeec;
      --ink-2: #b9bfba;
      --ink-3: #959c97;
      --line: #2b2f2c;
      --line-strong: #6c746e;
      --leaf: #6fce98;
      --leaf-strong: #a2e3bd;
      --leaf-soft: #1a3326;
      --leaf-line: #3b7357;
      --on-leaf: #08170f;
      --mark: #3b4c12;
      --on-mark: #eef6cf;
      --cloud: #a3c0f2;
      --cloud-soft: #18233a;
      --cloud-line: #47669e;
      --warn: #f0c36a;
      --warn-soft: #2b220e;
      --danger: #f2a097;
      --danger-soft: #331816;

      --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.35);
      --shadow-float: 0 6px 18px rgba(0, 0, 0, 0.55), 0 1px 3px rgba(0, 0, 0, 0.4);
    }
  }
`;

export const LUCIDE_LEAF_14_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"></path><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"></path></svg>`;

export const LUCIDE_CHECK_14_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>`;
