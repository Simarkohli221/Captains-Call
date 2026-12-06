export function BrandMark() {
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <rect width="32" height="32" rx="7" className="fill-surface-800" />
        <circle cx="16" cy="16" r="9" fill="none" className="stroke-pitch-400" strokeWidth="2.5" />
        <path
          d="M10.5 12.5c3.2 1.9 7.8 1.9 11 0M10.5 19.5c3.2-1.9 7.8-1.9 11 0"
          fill="none"
          className="stroke-pitch-400"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="1.5 2"
        />
      </svg>
      <span className="font-display text-xl font-bold tracking-wide uppercase">
        Captain&rsquo;s <span className="text-pitch-400">Call</span>
      </span>
    </div>
  );
}
