import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Info, AlertCircle, Timer, Maximize2, Minimize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { SiteTopNav } from '../../components/SiteTopNav';
import { SeatLegend } from '../../components/portal/SeatLegend';
import { SeatMapGrid } from '../../components/portal/SeatMapGrid';
import { HoldTimer } from '../../components/portal/HoldTimer';
import { useSeatSelection } from '../../hooks/useSeatSelection';
import { useBookingStore } from '../../store/bookingStore';
import { movieService } from '../../services/movieService';
import { bookingService } from '../../services/bookingService';
import { formatVND, formatShowtime } from '../../utils/formatters';

/** Duration for the pre-hold selection timer (seconds) */
const PRE_HOLD_DURATION = 10 * 60; // 10 minutes


export const Booking: React.FC = () => {
  const { t } = useTranslation();
  const { showtimeId = '' } = useParams<{ showtimeId: string }>();
  const navigate = useNavigate();

  const {
    seatMap,
    selectedSeats,
    isSelected,
    toggleSeat,
    summary,
    isLoading,
    error,
    holdSelectedSeats,
    isHolding,
    holdError,
    isRealtimeConnected,
    recoveredHeldSeats,
    isDiscardingRecovered,
    keepRecoveredSeats,
    discardRecoveredSeats,
  } = useSeatSelection(showtimeId);

  const {
    showtimeData,
    movieTitle,
    holdExpiresAt,
    pendingOrder,
    setPendingOrder,
    setMovieTitle,
    setMoviePosterUrl,
  } = useBookingStore();

  // ── Pre-selection countdown (starts only when a seat is selected) ─────────
  const [preSeconds, setPreSeconds] = useState(PRE_HOLD_DURATION);
  const preTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hadSeatsRef = useRef(false);

  useEffect(() => {
    // Stop timer once seats are actually held
    if (holdExpiresAt) {
      if (preTimerRef.current) { clearInterval(preTimerRef.current); preTimerRef.current = null; }
      return;
    }

    // No seats selected → pause & reset
    if (selectedSeats.length === 0) {
      if (preTimerRef.current) { clearInterval(preTimerRef.current); preTimerRef.current = null; }
      // Only reset if user previously had seats (went back to 0)
      if (hadSeatsRef.current) {
        setPreSeconds(PRE_HOLD_DURATION);
        hadSeatsRef.current = false;
      }
      return;
    }

    // Seats selected → start ticking (if not already running)
    hadSeatsRef.current = true;
    if (!preTimerRef.current) {
      preTimerRef.current = setInterval(() => {
        setPreSeconds((prev) => {
          if (prev <= 1) {
            clearInterval(preTimerRef.current!);
            preTimerRef.current = null;
            isNavigatingAwayRef.current = true;
            window.location.reload();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }

    return () => {
      if (preTimerRef.current) { clearInterval(preTimerRef.current); preTimerRef.current = null; }
    };
  }, [holdExpiresAt, selectedSeats.length]);

  const preMM = String(Math.floor(preSeconds / 60)).padStart(2, '0');
  const preSS = String(preSeconds % 60).padStart(2, '0');
  const preProgress = (preSeconds / PRE_HOLD_DURATION) * 100;
  const preIsUrgent = preSeconds > 0 && preSeconds <= 60;

  // Invalidate stale pending order if seat selection does not match current selection
  useEffect(() => {
    if (!pendingOrder) return;

    const currentSeatIds = selectedSeats.map((s) => s.numericId).sort((a, b) => a - b);
    const pendingSeatIds = [...(pendingOrder.seatIds || [])].sort((a, b) => a - b);
    const matchesShowtime = String(pendingOrder.showtimeId) === String(showtimeId);
    const matchesSeats =
      currentSeatIds.length === pendingSeatIds.length &&
      currentSeatIds.every((id, idx) => id === pendingSeatIds[idx]);

    if (!matchesShowtime || !matchesSeats) {
      setPendingOrder(null);
    }
  }, [pendingOrder, selectedSeats, showtimeId, setPendingOrder]);

    // Fetch movie title when showtimeData arrives
  useEffect(() => {
    if (!showtimeData?.movieId || movieTitle) return;
    movieService.getMovieById(showtimeData.movieId).then((m) => {
      setMovieTitle(m.title);
      setMoviePosterUrl(m.posterUrl);
    }).catch(console.error);
  }, [showtimeData, movieTitle, setMovieTitle, setMoviePosterUrl]);

  const handleProceed = useCallback(async () => {
    if (selectedSeats.length === 0) return;

    // If seats are already held (e.g. coming back from checkout), skip re-holding
    if (holdExpiresAt && holdExpiresAt.getTime() > Date.now()) {
      isNavigatingAwayRef.current = true;
      navigate('/user/checkout');
      return;
    }

    const success = await holdSelectedSeats();
    if (success) {
      isNavigatingAwayRef.current = true;
      navigate('/user/checkout');
    }
  }, [selectedSeats.length, holdSelectedSeats, holdExpiresAt, navigate]);

  const handleTimerExpired = useCallback(() => {
    isNavigatingAwayRef.current = true;
    window.location.reload();
  }, []);

  // ── Leave / go-back confirmation ────────────────────────────────────────
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [isReleasing, setIsReleasing] = useState(false);
  const [fitToScreen, setFitToScreen] = useState(false);
  const [hasPanned, setHasPanned] = useState(false);
  // Store the intended navigation target when intercepting a nav-link click
  const pendingNavRef = useRef<string | null>(null);
  // Flag so the popstate cleanup never fights an intentional forward navigation
  const isNavigatingAwayRef = useRef(false);
  // Counts how many guard history entries have been pushed this mount
  const guardCountRef = useRef(0);
  const { clearSelection } = useBookingStore();

  // ── Back-button guard (popstate + dummy history entry) ───────────────
  // When seats are held, push a "guard" history entry so the first Back press
  // hits it instead of actually leaving. Then we open the modal.
  const hasHold = !!holdExpiresAt;

  useEffect(() => {
    if (!hasHold) return;

    // Push a guard entry on top of the current URL
    window.history.pushState({ guardEntry: true }, '');
    guardCountRef.current += 1;

    const handlePopState = (event: PopStateEvent) => {
      if (event.state?.guardEntry) return; // already processed
      // User pressed back and consumed our guard entry—intercept!
      // Re-push the guard so repeated presses are also caught
      window.history.pushState({ guardEntry: true }, '');
      pendingNavRef.current = null;
      setShowLeaveConfirm(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      // Only remove the guard entry if we are NOT intentionally navigating
      // away; otherwise history.go(-1) would undo the forward navigation.
      if (!isNavigatingAwayRef.current) {
        window.history.go(-1);
        guardCountRef.current = Math.max(0, guardCountRef.current - 1);
      }
    };
  }, [hasHold]);

  // ── In-app nav-link click interceptor ────────────────────────────
  useEffect(() => {
    if (!hasHold) return;

    const handleClick = (event: MouseEvent) => {
      const anchor = (event.target as Element).closest('a');
      if (!anchor || !anchor.href) return;

      // Only intercept same-origin links that would navigate away from booking
      const targetUrl = new URL(anchor.href, window.location.origin);
      if (targetUrl.origin !== window.location.origin) return;
      if (targetUrl.pathname === window.location.pathname) return;

      event.preventDefault();
      pendingNavRef.current = targetUrl.pathname + targetUrl.search;
      setShowLeaveConfirm(true);
    };

    document.addEventListener('click', handleClick, true); // capture phase
    return () => document.removeEventListener('click', handleClick, true);
  }, [hasHold]);

  // ── Tab-close / hard-refresh guard + best-effort release on pagehide ──
  const selectedSeatsRef = useRef(selectedSeats);
  useEffect(() => {
    selectedSeatsRef.current = selectedSeats;
  }, [selectedSeats]);

  useEffect(() => {
    if (selectedSeats.length === 0) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isNavigatingAwayRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };

    const handlePageHide = () => {
      if (isNavigatingAwayRef.current) return;
      const seatIds = selectedSeatsRef.current.map((s) => s.numericId);
      if (seatIds.length > 0 && showtimeId) {
        bookingService.releaseHeldSeatsKeepalive(showtimeId, seatIds);
        clearSelection();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [selectedSeats.length, showtimeId, clearSelection]);

  const handleLeaveConfirm = useCallback(async () => {
    setIsReleasing(true);
    try {
      // Release held seats on the backend so others can book them
      if (holdExpiresAt && selectedSeats.length > 0) {
        const seatIds = selectedSeats.map((s) => s.numericId);
        await bookingService.releaseHeldSeats(showtimeId, seatIds);
      }
    } catch (err) {
      console.warn('Failed to release held seats:', err);
    } finally {
      clearSelection();
      setIsReleasing(false);
      setShowLeaveConfirm(false);
      // Navigate to the intercepted link target, or fall back to going back
      const target = pendingNavRef.current;
      pendingNavRef.current = null;
      isNavigatingAwayRef.current = true;
      if (target) {
        navigate(target);
      } else {
        // Go back past every guard entry (guardCountRef) AND the original
        // booking page history entry (+1) to land on the actual previous page.
        navigate(-(1 + guardCountRef.current));
      }
    }
  }, [holdExpiresAt, selectedSeats, showtimeId, clearSelection, navigate]);

  const handleLeaveCancel = useCallback(() => {
    pendingNavRef.current = null;
    setShowLeaveConfirm(false);
  }, []);

  const showtimeLabel = showtimeData
    ? formatShowtime(showtimeData.startTime)
    : t('common.loading');

  return (
    <div className="bg-surface text-on-surface min-h-screen">
      <SiteTopNav activeLabel="Showtimes" showSearch={false} />
      <main className="pt-20 md:pt-24 pb-36 lg:pb-20 px-4 sm:px-6 max-w-7xl mx-auto flex flex-col lg:flex-row gap-8 lg:gap-12">
        {/* Seat map area */}
        <div className="flex-grow min-w-0">
          {/* Mobile sticky countdown bar */}
          {(holdExpiresAt || selectedSeats.length > 0) && (
            <div className="lg:hidden sticky top-[4.25rem] z-30 mb-4">
              {holdExpiresAt ? (
                <HoldTimer expiresAt={holdExpiresAt} onExpired={handleTimerExpired} compact />
              ) : (
                <div className={`rounded-xl px-4 py-2.5 border shadow-md backdrop-blur-md ${preIsUrgent ? 'bg-error/15 border-error/40 text-error' : 'bg-surface-container-lowest/95 border-outline-variant/40 text-on-surface'}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Timer className={`w-4 h-4 shrink-0 ${preIsUrgent ? 'text-error' : 'text-primary'}`} />
                      <span className={`text-[11px] font-bold tracking-wider uppercase truncate ${preIsUrgent ? 'text-error' : 'text-on-surface-variant'}`}>
                        {t('booking.selectionTime')}
                      </span>
                    </div>
                    <span className={`text-base font-black font-mono tabular-nums shrink-0 ${preIsUrgent ? 'text-error' : 'text-primary'}`}>
                      {preMM}:{preSS}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="mb-6 md:mb-12">
            <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-on-surface mb-1">
              {t('booking.chooseSeatTitle')}
            </h1>
            <p className="text-on-surface-variant text-xs sm:text-sm">
              {movieTitle ?? '...'} • {showtimeLabel}
            </p>
          </div>

          {/* Screen indicator */}
          <div className="flex flex-col items-center mb-8 md:mb-16">
            <div className="w-full max-w-2xl bg-surface-container-highest/20 h-10 sm:h-12 rounded-t-[100%] flex items-center justify-center relative">
              <div className="absolute bottom-0 w-4/5 h-1 bg-gradient-to-r from-transparent via-primary to-transparent blur-[1px]" />
            </div>
            <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-outline mt-3 sm:mt-4">
              MÀN HÌNH
            </span>
          </div>

          {/* Error state */}
          {error && (
            <div className="flex items-center gap-3 bg-error/10 text-error border border-error/30 rounded-lg p-4 mb-6">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-medium">{error}</p>
            </div>
          )}

          {isLoading || !seatMap ? (
            <div className="text-center py-10 text-on-surface-variant animate-pulse">
              Đang tải sơ đồ ghế...
            </div>
          ) : (
            <div className="space-y-3">
              <div className="md:hidden flex items-center justify-between gap-2">
                {!fitToScreen && !hasPanned ? (
                  <span className="text-[11px] font-medium text-primary bg-primary/10 px-2.5 py-1 rounded-full">
                    ← {t('booking.swipeSeatsHint', 'Vuốt ngang để chọn ghế')} →
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => setFitToScreen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-outline-variant bg-surface-container-lowest text-xs font-semibold text-on-surface hover:bg-surface-container"
                >
                  {fitToScreen ? <ZoomIconFit /> : <ZoomIconFull />}
                  {fitToScreen ? t('booking.touchSizeView', 'Zoom 100%') : t('booking.fitScreenView', 'Fit Width')}
                </button>
              </div>
              <div
                className="w-full overflow-x-auto touch-pan-x pb-3 no-scrollbar"
                onScroll={() => {
                  if (!hasPanned) setHasPanned(true);
                }}
              >
                <SeatMapGrid
                  seatMap={seatMap}
                  isSelected={isSelected}
                  onSeatToggle={toggleSeat}
                  fitToScreen={fitToScreen}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <SeatLegend />
            {isRealtimeConnected && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {t('booking.realtimeLive', 'Live updates')}
              </span>
            )}
          </div>
        </div>

        {/* Sidebar */}
        <aside className="w-full lg:w-80 shrink-0">
          <div className="sticky top-28 space-y-6">
            {/* Hold countdown — shows after hold is confirmed */}
            <HoldTimer expiresAt={holdExpiresAt} onExpired={handleTimerExpired} />

            {/* Pre-selection countdown — appears only once a seat is selected */}
            {!holdExpiresAt && selectedSeats.length > 0 && (
              <div className={`p-6 rounded-xl shadow-sm border ${preIsUrgent ? 'bg-error/10 border-error/40 text-error' : 'bg-surface-container-low border-outline-variant/20 text-on-surface'}`}>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <Timer className={`w-4 h-4 ${preIsUrgent ? 'text-error' : 'text-primary'}`} />
                    <span className={`text-[10px] font-bold tracking-widest uppercase ${preIsUrgent ? 'text-error' : 'text-on-surface-variant'}`}>
                      {t('booking.selectionTime')}
                    </span>
                  </div>
                  <span className={`text-sm font-mono font-semibold ${preIsUrgent ? 'text-error' : 'text-on-surface-variant'}`}>{preMM}:{preSS}</span>
                </div>
                <div className={`text-3xl font-black tracking-tighter tabular-nums ${preIsUrgent ? 'text-error' : 'text-on-surface'}`}>{preMM}:{preSS}</div>
                <p className={`text-xs mt-2 ${preIsUrgent ? 'text-error/80' : 'text-on-surface-variant'}`}>
                  {t('booking.selectionDesc')}
                </p>
                <div className="mt-4 h-1.5 w-full bg-surface-container-high rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-1000 ${preIsUrgent ? 'bg-error' : 'bg-primary'}`}
                    style={{ width: `${preProgress}%` }}
                  />
                </div>
                {preSeconds === 0 && (
                  <p className="text-xs mt-3 text-error font-medium">{t('booking.timeoutReloading')}</p>
                )}
              </div>
            )}

            {/* Selected seats summary */}
            <div className="bg-surface-container-lowest p-6 rounded-xl border border-outline-variant/10 space-y-6">
              <div>
                <h3 className="text-[10px] font-bold tracking-widest uppercase text-outline mb-4">
                  {t('booking.selectedSeats')}
                </h3>
                <div className="space-y-3">
                  {selectedSeats.length === 0 ? (
                    <p className="text-sm text-on-surface-variant">{t('booking.noSeatsSelected')}</p>
                  ) : (
                    selectedSeats.map((seat) => (
                      <div key={seat.id} className="flex justify-between items-center">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 bg-surface-container-high rounded flex items-center justify-center">
                            <span className="text-xs font-bold text-primary">{seat.label}</span>
                          </div>
                          <span className="text-sm font-medium capitalize">
                            {seat.type === 'vip' ? t('booking.vip') : seat.type === 'couple' ? t('booking.couple') : t('booking.regular')}
                          </span>
                        </div>
                        <span className="text-sm font-semibold text-on-surface">
                          {formatVND(seat.price)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-6 border-t border-outline-variant/20">
                <div className="flex justify-between items-end">
                  <span className="text-sm font-bold uppercase tracking-tight">{t('booking.total')}</span>
                  <span className="text-2xl font-black tracking-tighter text-primary">
                    {formatVND(summary.total)}
                  </span>
                </div>
              </div>

              {holdError && (
                <div className="flex items-start gap-2 bg-error/10 text-error border border-error/30 rounded-lg p-3">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <p className="text-xs font-medium">{holdError}</p>
                </div>
              )}

              <button
                className="w-full py-4 bg-primary text-on-primary font-bold tracking-tight rounded-lg hover:opacity-90 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={handleProceed}
                disabled={selectedSeats.length === 0 || isHolding}
              >
                {isHolding ? t('booking.holdingSeats') : t('booking.proceedToCheckout')}
                {!isHolding && <ArrowRight className="w-4 h-4" />}
              </button>

              <button
                className="w-full py-3 bg-transparent text-on-surface-variant font-semibold tracking-tight rounded-lg border border-outline-variant/30 hover:bg-surface-container-high active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                onClick={() => setShowLeaveConfirm(true)}
                type="button"
              >
                <ArrowLeft className="w-4 h-4" />
                {t('movieDetails.goBack')}
              </button>

              <p className="text-[10px] text-center text-outline leading-relaxed px-4">
                {t('booking.termsAgreement')}
              </p>
            </div>

            {/* Help */}
            <div className="flex items-center gap-4 p-4 bg-surface-container-low rounded-lg">
              <div className="w-10 h-10 rounded-full flex items-center justify-center bg-surface-container-lowest">
                <Info className="w-4 h-4 text-primary" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface">
                  {t('booking.needHelp')}
                </p>
                <p className="text-xs text-on-surface-variant">{t('booking.callUs')}</p>
              </div>
            </div>
          </div>
        </aside>
      </main>

      {/* Mobile sticky bottom checkout bar (< lg) */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface-container-lowest/95 backdrop-blur-md border-t border-outline-variant px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl">
        {holdError && (
          <p className="text-xs font-medium text-error mb-2 line-clamp-2">{holdError}</p>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-on-surface-variant font-medium truncate">
              {selectedSeats.length > 0
                ? selectedSeats.map((s) => s.label).join(', ')
                : t('booking.noSeatsSelected')}
            </p>
            <p className="text-lg font-black tracking-tight text-primary">
              {formatVND(summary.total)}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowLeaveConfirm(true)}
              aria-label={t('movieDetails.goBack')}
              className="w-12 h-12 rounded-xl border border-outline-variant/40 text-on-surface-variant hover:bg-surface-container flex items-center justify-center"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleProceed}
              disabled={selectedSeats.length === 0 || isHolding}
              className="min-h-[48px] px-5 bg-primary text-on-primary font-bold text-sm rounded-xl shadow-lg hover:opacity-90 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>{isHolding ? t('booking.holdingSeats') : t('booking.proceedToCheckout')}</span>
              {!isHolding && <ArrowRight className="w-4 h-4 shrink-0" />}
            </button>
          </div>
        </div>
      </div>

      {/* ── Leave confirmation modal ────────────────────────────────────── */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <div className="bg-surface-container-lowest rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-4 animate-in">
            <h3 className="text-lg font-bold text-on-surface">{t('booking.cancelBookingTitle')}</h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              {holdExpiresAt
                ? t('booking.leaveConfirmHold')
                : t('booking.leaveConfirmSelect')}
            </p>
            <div className="flex gap-3 pt-2">
              <button
                onClick={handleLeaveCancel}
                disabled={isReleasing}
                className="flex-1 py-3 rounded-lg border border-outline-variant text-sm font-semibold text-on-surface-variant hover:bg-surface-container transition-colors disabled:opacity-50"
              >
                {t('booking.stay')}
              </button>
              <button
                onClick={handleLeaveConfirm}
                disabled={isReleasing}
                className="flex-1 py-3 rounded-lg bg-error text-white text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50"
              >
                {isReleasing ? t('booking.canceling') : t('booking.leave')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Recovered dangling seat-hold prompt ─────────────────────────── */}
      {!showLeaveConfirm && recoveredHeldSeats.length > 0 && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <div className="bg-surface-container-lowest rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-on-surface">
              {t('booking.recoveredHoldTitle', 'Unfinished Seat Hold Found')}
            </h3>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              {t('booking.recoveredHoldDesc', {
                seats: recoveredHeldSeats.map((s) => s.label).join(', '),
                defaultValue:
                  'You still have held seats ({{seats}}) for this showtime. Would you like to keep them or discard and release them?',
              })}
            </p>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={discardRecoveredSeats}
                disabled={isDiscardingRecovered}
                className="flex-1 py-3 rounded-lg border border-error/40 text-error text-sm font-semibold hover:bg-error/10 transition-colors disabled:opacity-50"
              >
                {isDiscardingRecovered
                  ? t('booking.releasingSeats', 'Releasing...')
                  : t('booking.discardSeats', 'Discard & Release')}
              </button>
              <button
                type="button"
                onClick={keepRecoveredSeats}
                disabled={isDiscardingRecovered}
                className="flex-1 py-3 rounded-lg bg-primary text-on-primary text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50"
              >
                {t('booking.keepSeats', 'Keep Seats')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function ZoomIconFit() {
  return <Maximize2 className="w-3.5 h-3.5" />;
}

function ZoomIconFull() {
  return <Minimize2 className="w-3.5 h-3.5" />;
}
