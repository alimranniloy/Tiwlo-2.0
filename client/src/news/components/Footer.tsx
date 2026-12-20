import { BRAND_LOGO_PATH, type NavSection, type SiteSettings } from '../types/news';

interface FooterProps {
  navItems: NavSection[];
  settings: SiteSettings;
  isAdmin?: boolean;
  onSelectSection: (section: NavSection) => void;
  onOpenSubscribe: () => void;
  onOpenSearch: () => void;
  onOpenSaved: () => void;
  onOpenSignIn: () => void;
  onOpenCreateAccount: () => void;
  onOpenDesk?: () => void;
  onOpenReporterRegister: () => void;
  onOpenVerifyReporter: () => void;
}

export function Footer({
  navItems,
  settings,
  isAdmin = false,
  onSelectSection,
  onOpenSubscribe,
  onOpenSearch,
  onOpenSaved,
  onOpenSignIn,
  onOpenCreateAccount,
  onOpenDesk,
  onOpenReporterRegister,
  onOpenVerifyReporter,
}: FooterProps) {
  const handleNav = (section: NavSection) => {
    onSelectSection(section);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="mt-16 border-t-2 border-bulletin bg-paper-soft print:hidden">
      <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <button
              type="button"
              onClick={() => handleNav('Home')}
              className="cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-bulletin"
              aria-label="Daily Bulletin Home"
            >
              <img
                src={BRAND_LOGO_PATH}
                alt="Daily Bulletin"
                className="h-9 w-auto object-contain mix-blend-multiply"
              />
            </button>
            <p className="mt-4 max-w-sm font-serif text-sm leading-relaxed text-ink-secondary">
              {settings.tagline}
            </p>
            {settings.contactEmail && (
              <p className="mt-3 text-xs text-ink-muted">{settings.contactEmail}</p>
            )}
          </div>

          <div className="md:col-span-3">
            <h2 className="mb-3 text-xs font-bold tracking-wider text-ink">Sections</h2>
            <ul className="space-y-2 text-sm text-ink-secondary">
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('Home')}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Front Page
                </button>
              </li>
              {navItems.map((sec) => (
                <li key={sec}>
                  <button
                    type="button"
                    onClick={() => handleNav(sec)}
                    className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                  >
                    {sec}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="md:col-span-4">
            <h2 className="mb-3 text-xs font-bold tracking-wider text-ink">
              Reader & Press Services
            </h2>
            <ul className="space-y-2 text-sm text-ink-secondary">
              <li>
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Sign In
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenCreateAccount}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Create Account
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenSubscribe}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Morning Briefing
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenSearch}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Search Archive
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenSaved}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Saved Reading List
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenReporterRegister}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Apply as Correspondent
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenVerifyReporter}
                  className="cursor-pointer transition-colors hover:text-bulletin hover:underline underline-offset-4"
                >
                  Verify Press ID
                </button>
              </li>
              {isAdmin && onOpenDesk && (
                <li>
                  <button
                    type="button"
                    onClick={onOpenDesk}
                    className="cursor-pointer font-semibold text-bulletin transition-colors hover:underline underline-offset-4"
                  >
                    Newsroom Desk
                  </button>
                </li>
              )}
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-rule pt-6 text-xs text-ink-muted sm:flex-row sm:items-center">
          <p>{settings.copyrightText}</p>
          <p>Published in English · {settings.editionLabel}</p>
        </div>
      </div>
    </footer>
  );
}
