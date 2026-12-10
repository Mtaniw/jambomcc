import React from 'react';
import { cn } from '../lib/utils';

interface LiquidPillLoaderProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  label?: string;
  inline?: boolean;
  tone?: 'crimson' | 'white';
  className?: string;
}

export function LiquidPillLoader({
  size = 'md',
  label,
  inline = false,
  tone = 'crimson',
  className,
}: LiquidPillLoaderProps) {
  const dimensions = {
    xs: 'h-2.5 w-12',
    sm: 'h-3 w-16',
    md: 'h-3.5 w-28',
    lg: 'h-4 w-44',
  }[size];

  const pillTrackClass =
    tone === 'white'
      ? 'bg-white/25 border-white/45 shadow-[inset_0_1px_2px_rgba(0,0,0,0.2)]'
      : 'bg-primary/[0.08] border-primary/25 shadow-[inset_0_1px_3px_rgba(192,23,26,0.16)]';

  const pillFillClass =
    tone === 'white'
      ? 'liquid-pill-fill-white'
      : 'liquid-pill-fill';

  if (inline) {
    const dotColor = tone === 'white' ? 'bg-white' : 'bg-primary';
    return (
      <span
        role="status"
        aria-label={label || 'Loading'}
        className={cn('liquid-pill-stream inline-flex items-center justify-center gap-2 shrink-0 !w-auto !shadow-none !animate-none', className)}
      >
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          <span className={cn('h-1.5 w-1.5 rounded-full animate-pulse', dotColor)} style={{ animationDelay: '0ms' }} />
          <span className={cn('h-1.5 w-1.5 rounded-full animate-pulse', dotColor)} style={{ animationDelay: '180ms' }} />
          <span className={cn('h-1.5 w-1.5 rounded-full animate-pulse', dotColor)} style={{ animationDelay: '360ms' }} />
        </span>
        {label && <span className="text-xs font-bold tracking-tight">{label}</span>}
      </span>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label || 'Loading'}
      className={cn('flex flex-col items-center justify-center gap-3', className)}
    >
      <div
        className={cn(
          'relative rounded-full border backdrop-blur-md overflow-hidden p-[3px]',
          dimensions,
          pillTrackClass
        )}
      >
        <div
          className={cn(
            'h-full rounded-full liquid-pill-stream',
            pillFillClass
          )}
        />
      </div>
      {label && (
        <p className="text-xs font-semibold text-on-surface-variant tracking-tight">
          {label}
        </p>
      )}
    </div>
  );
}
