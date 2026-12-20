import { useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';

interface SubscribePageProps {
  siteName: string;
  onSubscribed: (email: string, editions: string[]) => Promise<void>;
  onBack: () => void;
}

const EDITION_OPTIONS = [
  { id: 'morning', label: 'The Morning Bulletin', schedule: 'Daily at 06:30 UTC' },
  { id: 'markets', label: 'Markets & Closing Bell', schedule: 'Weekdays at 20:00 UTC' },
  { id: 'weekend', label: 'Weekend Essays & Longreads', schedule: 'Sundays at 08:00 UTC' },
];

export function SubscribePage({ siteName, onSubscribed, onBack }: SubscribePageProps) {
  const [email, setEmail] = useState('');
  const [selected, setSelected] = useState<string[]>(['morning']);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const toggleOption = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await onSubscribed(email.trim(), selected.length > 0 ? selected : ['morning']);
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Subscription could not be saved.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto max-w-[720px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center justify-between gap-4 border-b border-rule pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary hover:text-bulletin"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Front Page</span>
        </button>
        <span className="text-xs font-semibold tracking-wider text-ink-muted">
          READER BRIEFINGS
        </span>
      </div>

      <div className="double-rule-top border border-rule bg-white p-6 shadow-sm sm:p-10">
        {submitted ? (
          <div className="py-8 text-center">
            <CheckCircle2 className="mx-auto h-11 w-11 text-bulletin" />
            <h1 className="mt-4 font-display text-3xl font-bold text-ink">
              You Are Subscribed to {siteName}
            </h1>
            <p className="mx-auto mt-3 max-w-md font-serif text-base text-ink-secondary">
              Your selected briefings will be dispatched directly to{' '}
              <span className="font-semibold text-ink">{email}</span>.
            </p>
            <button
              type="button"
              onClick={onBack}
              className="mt-7 cursor-pointer bg-bulletin px-6 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
            >
              Return to Front Page
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="flex items-center gap-2 text-xs font-bold tracking-[0.08em] text-bulletin">
              <Mail className="h-4 w-4" />
              <span>INDEPENDENT JOURNALISM</span>
            </div>
            <h1 className="mt-2 font-display text-3xl font-bold text-ink sm:text-4xl">
              {siteName} Morning & Markets Briefings
            </h1>
            <p className="mt-2 font-serif text-base leading-relaxed text-ink-secondary">
              Select the dispatches you want delivered directly from our news desks—with zero algorithmic noise.
            </p>

            <div className="mt-7 space-y-2.5">
              {EDITION_OPTIONS.map((opt) => {
                const isChecked = selected.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-center justify-between border px-4 py-3.5 transition-colors ${
                      isChecked ? 'border-bulletin bg-bulletin-tint' : 'border-rule bg-paper-soft hover:border-ink-muted'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleOption(opt.id)}
                        className="h-4 w-4 accent-bulletin"
                      />
                      <div>
                        <div className="text-sm font-semibold text-ink">{opt.label}</div>
                        <div className="text-xs text-ink-muted">{opt.schedule}</div>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            {error && <p className="mt-4 text-xs font-medium text-bulletin">{error}</p>}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="reader@example.com"
                className="flex-1 border border-rule px-4 py-3 text-sm text-ink focus:border-bulletin focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting}
                className="cursor-pointer bg-bulletin px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark disabled:opacity-60"
              >
                {submitting ? 'Confirming…' : 'Confirm Subscription'}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
