import React, { useCallback, useMemo, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { AdminTopBar } from '../../components/admin/AdminTopBar';
import { useAdminDashboard } from '../../hooks/useAdminDashboard';
import { useAdminRooms } from '../../hooks/useAdminRooms';
import { useAuthStore } from '../../store/authStore';
import { adminService } from '../../services/adminService';
import { AdminLiveSale, AdminSystemHealth } from '../../types/admin';
import genericPoster from '../../resources/generic_movie_poster.png';
import { Plus, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export const AdminDashboard: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const { overview, revenueSeries, liveSales, popularMovies, isLoading } = useAdminDashboard();
  const { theaters } = useAdminRooms();

  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [isLiveModalOpen, setIsLiveModalOpen] = useState(false);
  const [modalLiveSales, setModalLiveSales] = useState<AdminLiveSale[]>([]);
  const [isLoadingLiveModal, setIsLoadingLiveModal] = useState(false);
  const [isFabOpen, setIsFabOpen] = useState(false);
  const [systemHealth, setSystemHealth] = useState<AdminSystemHealth | null>(null);
  const [healthLoaded, setHealthLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    const pollHealth = async () => {
      const health = await adminService.getSystemHealth();
      if (!active) return;
      setSystemHealth(health);
      setHealthLoaded(true);
    };
    void pollHealth();
    const interval = setInterval(pollHealth, 60000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const fetchModalLiveSales = useCallback(async () => {
    setIsLoadingLiveModal(true);
    try {
      const sales = await adminService.getLiveSales(20);
      setModalLiveSales(sales);
    } catch (error) {
      console.error('Failed to load live sales feed:', error);
    } finally {
      setIsLoadingLiveModal(false);
    }
  }, []);

  useEffect(() => {
    if (!isLiveModalOpen) return;
    fetchModalLiveSales();
    const poll = setInterval(fetchModalLiveSales, 10000);
    return () => clearInterval(poll);
  }, [isLiveModalOpen, fetchModalLiveSales]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const greeting = useMemo(() => {
    const hour = currentTime.getHours();
    if (hour >= 5 && hour < 12) {
      return t('adminDashboard.greeting.morning', 'Good Morning');
    }
    if (hour >= 12 && hour < 18) {
      return t('adminDashboard.greeting.afternoon', 'Good Afternoon');
    }
    if (hour >= 18 && hour < 22) {
      return t('adminDashboard.greeting.evening', 'Good Evening');
    }
    return t('adminDashboard.greeting.night', 'Good Evening');
  }, [currentTime, t]);

  const recipientName = useMemo(() => {
    if (user?.firstName) return user.firstName;
    if (user?.username && !user.username.includes('@')) return user.username;
    return t('adminDashboard.chief', 'Chief');
  }, [user, t]);

  const formattedDateTime = useMemo(() => {
    const locale = i18n.language === 'vi' ? 'vi-VN' : 'en-US';
    const dateStr = currentTime.toLocaleDateString(locale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const timeStr = currentTime.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: locale !== 'vi-VN',
    });
    return `${dateStr} • ${timeStr}`;
  }, [currentTime, i18n.language]);

  const highlightedRooms = useMemo(() => {
    return theaters.flatMap((theater) => theater.rooms.map((room) => ({ theater, room }))).slice(0, 6);
  }, [theaters]);
  const maxRevenue = useMemo(() => Math.max(...revenueSeries.map((point) => point.revenue), 1), [revenueSeries]);
  const clampedOccupancy = Math.min(100, Math.max(0, Number(overview?.occupancyRate ?? 0)));
  const occupancyStrokeOffset = Number((427.2 * (1 - clampedOccupancy / 100)).toFixed(1));
  const formatCurrency = (value?: number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value || 0);

  return (
    <AdminLayout activeItemId="dashboard">
      <AdminTopBar
        title={t('adminDashboard.console', 'Admin Console')}
        searchPlaceholder={t('adminDashboard.search', 'Search operations, venues, or reports...')}
        navLinks={[
          { label: t('adminDashboard.nav.analytics', 'Analytics'), to: '/admin/dashboard' },
          { label: t('adminDashboard.nav.reports', 'Reports'), to: '/admin/permissions' },
          { label: t('adminDashboard.nav.logs', 'Logs'), to: '/admin/showtimes' },
        ]}
      />

      <main className="p-6 md:p-10 bg-surface min-h-screen">
        <AdminPageHeader
          eyebrow={t('adminDashboard.eyebrow', 'Theater Overview')}
          title={`${greeting}, ${recipientName}.`}
          subtitle={formattedDateTime}
        // actions={
        //   <>
        //     <button className="bg-surface-container-low px-4 py-3 rounded-lg flex items-center gap-3 text-sm font-semibold">
        //       <CalendarDays className="w-4 h-4 text-primary" />
        //       Last 30 Days
        //     </button>
        //     <button className="bg-surface-container-low px-4 py-3 rounded-lg flex items-center gap-3 text-sm font-semibold">
        //       <Filter className="w-4 h-4 text-primary" />
        //       Filters
        //     </button>
        //   </>
        // }
        />

        {isLoading ? (
          <div className="text-center py-16">
            <p className="text-on-surface-variant">{t('adminDashboard.loading', 'Loading dashboard...')}</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-12 gap-6 mt-10">
              <div className="col-span-12 lg:col-span-8 bg-surface-container-lowest rounded-xl p-8 shadow-sm flex flex-col justify-between h-[340px]">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">{t('adminDashboard.totalRevenue', 'Total Revenue')}</span>
                    <h3 className="text-5xl font-black text-primary tracking-tighter mt-2">
                      {formatCurrency(overview?.totalRevenue)}
                    </h3>
                    <div className="flex items-center mt-2 text-emerald-600 space-x-1">
                      <span className="text-xs font-bold">{overview?.revenueChange}</span>
                    </div>
                  </div>
                  <div className="flex space-x-2">
                    <span className="w-3 h-3 rounded-full bg-primary"></span>
                    <span className="w-3 h-3 rounded-full bg-primary/20"></span>
                  </div>
                </div>
                <div className="mt-8 flex items-end justify-between h-32 space-x-2">
                  {revenueSeries.length === 0 ? (
                    <div className="w-full text-center text-xs text-on-surface-variant pb-10">{t('adminDashboard.noRevenueData', 'No revenue data yet')}</div>
                  ) : (
                    revenueSeries.map((point, index) => {
                      const height = Math.max(8, Math.round((point.revenue / maxRevenue) * 100));
                      return (
                        <div key={`${point.label}-${index}`} className="w-full flex flex-col items-center justify-end gap-2">
                          <div
                            className={`w-full rounded-t-sm ${point.revenue === maxRevenue ? 'bg-primary' : 'bg-surface-container-low'}`}
                            title={`${point.label}: ${formatCurrency(point.revenue)} (${point.orders} orders)`}
                            style={{ height: `${height}%` }}
                          />
                          <span className="text-[9px] text-on-surface-variant hidden md:block">{point.label}</span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="col-span-12 lg:col-span-4 bg-surface-container-lowest rounded-xl p-8 shadow-sm flex flex-col items-center justify-center text-center">
                <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant mb-6 w-full text-left">
                  {t('adminDashboard.occupancyRate', 'Occupancy Rate')}
                </span>
                <div className="relative w-40 h-40 flex items-center justify-center">
                  <svg className="w-full h-full transform -rotate-90">
                    <circle
                      className="text-surface-container-low"
                      cx="80"
                      cy="80"
                      fill="transparent"
                      r="68"
                      stroke="currentColor"
                      strokeWidth="12"
                    />
                    <circle
                      className="text-primary transition-all duration-500"
                      cx="80"
                      cy="80"
                      fill="transparent"
                      r="68"
                      stroke="currentColor"
                      strokeDasharray="427.2"
                      strokeDashoffset={occupancyStrokeOffset}
                      strokeLinecap="round"
                      strokeWidth="12"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-4xl font-black text-on-surface tracking-tighter">
                      {overview?.occupancyRate}%
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                      {t('adminDashboard.globalAverage', 'Global Average')}
                    </span>
                  </div>
                </div>
                <div className="mt-8 grid grid-cols-2 gap-4 w-full">
                  <div className="bg-surface-container-low p-3 rounded-lg">
                    <span className="block text-xs font-bold text-on-surface">{overview?.seatsSold}</span>
                    <span className="text-[10px] uppercase text-on-surface-variant tracking-wider">{t('adminDashboard.seatsSold', 'Seats Sold')}</span>
                  </div>
                  <div className="bg-surface-container-low p-3 rounded-lg">
                    <span className="block text-xs font-bold text-on-surface">{overview?.seatsAvailable}</span>
                    <span className="text-[10px] uppercase text-on-surface-variant tracking-wider">{t('adminDashboard.available', 'Available')}</span>
                  </div>
                </div>
              </div>

              <div className="col-span-12 lg:col-span-4 bg-inverse-surface rounded-xl p-8 shadow-sm text-inverse-on-surface">
                <div className="flex justify-between items-center mb-8">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-inverse-on-surface/70">{t('adminDashboard.liveFeed', 'Live Feed')}</span>
                  <span className="flex h-2 w-2 rounded-full bg-error animate-pulse"></span>
                </div>
                <div className="space-y-6">
                  {liveSales.map((sale) => (
                    <div key={sale.id} className="flex items-center space-x-4">
                      <div className="w-12 h-12 rounded bg-inverse-on-surface/10 flex items-center justify-center overflow-hidden">
                        <img src={sale.posterUrl || genericPoster} alt={sale.movieTitle} className="w-full h-full object-cover opacity-80" onError={(e) => { const target = e.target as HTMLImageElement; target.onerror = null; target.src = genericPoster; }} />
                      </div>
                      <div className="flex-1">
                        <h4 className="text-sm font-bold truncate">{sale.movieTitle}</h4>
                        <p className="text-[10px] text-inverse-on-surface/70 uppercase tracking-wider">
                          {sale.tickets} {t('adminDashboard.tickets', 'Tickets')} • {sale.screen}
                        </p>
                      </div>
                      <span className="text-xs font-bold text-inverse-primary">{formatCurrency(sale.amount)}</span>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setIsLiveModalOpen(true)}
                  className="w-full mt-10 py-3 border border-inverse-on-surface/20 rounded text-[10px] font-bold uppercase tracking-widest hover:bg-inverse-on-surface/10 transition-colors"
                >
                  {t('adminDashboard.viewLiveDashboard', 'View Live Dashboard')}
                </button>
              </div>

              <div className="col-span-12 lg:col-span-8 bg-surface-container-lowest rounded-xl p-8 shadow-sm">
                <div className="flex justify-between items-center mb-8">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">{t('adminDashboard.popularityIndex', 'Popularity Index')}</span>
                  {/* <div className="flex space-x-4">
                    <span className="text-[10px] font-bold uppercase text-primary border-b-2 border-primary pb-1">
                      This Week
                    </span>
                    <span className="text-[10px] font-bold uppercase text-on-surface-variant">All Time</span>
                  </div> */}
                </div>
                <div className="space-y-6">
                  {popularMovies.map((movie) => (
                    <div key={movie.id} className="group">
                      <div className="flex justify-between items-end mb-2">
                        <h4 className="text-sm font-bold text-on-surface">{movie.title}</h4>
                        <span className="text-xs font-bold text-on-surface-variant">{movie.score}%</span>
                      </div>
                      <div className="h-2 w-full bg-surface-container-low rounded-full overflow-hidden">
                        <div className="h-full bg-primary rounded-full" style={{ width: `${movie.score}%` }}></div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <section className="mt-10 grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="bg-surface-container-lowest rounded-xl p-6 shadow-sm lg:col-span-2">
                <div className="flex items-center justify-between mb-6">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                    {t('adminDashboard.hallSeatConfigs', 'Hall Seat Configurations')}
                  </span>
                  <button
                    className="text-[10px] font-bold uppercase tracking-widest text-primary"
                    onClick={() => navigate('/admin/rooms')}
                  >
                    {t('adminDashboard.manageRooms', 'Manage Rooms')}
                  </button>
                </div>
                {highlightedRooms.length === 0 ? (
                  <p className="text-sm text-on-surface-variant">{t('adminDashboard.noRooms', 'No rooms available yet.')}</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {highlightedRooms.map(({ theater, room }) => (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => navigate(`/admin/rooms/${room.id}/seats`)}
                        className="text-left p-4 rounded-xl bg-surface-container-low border border-surface-container-low/80 hover:border-primary/40 transition-colors"
                      >
                        <div className="text-sm font-semibold text-on-surface">{room.name}</div>
                        <div className="text-[10px] uppercase tracking-widest text-on-surface-variant mt-2">
                          {theater.name}
                        </div>
                        <div className="text-xs text-on-surface-variant mt-3">{t('adminDashboard.capacity', 'Capacity')} {room.capacity} {t('adminDashboard.seats', 'seats')}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="bg-inverse-surface rounded-xl p-6 text-inverse-on-surface shadow-sm">
                <div className="text-[10px] font-bold uppercase tracking-widest text-inverse-on-surface/70">
                  {t('adminDashboard.quickActions', 'Quick Actions')}
                </div>
                <div className="mt-6 space-y-4">
                  <button
                    className="w-full py-3 rounded-lg bg-inverse-on-surface/10 hover:bg-inverse-on-surface/20 transition-colors text-left px-4 text-sm font-semibold"
                    onClick={() => navigate('/admin/rooms')}
                  >
                    {t('adminDashboard.reviewRoomInventory', 'Review Room Inventory')}
                  </button>
                  <button
                    className="w-full py-3 rounded-lg bg-inverse-on-surface/10 hover:bg-inverse-on-surface/20 transition-colors text-left px-4 text-sm font-semibold"
                    onClick={() => navigate('/admin/showtimes')}
                  >
                    {t('adminDashboard.openSchedulingBoard', 'Open Scheduling Board')}
                  </button>
                </div>
              </div>
            </section>

            <footer className="mt-12 flex flex-col md:flex-row justify-between items-start md:items-center border-t border-outline-variant/30 pt-8 gap-4">
              {(() => {
                const showtimeHealthy = systemHealth?.services?.showtime === 'Healthy';
                const facilityHealthy = systemHealth?.services?.facility === 'Healthy';
                const projectionOnline = showtimeHealthy && facilityHealthy;
                const paymentOnline = systemHealth?.services?.payment === 'Healthy';
                const dotColor = (ok: boolean) =>
                  !healthLoaded ? 'bg-amber-400' : ok ? 'bg-emerald-500' : 'bg-error';
                return (
                  <div className="flex items-center space-x-6">
                    <div className="flex items-center space-x-2">
                      <span className={`w-2 h-2 rounded-full ${dotColor(projectionOnline)}`}></span>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                        {!healthLoaded
                          ? t('adminDashboard.projectionSystemsChecking', 'Checking Projection Systems...')
                          : projectionOnline
                            ? t('adminDashboard.projectionSystemsOnline', 'Projection Systems Online')
                            : t('adminDashboard.projectionSystemsOffline', 'Projection Systems Degraded')}
                      </span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className={`w-2 h-2 rounded-full ${dotColor(paymentOnline)}`}></span>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                        {!healthLoaded
                          ? t('adminDashboard.paymentGatewayChecking', 'Checking Payment Gateway...')
                          : paymentOnline
                            ? t('adminDashboard.paymentGatewayActive', 'Payment Gateway Active')
                            : t('adminDashboard.paymentGatewayOffline', 'Payment Gateway Unavailable')}
                      </span>
                    </div>
                  </div>
                );
              })()}
              <div className="flex items-center space-x-4">
                <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">v2.4.0 Stable</span>
                <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">© {new Date().getFullYear()} CinemaMS</span>
              </div>
            </footer>

            <div className="fixed bottom-10 right-10 z-40 flex flex-col items-end gap-3">
              {isFabOpen && (
                <div className="w-56 rounded-xl bg-surface-container-lowest border border-outline-variant/40 shadow-2xl p-2 space-y-1">
                  <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                    {t('adminDashboard.quickCreate', 'Quick Create')}
                  </p>
                  {[
                    { label: t('adminSidebar.movies', 'Movies'), to: '/admin/movies' },
                    { label: t('adminSidebar.events', 'Events'), to: '/admin/events' },
                    { label: t('adminSidebar.showtimes', 'Showtimes'), to: '/admin/showtimes' },
                    { label: t('adminSidebar.vouchers', 'Vouchers'), to: '/admin/pricing' },
                  ].map((item) => (
                    <button
                      key={item.to}
                      type="button"
                      onClick={() => {
                        setIsFabOpen(false);
                        navigate(item.to);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => setIsFabOpen((v) => !v)}
                aria-label={t('adminDashboard.quickCreate', 'Quick Create')}
                aria-expanded={isFabOpen}
                className="w-14 h-14 bg-primary text-on-primary rounded-full shadow-xl flex items-center justify-center active:scale-95 transition-all"
              >
                <Plus className={`w-6 h-6 transition-transform ${isFabOpen ? 'rotate-45' : ''}`} />
              </button>
            </div>
          </>
        )}
      </main>

      {isLiveModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setIsLiveModalOpen(false)}
        >
          <div
            className="bg-surface-container-lowest border border-outline-variant/30 rounded-2xl w-full max-w-2xl max-h-[85vh] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-outline-variant/30 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-2.5 w-2.5 rounded-full bg-error animate-pulse"></span>
                <h2 className="text-lg font-bold text-on-surface">
                  {t('adminDashboard.liveSalesFeed', 'Live Sales Feed (Top 20)')}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchModalLiveSales}
                  disabled={isLoadingLiveModal}
                  aria-label={t('adminDashboard.refreshLiveSales', 'Refresh live sales')}
                  className="p-2 rounded-lg text-on-surface-variant hover:bg-surface-container transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoadingLiveModal ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setIsLiveModalOpen(false)}
                  aria-label={t('adminDashboard.closeLiveSales', 'Close live sales')}
                  className="p-2 rounded-lg text-on-surface-variant hover:bg-surface-container transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto space-y-3">
              {modalLiveSales.length === 0 ? (
                <p className="text-sm text-center py-8 text-on-surface-variant">
                  {isLoadingLiveModal
                    ? t('adminDashboard.loading', 'Loading dashboard...')
                    : t('adminDashboard.noLiveSales', 'No recent ticket sales yet.')}
                </p>
              ) : (
                modalLiveSales.map((sale) => (
                  <div
                    key={sale.id}
                    className="flex items-center gap-4 p-3 rounded-xl bg-surface-container-low border border-outline-variant/20"
                  >
                    <div className="w-11 h-11 rounded bg-surface-container-high overflow-hidden shrink-0">
                      <img
                        src={sale.posterUrl || genericPoster}
                        alt={sale.movieTitle}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          const target = e.target as HTMLImageElement;
                          target.onerror = null;
                          target.src = genericPoster;
                        }}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-on-surface truncate">{sale.movieTitle}</p>
                      <p className="text-xs text-on-surface-variant">
                        {sale.tickets} {t('adminDashboard.tickets', 'Tickets')} • {sale.screen}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-primary shrink-0">{formatCurrency(sale.amount)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
