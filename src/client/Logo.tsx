export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="brand-mark"
    >
      <defs>
        <linearGradient id="atlas-logo-bg" x1="4" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="55%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>
        <linearGradient id="atlas-logo-sheen" x1="18" y1="2" x2="18" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="32" height="32" rx="10" fill="url(#atlas-logo-bg)" />
      <rect
        x="2.6"
        y="2.6"
        width="30.8"
        height="30.8"
        rx="9.4"
        stroke="#ffffff"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      />
      <path
        d="M5 10.5C5 6.9 7.9 4 11.5 4h13C28.1 4 31 6.9 31 10.5v2.5c-8.5 3-17.5 3-26 0v-2.5Z"
        fill="url(#atlas-logo-sheen)"
      />
      <circle cx="18" cy="18" r="10.5" stroke="#ffffff" strokeOpacity="0.24" strokeWidth="1.1" />
      <ellipse cx="18" cy="18" rx="5.2" ry="10.5" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1" />
      <path d="M7.8 18h20.4" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1" />
      <rect x="11.2" y="11.2" width="5.8" height="5.8" rx="1.7" fill="#ffffff" fillOpacity="0.46" />
      <rect x="19" y="11.2" width="5.8" height="5.8" rx="1.7" fill="#ffffff" />
      <rect x="11.2" y="19" width="5.8" height="5.8" rx="1.7" fill="#ffffff" fillOpacity="0.88" />
      <rect x="19" y="19" width="5.8" height="5.8" rx="1.7" fill="#93c5fd" fillOpacity="0.65" />
    </svg>
  );
}
