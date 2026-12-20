import { useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { BRAND_LOGO_PATH } from '../types/news';

interface NewsletterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubscribed?: (email: string, editions: string[]) => Promise<void> | void;
}

const EDITIONS = [
  {
    id: 'morning',
    label: 'The Morning Briefing',
    desc: 'Essential global headlines and market openings every weekday at 06:30.',
  },
  {
    id: 'weekend',
    label: 'Weekend Review',
    desc: 'Long-form reporting, literary criticism, and political essays every Saturday.',
  },
  {
    id: 'markets',
    label: 'Markets & Policy Desk',
    desc: 'Closing bell analysis on sovereign bonds, trade, and central banks.',
  },
];

export function NewsletterModal({ isOpen, onClose, onSubscribed }: NewsletterModalProps) {
  const [email, setEmail] = useState('');
  const [selected, setSelected] = useState<string[]>(['morning']);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleEdition = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@') || !trimmed.includes('.')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (selected.length === 0) {
      setError('Select at least one edition to continue.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await onSubscribed?.(trimmed, selected);
      setSubmittedEmail(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Subscription could not be saved.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setSubmittedEmail(null);
    setEmail('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="subscribe-dialog-title"
      onClick={onClose}
    >
      <div
        className="double-rule-top relative w-full max-w-[520px] bg-white p-6 shadow-xl sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 inline-flex h-9 w-9 cursor-pointer items-center justify-center text-ink-muted transition-colors hover:text-bulletin"
          aria-label="Close subscription dialog"
        >
          <X className="h-5 w-5" />
        </button>

        <img src={BRAND_LOGO_PATH} alt="Daily Bulletin" className="mb-4 h-8 w-auto" />

        {submittedEmail ? (
          <div className="py-4">
            <div className="mb-3 flex items-center gap-2 text-bulletin">
              <CheckCircle2 className="h-5 w-5" />
              <span className="text-sm font-semibold">Subscription Saved</span>
            </div>
            <h2
              id="subscribe-dialog-title"
              className="font-display text-2xl font-bold text-ink"
            >
              Thank you for subscribing.
            </h2>
            <p className="mt-3 font-serif text-sm leading-relaxed text-ink-secondary">
              Your edition preferences have been recorded locally for{' '}
              <strong className="font-sans font-semibold text-ink">{submittedEmail}</strong>.
              Connect your email provider later to begin live dispatch.
            </p>
            <div className="mt-6 flex items-center gap-4">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer bg-bulletin px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark"
              >
                Return to Paper
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="cursor-pointer text-sm font-medium text-ink-muted underline underline-offset-4 hover:text-bulletin"
              >
                Change Email
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <h2
              id="subscribe-dialog-title"
              className="font-display text-2xl font-bold leading-tight text-ink sm:text-[1.75rem]"
            >
              Independent reporting, delivered each morning.
            </h2>
            <p className="mt-2 font-serif text-sm leading-relaxed text-ink-secondary">
              Receive concise news dispatches, front-page headlines, and analysis from our
              correspondents.
            </p>

            <div className="mt-6 divide-y divide-rule border-y border-rule">
              {EDITIONS.map((edition) => {
                const isChecked = selected.includes(edition.id);
                return (
                  <label
                    key={edition.id}
                    className="flex cursor-pointer items-start gap-3 py-3.5"
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleEdition(edition.id)}
                      className="mt-1 h-4 w-4 accent-[#790026]"
                    />
                    <span>
                      <span className="block text-sm font-semibold text-ink">
                        {edition.label}
                      </span>
                      <span className="block text-xs leading-relaxed text-ink-muted">
                        {edition.desc}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="mt-5">
              <label
                htmlFor="subscriber-email"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Email Address
              </label>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  id="subscriber-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="reader@example.com"
                  className="flex-1 border border-rule px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/70 focus:border-bulletin focus:outline-none"
                />
                <button
                  type="submit"
                  className="shrink-0 cursor-pointer whitespace-nowrap bg-bulletin px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark"
                >
                  Confirm
                </button>
              </div>
              {error && (
                <p className="mt-2 text-xs font-medium text-bulletin" role="alert">
                  {error}
                </p>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
