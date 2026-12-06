import React from 'react';

interface CompanyLogoProps {
  className?: string;
  darkBackground?: boolean;
  showWordmark?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}

/**
 * Unmodified official logo asset for ONE AND ONLY DESIGNERS GROUP LTD.
 * Preserves the exact graphic geometry and lettering from the uploaded PNG,
 * adapting contrast cleanly for light vs dark headers, and optionally navigates home.
 */
export const CompanyLogo: React.FC<CompanyLogoProps> = ({
  className = 'h-11 w-auto',
  darkBackground = false,
  showWordmark = false,
  onClick,
  ariaLabel = 'Return to Public Storefront',
}) => {
  const inner = (
    <span className="inline-flex items-center gap-2.5 shrink-0">
      <img
        src="/assets/aistudio/one_and_only_un_modified_logo_15b7814e.png"
        alt="ONE AND ONLY DESIGNERS GROUP LTD Logo"
        className={`${className} object-contain shrink-0 select-none transition-all duration-200 ${
          darkBackground ? 'brightness-0 invert drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]' : ''
        }`}
      />
      {showWordmark && (
        <span className="leading-none text-left">
          <span
            className={`block font-serif italic text-base font-bold tracking-tight ${
              darkBackground ? 'text-white' : 'text-[#062E20]'
            }`}
          >
            One &amp; Only
          </span>
          <span
            className={`mt-0.5 block text-[9px] font-bold tracking-[0.14em] uppercase ${
              darkBackground ? 'text-[#4ADE80]' : 'text-[#062E20]'
            }`}
          >
            DESIGNERS GROUP LTD
          </span>
        </span>
      )}
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        title={ariaLabel}
        className="inline-flex items-center shrink-0 rounded-lg cursor-pointer transition-transform hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
      >
        {inner}
      </button>
    );
  }

  return inner;
};
