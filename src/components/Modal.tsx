import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { cn } from '../lib/utils';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
  icon?: React.ReactNode;
}

export function Modal({ 
  isOpen, 
  onClose, 
  title, 
  children, 
  maxWidth = 'max-w-2xl',
  icon
}: ModalProps) {
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleEscape);
    }
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-1.5 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-4 overscroll-contain">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-neutral-950/45 backdrop-blur-[3px] animate-in fade-in duration-200"
        onClick={onClose}
      />
      
      {/* Modal Content */}
      <div className={cn(
        "relative neu-surface rounded-xl sm:rounded-2xl border border-primary/20 w-full min-w-0 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[92dvh] sm:max-h-[90dvh]",
        maxWidth
      )}>
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-primary-container flex justify-between items-center gap-3 bg-gradient-to-r from-[#C0171A] to-[#98000b] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {icon && (
              <div className="p-2 bg-white/15 text-white border border-white/25 rounded-lg shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] shrink-0">
                {icon}
              </div>
            )}
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-white leading-snug break-words">{title}</h2>
          </div>
          <button 
            onClick={onClose} 
            className="p-1.5 sm:p-2 hover:bg-white/15 rounded-lg transition-colors text-white/85 hover:text-white shrink-0"
            aria-label="Close modal"
          >
            <X size={20} className="sm:w-[20px] sm:h-[20px]" />
          </button>
        </div>

        {/* Body */}
        <div className="neu-scope p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:p-6 overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar-light flex-1 min-h-0">
          {children}
        </div>
      </div>
    </div>
  );
}
