import React from 'react';

export function AladdinLogo({ size = 38 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="relative flex shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-gradient-to-br from-[#131722] via-[#1a1625] to-[#0d1917] shadow-lg shadow-amber-500/15"
      aria-hidden="true"
    >
      <svg
        width={size - 10}
        height={size - 10}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="aladdinGold" x1="4" y1="26" x2="26" y2="10" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#d97706" />
            <stop offset="55%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#fde68a" />
          </linearGradient>
          <linearGradient id="aladdinEmerald" x1="16" y1="16" x2="29" y2="4" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#6ee7b7" />
          </linearGradient>
        </defs>

        {/* Base pedestal & precision wing */}
        <path
          d="M5 24.5H19.5C21.2 24.5 22.7 23.4 23.2 21.8L24.5 18H11.5C8.5 18 6.2 19.8 5.2 22.4L5 24.5Z"
          fill="url(#aladdinGold)"
          fillOpacity="0.92"
        />
        <path
          d="M4.5 19.5C3.4 18.2 3.6 16.2 5.1 15.3C6.3 14.6 7.8 15 8.6 16"
          stroke="url(#aladdinGold)"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <path d="M9.5 27H19" stroke="#f59e0b" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.8" />

        {/* Ascending options arbitrage spread spark / breakout vector */}
        <path
          d="M15.5 16L19.5 12L22 14L27.5 6.5"
          stroke="url(#aladdinEmerald)"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M23.5 6.5H27.5V10.5"
          stroke="#6ee7b7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Apex quant diamond star */}
        <path
          d="M13 5L14 7.5L16.5 8.5L14 9.5L13 12L12 9.5L9.5 8.5L12 7.5L13 5Z"
          fill="#fde68a"
        />
      </svg>
    </div>
  );
}
