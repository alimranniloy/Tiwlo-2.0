import { useState } from 'react';
import { Newspaper } from 'lucide-react';

interface EditorialImageProps {
  src?: string;
  alt: string;
  aspectClass?: string;
  caption?: string;
  figureNumber?: string;
  credit?: string;
  priority?: boolean;
  className?: string;
}

export function EditorialImage({
  src,
  alt,
  aspectClass = 'aspect-[4/3]',
  caption,
  figureNumber,
  credit,
  priority = false,
  className = '',
}: EditorialImageProps) {
  const [hasError, setHasError] = useState(false);

  return (
    <figure className={`m-0 ${className}`}>
      <div
        className={`relative w-full overflow-hidden bg-paper-soft border border-rule ${aspectClass}`}
      >
        {src && !hasError ? (
          <img
            src={src}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            referrerPolicy="no-referrer"
            onError={() => setHasError(true)}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-paper-soft via-white to-bulletin-tint px-6 text-center">
            <Newspaper className="mb-2 h-7 w-7 text-bulletin/60" strokeWidth={1.5} />
            <span className="font-display text-sm italic text-ink-muted line-clamp-2">{alt}</span>
          </div>
        )}
      </div>

      {(caption || credit) && (
        <figcaption className="mt-2 flex flex-col gap-0.5 border-b border-rule/70 pb-2 text-xs leading-relaxed text-ink-muted sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
          <span className="font-serif italic">
            {figureNumber && (
              <strong className="mr-1.5 font-sans text-[11px] font-semibold not-italic tracking-wide text-bulletin">
                {figureNumber}
              </strong>
            )}
            {caption}
          </span>
          {credit && (
            <span className="shrink-0 font-sans text-[11px] tracking-wide text-ink-muted/80">
              {credit}
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
