import React from 'react';
import { Calendar, ArrowRight, X } from 'lucide-react';
import { cn } from '../lib/utils';
import { safeFormat, getSystemStartDate } from '../lib/dateUtils';

interface DateInputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  className?: string;
  min?: string;
  max?: string;
  compact?: boolean;
}

export function DateInput({ value, onChange, label, className, min, max, compact = false }: DateInputProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const effectiveMin = min !== undefined ? min : getSystemStartDate();

  const handleDateChange = (val: string) => {
    if (effectiveMin && val && val < effectiveMin) {
      onChange(effectiveMin);
    } else if (max && val && val > max) {
      onChange(max);
    } else {
      onChange(val);
    }
  };

  const openPicker = () => {
    try {
      inputRef.current?.showPicker?.();
    } catch {
      // Native click already opens picker in browsers where showPicker throws
    }
  };

  return (
    <div
      className={cn(
        'relative flex flex-col gap-0.5 w-full min-w-0',
        compact ? 'min-w-[112px]' : 'min-w-[136px] sm:min-w-[148px]',
        className
      )}
    >
      {label && !compact && (
        <label className="text-xs font-semibold text-on-surface-variant px-0.5 select-none">
          {label}
        </label>
      )}
      <div
        className={cn(
          'relative group flex items-center w-full min-w-0',
          compact ? 'h-10 sm:h-9' : 'h-10 sm:h-11'
        )}
        onClick={openPicker}
      >
        <div
          className={cn(
            'flex items-center gap-1.5 neu-inset h-full w-full border border-neutral-200/90 group-hover:border-primary/45 transition-all pointer-events-none min-w-0',
            compact ? 'rounded-full px-3' : 'rounded-lg px-3 gap-2'
          )}
        >
          <Calendar size={14} className="text-primary flex-shrink-0" />
          {label && compact && (
            <span className="text-[11px] font-semibold text-on-surface-variant shrink-0">{label}:</span>
          )}
          <span className="text-xs font-semibold text-on-surface whitespace-nowrap tabular-nums">
            {value ? safeFormat(value, 'dd/MM/yyyy') : 'Select'}
          </span>
        </div>

        {/* Native date input overlay */}
        <input
          ref={inputRef}
          type="date"
          min={effectiveMin}
          max={max}
          value={value}
          onChange={(e) => handleDateChange(e.target.value)}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-20 text-base"
          style={{ appearance: 'none', WebkitAppearance: 'none' }}
        />
      </div>
    </div>
  );
}

interface DateRangeInputProps {
  startDate: string;
  endDate: string;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  min?: string;
  max?: string;
  onClear?: () => void;
  className?: string;
}

export function DateRangeInput({
  startDate,
  endDate,
  onStartChange,
  onEndChange,
  min,
  max,
  onClear,
  className,
}: DateRangeInputProps) {
  const startRef = React.useRef<HTMLInputElement>(null);
  const endRef = React.useRef<HTMLInputElement>(null);
  const effectiveMin = min !== undefined ? min : getSystemStartDate();

  const handleStart = (val: string) => {
    if (!val) {
      onStartChange('');
      return;
    }
    if (effectiveMin && val < effectiveMin) {
      onStartChange(effectiveMin);
    } else if (max && val > max) {
      onStartChange(max);
    } else {
      onStartChange(val);
    }
  };

  const handleEnd = (val: string) => {
    if (!val) {
      onEndChange('');
      return;
    }
    const lowerBound = startDate && (!effectiveMin || startDate > effectiveMin) ? startDate : effectiveMin;
    if (lowerBound && val < lowerBound) {
      onEndChange(lowerBound);
    } else if (max && val > max) {
      onEndChange(max);
    } else {
      onEndChange(val);
    }
  };

  const openStartPicker = () => {
    try {
      startRef.current?.showPicker?.();
    } catch {
      // Native click handles focus
    }
  };

  const openEndPicker = () => {
    try {
      endRef.current?.showPicker?.();
    } catch {
      // Native click handles focus
    }
  };

  const hasClearButton = Boolean(onClear && (startDate || endDate));

  return (
    <div
      role="group"
      aria-label="Date range filter"
      className={cn(
        'inline-flex items-center neu-inset h-10 sm:h-9 rounded-full border border-neutral-200/90 hover:border-primary/45 focus-within:border-primary/65 focus-within:ring-2 focus-within:ring-primary/15 transition-all max-w-full min-w-0 shrink sm:shrink-0',
        className
      )}
    >
      <span className="pl-3 pr-1 text-primary flex items-center shrink-0 pointer-events-none" aria-hidden="true">
        <Calendar size={14} />
      </span>

      <div
        className="relative group flex items-center h-full px-1.5 sm:px-2 hover:bg-white/75 rounded-l-full transition-colors cursor-pointer shrink-0"
        title={startDate ? `From: ${safeFormat(startDate, 'dd/MM/yyyy')}` : 'Select start date'}
        onClick={openStartPicker}
      >
        <span
          className={cn(
            'text-[11.5px] sm:text-xs font-semibold whitespace-nowrap tabular-nums select-none',
            startDate ? 'text-on-surface' : 'text-on-surface-variant'
          )}
        >
          {startDate ? safeFormat(startDate, 'dd/MM/yyyy') : 'Start'}
        </span>
        <input
          ref={startRef}
          type="date"
          aria-label="From date"
          min={effectiveMin}
          max={endDate || max}
          value={startDate}
          onChange={(e) => handleStart(e.target.value)}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-20 text-base"
          style={{ appearance: 'none', WebkitAppearance: 'none' }}
        />
      </div>

      <span className="text-on-surface-variant/65 px-0.5 flex items-center shrink-0 pointer-events-none" aria-hidden="true">
        <ArrowRight size={11} />
      </span>

      <div
        className={cn(
          'relative group flex items-center h-full pl-1.5 sm:pl-2 hover:bg-white/75 transition-colors cursor-pointer shrink-0',
          hasClearButton ? 'pr-1.5 sm:pr-2' : 'pr-3 rounded-r-full'
        )}
        title={endDate ? `To: ${safeFormat(endDate, 'dd/MM/yyyy')}` : 'Select end date'}
        onClick={openEndPicker}
      >
        <span
          className={cn(
            'text-[11.5px] sm:text-xs font-semibold whitespace-nowrap tabular-nums select-none',
            endDate ? 'text-on-surface' : 'text-on-surface-variant'
          )}
        >
          {endDate ? safeFormat(endDate, 'dd/MM/yyyy') : 'End'}
        </span>
        <input
          ref={endRef}
          type="date"
          aria-label="To date"
          min={startDate || effectiveMin}
          max={max}
          value={endDate}
          onChange={(e) => handleEnd(e.target.value)}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-20 text-base"
          style={{ appearance: 'none', WebkitAppearance: 'none' }}
        />
      </div>

      {hasClearButton && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClear?.();
          }}
          aria-label="Clear date range"
          title="Clear dates"
          className="h-full pl-1.5 pr-2.5 border-l border-neutral-200/80 text-on-surface-variant hover:text-primary hover:bg-white/80 rounded-r-full transition-colors flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}
