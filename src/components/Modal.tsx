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
        className="absolute inset-0 bg-on-surface/40 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      />
      
      {/* Modal Content */}
      <div className={cn(
        "relative bg-white rounded-2xl sm:rounded-[2rem] w-full min-w-0 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[92dvh] sm:max-h-[90dvh]",
        maxWidth
      )}>
        {/* Header */}
        <div className="px-3.5 py-3 sm:p-6 border-b border-outline-variant/10 flex justify-between items-center gap-2 bg-surface-container-low shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {icon && (
              <div className="p-1.5 sm:p-2 bg-primary/10 text-primary rounded-xl shrink-0">
                {icon}
              </div>
            )}
            <h2 className="text-sm sm:text-xl font-black tracking-tight text-on-surface uppercase leading-snug break-words">{title}</h2>
          </div>
          <button 
            onClick={onClose} 
            className="p-1.5 sm:p-2 hover:bg-surface-container-high rounded-full transition-colors text-on-surface-variant hover:text-on-surface shrink-0"
            aria-label="Close modal"
          >
            <X size={20} className="sm:w-[22px] sm:h-[22px]" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-6 overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar-light flex-1 min-h-0">
          {children}
        </div>
      </div>
    </div>
  );
}
