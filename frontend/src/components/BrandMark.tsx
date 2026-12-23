/** The MeshShack mark: a shack whose roof corners are mesh nodes. Drawn as in public/favicon.svg. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="80 123 840 754" aria-hidden="true">
      <path
        d="M500 228 815 478V823H185V478Z"
        fill="#21403e"
        stroke="#4fd1c5"
        strokeWidth="62"
        strokeLinejoin="round"
      />
      <circle cx="500" cy="608" r="118" fill="#8ec4ea" />
      <g fill="#eef2fa">
        <circle cx="500" cy="228" r="82" />
        <circle cx="185" cy="478" r="82" />
        <circle cx="815" cy="478" r="82" />
      </g>
    </svg>
  );
}
