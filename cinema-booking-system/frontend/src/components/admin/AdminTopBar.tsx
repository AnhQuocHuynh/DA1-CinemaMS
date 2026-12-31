import React from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Menu, Search } from 'lucide-react';
import { useAdminLayout } from './AdminLayout';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { ThemeToggle } from '../ThemeToggle';

interface AdminTopBarLink {
  label: string;
  to: string;
}

interface AdminTopBarProps {
  title: string;
  navLinks?: AdminTopBarLink[];
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  actions?: React.ReactNode;
}

export const AdminTopBar: React.FC<AdminTopBarProps> = ({
  title,
  navLinks,
  searchPlaceholder,
  searchValue,
  onSearchChange,
  actions,
}) => {
  const { t } = useTranslation();
  const { openMobileSidebar } = useAdminLayout();

  return (
    <header className="sticky top-0 z-30 bg-surface-container-lowest/90 backdrop-blur-md border-b border-outline-variant/30 px-4 md:px-10 h-14 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={openMobileSidebar}
          aria-label={t('common.openNavigation', 'Open navigation')}
          className="md:hidden p-2 -ml-2 rounded-lg text-on-surface-variant hover:bg-surface-container-high shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <span className="font-bold text-sm sm:text-base text-on-surface truncate">{title}</span>

        {navLinks && navLinks.length > 0 && (
          <nav className="hidden sm:flex items-center gap-1 ml-4" aria-label={t('common.quickNavigation', 'Quick navigation')}>
            {navLinks.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={({ isActive }) =>
                  `px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-primary/10 text-primary'
                      : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`
                }
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
        )}
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {onSearchChange && (
          <div className="hidden lg:flex items-center gap-2 bg-surface-container px-3 py-1.5 rounded-lg border border-outline-variant/40 w-64">
            <Search className="w-3.5 h-3.5 text-on-surface-variant shrink-0" />
            <input
              type="search"
              value={searchValue ?? ''}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder || t('common.searchGeneric', 'Search...')}
              className="w-full bg-transparent border-none outline-none text-xs text-on-surface placeholder:text-on-surface-variant/60"
            />
          </div>
        )}
        <LanguageSwitcher />
        <ThemeToggle />
        {actions}
      </div>
    </header>
  );
};
