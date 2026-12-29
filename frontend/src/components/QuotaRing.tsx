import React from 'react';
import { formatCountdown } from '../utils/format';

interface QuotaRingProps {
  percent: number;
  color: string;
  secondsLeft: number;
  isRefreshed: boolean;
  size?: number;
  strokeWidth?: number;
  compact?: boolean;
}

export const QuotaRing: React.FC<QuotaRingProps> = ({
  percent,
  color,
  secondsLeft,
  isRefreshed,
  size = 86,
  strokeWidth = 7,
  compact = false,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.12}
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.5s ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          className={`font-mono-num font-bold leading-none ${compact ? 'text-xs' : 'text-[17px]'}`}
          style={{ color: isRefreshed || clamped >= 95 ? '#10B981' : 'var(--text-primary)' }}
        >
          {Math.round(clamped)}%
        </span>
        {!compact && (
          <span
            className="text-[10px] font-mono-num mt-1"
            style={{ color: secondsLeft > 0 ? color : 'var(--text-muted)' }}
          >
            {secondsLeft > 0 ? formatCountdown(secondsLeft) : '已满血'}
          </span>
        )}
      </div>
    </div>
  );
};
