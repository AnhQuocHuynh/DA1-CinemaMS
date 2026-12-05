import React from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Building2,
  DoorOpen,
  Film,
  LayoutGrid,
  LogOut,
  MonitorPlay,
  Settings,
  Ticket,
  Users,
  X,
} from 'lucide-react';

const getNavItems = (t: (key: string) => string) => [
  { id: 'dashboard', label: t('adminSidebar.dashboard'), icon: BarChart3, to: '/admin/dashboard' },
  { id: 'movies', label: t('adminSidebar.movies'), icon: Film, to: '/admin/movies' },
  { id: 'events', label: t('adminSidebar.events'), icon: Film, to: '/admin/events' },
  { id: 'showtimes', label: t('adminSidebar.showtimes'), icon: MonitorPlay, to: '/admin/showtimes' },
  { id: 'theaters_and_rooms', label: t('adminSidebar.theatersAndRooms'), icon: LayoutGrid, to: '/admin/rooms' },
  { id: 'rentals', label: t('adminSidebar.rentals'), icon: DoorOpen, to: '/admin/rentals' },
  { id: 'pricing', label: t('adminSidebar.vouchers'), icon: Ticket, to: '/admin/pricing' },
  { id: 'permissions', label: t('adminSidebar.permissions'), icon: Users, to: '/admin/permissions' },
];

interface AdminSidebarProps {
  activeItemId?: string;
  userName?: string;
  userRole?: string;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  onLogout?: () => void;
  onSettings?: () => void;
}

export const AdminSidebar: React.FC<AdminSidebarProps> = ({
  activeItemId,
  mobileOpen = false,
  onMobileClose,
  onLogout,
  onSettings,
}) => {
  const { t } = useTranslation();
  const navItems = getNavItems(t);

  const renderSidebarContent = (onItemClick?: () => void) => (
    <>
      <div className="px-6 py-4 mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded bg-accent flex items-center justify-center text-white shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-lg font-black text-on-surface truncate">{t('adminSidebar.title')}</div>
            <div className="text-xs text-on-surface-variant truncate">{t('adminSidebar.subtitle')}</div>
          </div>
        </div>
        {onItemClick && (
          <button
            type="button"
            onClick={onItemClick}
            aria-label={t('common.close', 'Close navigation')}
            className="md:hidden p-2 rounded-lg text-on-surface-variant hover:bg-surface-container-high"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 px-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.id === activeItemId ||
            (item.id === 'theaters_and_rooms' && activeItemId === 'rooms');
          return (
            <NavLink
              key={item.id}
              to={item.to}
              onClick={onItemClick}
              className={({ isActive: navActive }) =>
                `w-full flex items-center gap-3 px-3 py-2 rounded-md text-left transition-all duration-200 ease-in-out ${
                  navActive || isActive
                    ? 'bg-highlight text-accent border-r-4 border-accent'
                    : 'text-on-surface-variant hover:bg-surface-container-high'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              {item.label}
            </NavLink>
          );
        })}
      </nav>

      <div className="px-6 pb-6">
        <div className="border-t border-outline-variant pt-4">
          <p className="text-xs uppercase tracking-[0.2em] text-on-surface-variant mb-3">{t('adminSidebar.settings')}</p>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                onItemClick?.();
                onSettings?.();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-left transition-colors ${
                activeItemId === 'settings'
                  ? 'bg-highlight text-accent border-r-4 border-accent'
                  : 'text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              {t('adminSidebar.settings')}
            </button>
            <button
              type="button"
              onClick={() => {
                onItemClick?.();
                onLogout?.();
              }}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-left text-on-surface-variant hover:bg-surface-container-high"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              {t('adminSidebar.logout')}
            </button>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <>
      <aside className="hidden md:flex flex-col h-screen w-64 fixed left-0 top-0 bg-surface-container-low font-inter text-sm font-medium border-r border-outline-variant z-40">
        {renderSidebarContent()}
      </aside>

      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            onClick={onMobileClose}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex flex-col h-full w-72 max-w-[85vw] bg-surface-container-low font-inter text-sm font-medium border-r border-outline-variant shadow-2xl">
            {renderSidebarContent(onMobileClose)}
          </aside>
        </div>
      )}
    </>
  );
};
