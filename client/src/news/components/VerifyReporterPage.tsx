import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Calendar,
  Download,
  IdCard,
  MapPin,
  Search,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { BRAND_LOGO_PATH, type ReporterProfile } from '../types/news';
import { verifyReporterPressIdApi } from '../api/newsApi';
import { renderPressIdCardDataUrl } from '../utils/pressCardRenderer';

interface VerifyReporterPageProps {
  reporters: ReporterProfile[];
  initialPressId?: string;
  onPressIdLookup?: (pressId: string) => void;
  onOpenProfile: (reporter: ReporterProfile) => void;
  onBack: () => void;
}

export function VerifyReporterPage({
  reporters,
  initialPressId = '',
  onPressIdLookup,
  onOpenProfile,
  onBack,
}: VerifyReporterPageProps) {
  const [queryId, setQueryId] = useState(initialPressId);
  const [searched, setSearched] = useState(Boolean(initialPressId));
  const [result, setResult] = useState<ReporterProfile | null>(null);
  const [downloading, setDownloading] = useState(false);

  const verifiedDirectory = reporters
    .filter((r) => r.status === 'approved')
    .slice(0, 4);

  const runSearch = useCallback(
    async (raw: string, syncUrl = true) => {
      const clean = raw.trim().toLowerCase();
      setQueryId(raw);
      setSearched(true);
      if (syncUrl && raw.trim()) {
        onPressIdLookup?.(raw.trim());
      }
      if (!clean) {
        setResult(null);
        return;
      }
      try {
        const data = await verifyReporterPressIdApi(raw.trim());
        if (data?.reporter) {
          setResult(data.reporter);
          return;
        }
      } catch {
        // Fallback to loaded approved correspondents list
      }
      const found = reporters.find(
        (r) =>
          r.pressId.toLowerCase() === clean ||
          (r.handle && r.handle.toLowerCase() === clean.replace(/^@/, '')),
      );
      setResult(found || null);
    },
    [onPressIdLookup, reporters],
  );

  useEffect(() => {
    if (initialPressId) {
      runSearch(initialPressId, false);
    }
  }, [initialPressId, runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(queryId);
  };

  const handleDownloadCard = async (rep: ReporterProfile) => {
    setDownloading(true);
    try {
      const url = await renderPressIdCardDataUrl(rep);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${rep.pressId}-press-card.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="mx-auto max-w-[920px] px-4 py-10 sm:px-6 lg:py-14">
      <button
        type="button"
        onClick={onBack}
        className="mb-6 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary hover:text-bulletin"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to Front Page</span>
      </button>

      <div className="double-rule-top border border-rule bg-white p-6 sm:p-10">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center border border-bulletin-rule bg-bulletin-tint text-bulletin">
            <IdCard className="h-6 w-6" />
          </div>
          <h1 className="font-display text-3xl font-bold text-ink sm:text-4xl">
            Verify Reporter & Press ID Card
          </h1>
          <p className="mx-auto mt-2 max-w-lg font-serif text-sm text-ink-secondary sm:text-base">
            Enter an official Daily Bulletin Press ID number to confirm a correspondent’s accreditation and view their published dispatches.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mx-auto flex max-w-[580px] flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              value={queryId}
              onChange={(e) => setQueryId(e.target.value)}
              placeholder="Enter official Press ID number"
              className="w-full border border-rule py-3 pl-10 pr-4 font-mono text-sm uppercase text-ink placeholder:font-sans placeholder:normal-case focus:border-bulletin focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap bg-bulletin px-6 py-3 text-sm font-semibold text-white hover:bg-bulletin-dark"
          >
            <BadgeCheck className="h-4 w-4" />
            <span>Verify ID</span>
          </button>
        </form>

        {/* Active accredited correspondents quick directory */}
        {verifiedDirectory.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs text-ink-muted">
            <span>Quick lookup:</span>
            {verifiedDirectory.map((rep) => (
              <button
                key={rep.id}
                type="button"
                onClick={() => runSearch(rep.pressId)}
                className="cursor-pointer border border-rule bg-paper-soft px-2.5 py-1 font-mono text-[11px] text-ink hover:border-bulletin hover:text-bulletin"
              >
                {rep.pressId}
              </button>
            ))}
          </div>
        )}

        {/* Verification Result */}
        {searched && (
          <div className="mt-10 border-t border-rule pt-8">
            {result && result.status === 'approved' ? (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border border-emerald-200 bg-emerald-50 px-5 py-4">
                  <div className="flex items-center gap-3 text-emerald-900">
                    <UserCheck className="h-6 w-6 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">
                        Credential Verified — Active Daily Bulletin Reporter
                      </div>
                      <div className="text-xs">
                        Press ID <strong className="font-mono">{result.pressId}</strong> is
                        valid and in good standing.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenProfile(result)}
                    className="cursor-pointer bg-bulletin px-5 py-2.5 text-xs font-semibold text-white hover:bg-bulletin-dark"
                  >
                    View Reporter Profile
                  </button>
                </div>

                {/* Official Press ID Card Visual */}
                <div className="mx-auto max-w-[660px] overflow-hidden border-[3px] border-bulletin bg-white shadow-md">
                  <div className="flex items-center justify-between bg-bulletin px-6 py-4 text-white">
                    <img
                      src={BRAND_LOGO_PATH}
                      alt="Daily Bulletin"
                      className="h-8 w-auto brightness-0 invert"
                    />
                    <div className="text-right">
                      <div className="text-[10px] font-bold tracking-[0.12em] text-[#f7d5df]">
                        OFFICIAL PRESS ID
                      </div>
                      <div className="font-mono text-sm font-bold">{result.pressId}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 p-6 sm:grid-cols-12">
                    <div className="sm:col-span-4">
                      <div className="aspect-[4/5] w-full overflow-hidden border border-bulletin-rule bg-paper-soft">
                        {result.avatarUrl ? (
                          <img
                            src={result.avatarUrl}
                            alt={result.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center font-display text-4xl font-bold text-bulletin">
                            {result.name
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((s) => s[0])
                              .join('')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col justify-between sm:col-span-8">
                      <div>
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-bulletin">
                          <BadgeCheck className="h-4 w-4" />
                          <span>VERIFIED STAFF JOURNALIST</span>
                        </div>
                        <h2 className="mt-1.5 font-display text-3xl font-bold text-ink">
                          {result.name}
                        </h2>
                        <p className="text-sm font-semibold text-ink-secondary">
                          {result.role} · {result.beat}
                        </p>

                        <dl className="mt-4 space-y-2 border-t border-rule pt-4 text-xs">
                          <div className="flex items-center justify-between">
                            <dt className="inline-flex items-center gap-1.5 text-ink-muted">
                              <MapPin className="h-3.5 w-3.5" /> Bureau
                            </dt>
                            <dd className="font-semibold text-ink">{result.location}</dd>
                          </div>
                          <div className="flex items-center justify-between">
                            <dt className="inline-flex items-center gap-1.5 text-ink-muted">
                              <Calendar className="h-3.5 w-3.5" /> Issued Date
                            </dt>
                            <dd className="font-semibold text-ink">
                              {result.issuedAt || result.joinedAt}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-muted">Handle</dt>
                            <dd className="font-semibold text-bulletin">@{result.handle}</dd>
                          </div>
                        </dl>
                      </div>

                      <div className="mt-5 flex flex-wrap gap-2.5">
                        <button
                          type="button"
                          disabled={downloading}
                          onClick={() => handleDownloadCard(result)}
                          className="inline-flex cursor-pointer items-center gap-1.5 border border-rule px-4 py-2 text-xs font-semibold text-ink hover:border-bulletin hover:text-bulletin"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{downloading ? 'Preparing…' : 'Download ID Card'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="border border-bulletin-rule bg-bulletin-tint p-6 text-center">
                <ShieldAlert className="mx-auto h-9 w-9 text-bulletin" />
                <h2 className="mt-3 font-display text-xl font-bold text-ink">
                  {result
                    ? `Press ID is currently ${result.status}`
                    : 'No Verified Reporter Found'}
                </h2>
                <p className="mt-1 font-serif text-sm text-ink-secondary">
                  {result
                    ? 'This application has not been granted active verified press accreditation.'
                    : `We could not locate an active Press ID matching “${queryId}”. Please check the card number and try again.`}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
