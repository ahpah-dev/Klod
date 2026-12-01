import React from 'react';

export function KlodStarburst({ size = 28, className = '', streaming = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={`${streaming ? 'klod-spin-streaming' : ''} ${className}`}
      aria-hidden="true"
    >
      <g transform="translate(32 32)" stroke="var(--accent-klod)" strokeLinecap="round">
        {/* 12 organic Claude-inspired starburst rays */}
        <line x1="0" y1="-25" x2="0" y2="25" strokeWidth="4.4" />
        <line x1="-25" y1="0" x2="25" y2="0" strokeWidth="4.4" />
        <line x1="-18.5" y1="-18.5" x2="18.5" y2="18.5" strokeWidth="4.2" />
        <line x1="18.5" y1="-18.5" x2="-18.5" y2="18.5" strokeWidth="4.2" />
        <line x1="-9.5" y1="-23" x2="9.5" y2="23" strokeWidth="3.8" />
        <line x1="23" y1="-9.5" x2="-23" y2="9.5" strokeWidth="3.8" />
        <line x1="9.5" y1="-23" x2="-9.5" y2="23" strokeWidth="3.8" />
        <line x1="-23" y1="-9.5" x2="23" y2="9.5" strokeWidth="3.8" />
      </g>
    </svg>
  );
}

export function IncognitoGhostIcon({ size = 17, active = false, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M9 10h.01" />
      <path d="M15 10h.01" />
      <path d="M12 3a8 8 0 0 0-8 8v9l3-2 2.5 2 2.5-2 2.5 2L17 18l3 2v-9a8 8 0 0 0-8-8Z" />
    </svg>
  );
}
