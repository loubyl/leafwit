interface LeafLoaderProps {
  size?: number;
  label?: string;
  sublabel?: string;
}

const LEAF_OUTLINE_PATH =
  'M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z';
const LEAF_STEM_PATH = 'M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12';

/**
 * Branded "growing leaf" animated SVG loader.
 * - When `label` is provided: wraps in `role="status" aria-live="polite"` with visible label + optional sublabel.
 * - When `label` is omitted (e.g. 18px inline icon inside an action tile): renders only the `aria-hidden="true"` SVG.
 */
export function LeafLoader({ size = 40, label, sublabel }: LeafLoaderProps) {
  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="leaf-loader-svg"
    >
      <path
        d={LEAF_OUTLINE_PATH}
        pathLength={1}
        stroke="var(--leaf)"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        className="leaf-loader-outline"
      />
      <path
        d={LEAF_STEM_PATH}
        pathLength={1}
        stroke="var(--leaf)"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        className="leaf-loader-stem"
      />
    </svg>
  );

  if (!label) {
    return svg;
  }

  return (
    <div className="leaf-loader-status" role="status" aria-live="polite">
      {svg}
      <p className="leaf-loader-label">{label}</p>
      {sublabel && <p className="leaf-loader-sublabel">{sublabel}</p>}
    </div>
  );
}
