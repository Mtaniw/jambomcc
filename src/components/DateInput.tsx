import React from 'react';
import { Calendar } from 'lucide-react';
import { cn } from '../lib/utils';
import { safeFormat, getSystemStartDate } from '../lib/dateUtils';

interface DateInputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  className?: string;
  min?: string;
  max?: string;
}

export function DateInput({ value, onChange, label, className, min, max }: DateInputProps) {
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

  return (
    <div className={cn("relative flex flex-col gap-0.5 w-full min-w-[136px] sm:min-w-[148px]", className)}>
      {label && (
        <label className="text-xs font-semibold text-on-surface-variant px-0.5 select-none">
          {label}
        </label>
      )}
      <div 
        className="relative group h-10 sm:h-11 flex items-center w-full min-w-0"
        onClick={() => inputRef.current?.showPicker?.()}
      >
        <div className="flex items-center gap-2 neu-inset px-3 h-full w-full rounded-lg border border-neutral-200/90 group-hover:border-primary/45 transition-all pointer-events-none min-w-0">
          <Calendar size={14} className="text-primary flex-shrink-0" />
          <span className="text-xs font-semibold text-on-surface whitespace-nowrap tabular-nums">
            {value ? safeFormat(value, 'dd/MM/yyyy') : 'Select'}
          </span>
        </div>
        
        {/* The Native Layer: High z-index but invisible, handles the interaction */}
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
