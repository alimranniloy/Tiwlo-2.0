import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { BRAND_LOGO_PATH, type NavSection } from '../types/news';

interface HeaderProps {
  activeSection: NavSection;
  navItems?: NavSection[];
  onSelectSection: (section: NavSection) => void;
  onOpenSubscribe: () => void;
}

const DEFAULT_NAV_ITEMS: NavSection[] = ['World', 'Politics', 'Business', 'Technology', 'Culture'];

export function Header({
  activeSection,
  navItems = DEFAULT_NAV_ITEMS,
  onSelectSection,
  onOpenSubscribe,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNavClick = (section: NavSection) => {
    onSelectSection(section);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single brand logo mark */}
        <button
          type="button"
          onClick={() => handleNavClick('Home')}
          className="flex shrink-0 cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-bulletin"
          aria-label="Daily Bulletin Home"
        >
          <img
            src={BRAND_LOGO_PATH}
            alt="Daily Bulletin"
            className="h-9 w-auto object-contain sm:h-10"
          />
        </button>

        {/* Zone 2: 5 concise single-line text navigation links */}
        <nav
          aria-label="Primary sections"
          className="hidden items-center gap-7 md:flex lg:gap-8"
        >
          {navItems.slice(0, 5).map((section) => {
            const isActive = activeSection === section;
            return (
              <button
                key={section}
                type="button"
                onClick={() => handleNavClick(section)}
                className={`relative shrink-0 cursor-pointer whitespace-nowrap py-1.5 text-[14px] font-medium tracking-[0.01em] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-bulletin ${
                  isActive
                    ? 'text-bulletin'
                    : 'text-ink-secondary hover:text-bulletin'
                }`}
              >
                {section}
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 -bottom-[17px] h-[2px] bg-bulletin transition-opacity duration-150 ${
                    isActive ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action (+ mobile menu toggle on small screens) */}
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenSubscribe}
            className="shrink-0 cursor-pointer whitespace-nowrap bg-bulletin px-4 py-2 text-[13px] font-semibold tracking-[0.02em] text-white transition-colors duration-150 hover:bg-bulletin-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bulletin sm:px-5"
          >
            Subscribe
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center border border-rule text-ink hover:border-bulletin hover:text-bulletin md:hidden"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile sections"
          className="border-t border-rule bg-white px-4 py-3 md:hidden"
        >
          <div className="flex flex-col divide-y divide-rule/70">
            <button
              type="button"
              onClick={() => handleNavClick('Home')}
              className={`cursor-pointer py-3 text-left text-sm font-medium ${
                activeSection === 'Home' ? 'text-bulletin' : 'text-ink'
              }`}
            >
              Front Page
            </button>
            {navItems.slice(0, 5).map((section) => (
              <button
                key={section}
                type="button"
                onClick={() => handleNavClick(section)}
                className={`cursor-pointer py-3 text-left text-sm font-medium ${
                  activeSection === section ? 'text-bulletin' : 'text-ink'
                }`}
              >
                {section}
              </button>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
