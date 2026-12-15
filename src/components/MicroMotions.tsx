import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, RotateCcw, X } from 'lucide-react';
import { cn } from '../lib/utils';

/* -------------------------------------------------------------------------- */
/* 4. Spring Toggle Switch                                                     */
/* -------------------------------------------------------------------------- */
interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
  size?: 'sm' | 'md';
  tone?: 'crimson' | 'emerald';
  className?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  size = 'md',
  className,
}: ToggleSwitchProps) {
  const trackSize = size === 'sm' ? 'w-9 h-5' : 'w-11 h-6';
  const thumbSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4.5 w-4.5';
  const thumbTranslate =
    size === 'sm'
      ? checked
        ? 'translate-x-4'
        : 'translate-x-0.5'
      : checked
        ? 'translate-x-[22px]'
        : 'translate-x-[3px]';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex shrink-0 items-center rounded-full border transition-all duration-200 hover:scale-[1.03] active:scale-[0.95] cursor-pointer focus-visible:outline-none disabled:opacity-50 disabled:cursor-not-allowed',
        trackSize,
        checked
          ? 'bg-emerald-600 border-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-500/40'
          : 'bg-red-600 border-red-700 focus-visible:ring-2 focus-visible:ring-red-500/40',
        className
      )}
    >
      <span
        className={cn(
          'pointer-events-none inline-block rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.32)] transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]',
          thumbSize,
          thumbTranslate
        )}
      />
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Copy Link / Reference Button (Morphs cleanly to Check with zero text)    */
/* -------------------------------------------------------------------------- */
interface CopyActionButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  title?: string;
  className?: string;
  iconOnly?: boolean;
}

export function CopyActionButton({
  value,
  label = 'Copy Link',
  copiedLabel = 'Copied',
  title = 'Copy link',
  className,
  iconOnly = false,
}: CopyActionButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const area = document.createElement('textarea');
        area.value = value;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
    } catch {
      // Ignore clipboard failure
    }
  };

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? copiedLabel : title}
      aria-label={copied ? copiedLabel : title}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg border transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.97] cursor-pointer',
        copied
          ? 'bg-emerald-50 border-emerald-300 text-emerald-700 animate-micro-pop shadow-sm'
          : 'bg-white/85 backdrop-blur-md border-primary/20 text-on-surface hover:border-primary/40 hover:text-primary',
        iconOnly ? 'h-8 w-8 p-0' : 'px-2.5 py-1.5 text-xs font-bold',
        className
      )}
    >
      {copied ? (
        <Check size={14} className="shrink-0 text-emerald-600 animate-check-draw" />
      ) : (
        <Copy size={14} className="shrink-0" />
      )}
      {!iconOnly && <span>{copied ? copiedLabel : label}</span>}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Liquid Upload / Transfer Progress Bar                                    */
/* -------------------------------------------------------------------------- */
interface LiquidProgressBarProps {
  progress: number;
  status?: 'active' | 'done' | 'error';
  compact?: boolean;
  className?: string;
}

export function LiquidProgressBar({
  progress,
  status = 'active',
  compact = false,
  className,
}: LiquidProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, progress));

  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn(
        'relative w-full overflow-hidden rounded-full border backdrop-blur-sm',
        compact ? 'h-1.5' : 'h-2.5',
        status === 'error'
          ? 'bg-red-100 border-red-300'
          : status === 'done'
            ? 'bg-emerald-100 border-emerald-300'
            : 'bg-primary/10 border-primary/20',
        className
      )}
    >
      <div
        style={{ transform: `scaleX(${clamped / 100})` }}
        className={cn(
          'h-full w-full origin-left rounded-full transition-transform duration-200 ease-out',
          status === 'error'
            ? 'bg-red-600'
            : status === 'done'
              ? 'bg-emerald-600'
              : 'liquid-pill-fill'
        )}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Download Progress Button (animated downward sweep -> Check pop)          */
/* -------------------------------------------------------------------------- */
interface DownloadProgressButtonProps {
  onDownload: () => Promise<void> | void;
  label?: string;
  icon?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
}

export function DownloadProgressButton({
  onDownload,
  label,
  icon,
  className,
  disabled = false,
  title,
}: DownloadProgressButtonProps) {
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'done'>('idle');

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (phase === 'downloading' || disabled) return;
    setPhase('downloading');
    try {
      await Promise.resolve(onDownload());
      setPhase('done');
      window.setTimeout(() => setPhase('idle'), 1400);
    } catch {
      setPhase('idle');
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || phase === 'downloading'}
      title={title}
      className={cn(
        'relative overflow-hidden inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 leading-normal transition-all duration-200 cursor-pointer disabled:opacity-60',
        phase === 'downloading' && 'btn-whole-downloading !opacity-100',
        phase === 'done' && '!text-emerald-700 !border-emerald-300 !bg-emerald-50 animate-micro-pop',
        className
      )}
    >
      <span className="relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap">
        {phase === 'done' ? (
          <Check size={14} className="text-emerald-600 animate-check-draw shrink-0" />
        ) : (
          icon || (
            <Download
              size={14}
              className={cn('shrink-0', phase === 'downloading' && 'animate-bounce-subtle')}
            />
          )
        )}
        {label && <span>{label}</span>}
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Animated Notification Badge                                              */
/* -------------------------------------------------------------------------- */
export function MotionBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      key={count}
      className={cn(
        'inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-black tabular-nums animate-badge-pop',
        className
      )}
    >
      {count}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* 8. Delete + Undo Floating Frosted-Glass Toast                               */
/* -------------------------------------------------------------------------- */
interface UndoToastBannerProps {
  visible: boolean;
  label: string;
  onUndo: () => void;
  onDismiss: () => void;
  durationMs?: number;
}

export function UndoToastBanner({
  visible,
  label,
  onUndo,
  onDismiss,
  durationMs = 5000,
}: UndoToastBannerProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6 right-3 sm:right-6 z-[110] max-w-sm w-[calc(100vw-1.5rem)] sm:w-auto glass-surface border border-primary/25 rounded-xl shadow-[0_14px_34px_-10px_rgba(17,24,39,0.28)] overflow-hidden animate-in slide-in-from-bottom-4 duration-200"
    >
      <div className="px-4 py-3 flex items-center gap-3">
        <span className="h-2.5 w-2.5 rounded-full bg-primary shrink-0" aria-hidden="true" />
        <span className="text-xs font-bold text-on-surface flex-1 truncate">{label}</span>
        <button
          type="button"
          onClick={onUndo}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-white text-xs font-bold shrink-0 cursor-pointer"
        >
          <RotateCcw size={12} />
          Undo
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="p-1 text-on-surface-variant hover:text-on-surface rounded-md shrink-0 cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>
      <div className="h-1 w-full bg-primary/10">
        <div
          className="h-full bg-primary origin-left animate-undo-drain"
          style={{ animationDuration: `${durationMs}ms` }}
        />
      </div>
    </div>
  );
}
