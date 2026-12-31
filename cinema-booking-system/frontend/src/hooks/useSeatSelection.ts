import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bookingService } from '../services/bookingService';
import { showtimeService } from '../services/showtimeService';
import { notificationHubService } from '../services/notificationHubService';
import { useAuthStore } from '../store/authStore';
import { useBookingStore } from '../store/bookingStore';
import { useNotificationStore } from '../store/notificationStore';
import { Seat, SeatMap } from '../types/booking';
import { ShowtimeSeatsUpdatedPayload } from '../types/notification';
import { useToast } from '../contexts/ToastContext';
import { applyRealtimeSeatPatch, reconcileFetchedSeatMap } from '../utils/realtimeSeatPatch';

function toNumericUserId(userId?: string | number | null): number | null {
  if (userId == null || userId === '') return null;
  const parsed = Number(userId);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export const useSeatSelection = (showtimeId: string) => {
  const { t } = useTranslation();
  const [seatMap, setSeatMap] = useState<SeatMap | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [isHolding, setIsHolding] = useState(false);
  const [recoveredHeldSeats, setRecoveredHeldSeats] = useState<Seat[]>([]);
  const [recoveredMaxTtlSeconds, setRecoveredMaxTtlSeconds] = useState<number | null>(null);
  const [isDiscardingRecovered, setIsDiscardingRecovered] = useState(false);
  const { addToast } = useToast();
  const isSignalRConnected = useNotificationStore((s) => s.isConnected);
  const currentUserId = useAuthStore((s) => s.user?.id);
  const lastNumericUserIdRef = useRef<number | null>(toNumericUserId(currentUserId));

  const {
    selectedSeats,
    showtimeId: storedShowtimeId,
    holdExpiresAt,
    setSelectedSeats,
    toggleSeat,
    clearSelection,
    setShowtimeId,
    setShowtimeData,
    setHoldExpiresAt,
    setPendingOrder,
  } = useBookingStore();

  const selectedSeatsRef = useRef<Seat[]>(selectedSeats);
  useEffect(() => {
    selectedSeatsRef.current = selectedSeats;
  }, [selectedSeats]);

  const holdExpiresAtRef = useRef<Date | null>(holdExpiresAt);
  useEffect(() => {
    holdExpiresAtRef.current = holdExpiresAt;
  }, [holdExpiresAt]);

  const fetchSeatMap = useCallback(async () => {
    try {
      const [seatData, showtimeData] = await Promise.all([
        bookingService.getSeatMap(showtimeId),
        showtimeService.getShowtime(showtimeId),
      ]);

      const currentSelected = selectedSeatsRef.current;
      const reconciled = reconcileFetchedSeatMap(
        seatData,
        currentSelected,
        currentUserId,
        Boolean(holdExpiresAtRef.current) || currentSelected.length > 0
      );

      setSeatMap(reconciled.nextSeatMap);
      setRecoveredHeldSeats(reconciled.recoveredHeldSeats);
      setRecoveredMaxTtlSeconds(reconciled.recoveredMaxTtlSeconds);
      setShowtimeId(showtimeId);
      setShowtimeData(showtimeData);

      const deselected = [...reconciled.lostSeats, ...reconciled.expiredSeats];
      if (deselected.length > 0) {
        const deselectedIds = new Set(deselected.map((s) => s.numericId));
        for (const seat of deselected) {
          toggleSeat(seat);
        }
        setPendingOrder(null);
        const remainingCount = currentSelected.filter((s) => !deselectedIds.has(s.numericId)).length;
        if (remainingCount === 0) {
          setHoldExpiresAt(null);
        }

        if (reconciled.lostSeats.length > 0) {
          addToast(
            t('booking.seatsTakenRealtime', {
              seats: reconciled.lostSeats.map((s) => s.label).join(', '),
              defaultValue: 'Seats {{seats}} were just taken by another customer.',
            }),
            'error'
          );
        } else if (reconciled.expiredSeats.length > 0) {
          addToast(
            t('booking.seatsExpiredRealtime', {
              seats: reconciled.expiredSeats.map((s) => s.label).join(', '),
              defaultValue: 'Your hold on seats {{seats}} has expired.',
            }),
            'error'
          );
        }
      } else if (reconciled.maxRemainingTtlSeconds != null && reconciled.maxRemainingTtlSeconds > 0) {
        setHoldExpiresAt(new Date(Date.now() + reconciled.maxRemainingTtlSeconds * 1000));
      }
    } catch (err) {
      console.error('Failed to load seat map:', err);
      setError('Unable to load seat map. Please try again.');
    }
  }, [showtimeId, currentUserId, toggleSeat, setPendingOrder, setHoldExpiresAt, setShowtimeId, setShowtimeData, addToast, t]);

  useEffect(() => {
    if (!showtimeId) return;

    const init = async () => {
      setIsLoading(true);
      setError(null);
      setRecoveredHeldSeats([]);
      setRecoveredMaxTtlSeconds(null);
      if (storedShowtimeId !== null && String(storedShowtimeId) !== String(showtimeId)) {
        clearSelection();
        selectedSeatsRef.current = [];
        holdExpiresAtRef.current = null;
      }
      await fetchSeatMap();
      setIsLoading(false);
    };

    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showtimeId]);

  // Re-reconcile once Keycloak UUID resolves to the numeric internal user ID
  useEffect(() => {
    const numericId = toNumericUserId(currentUserId);
    if (!showtimeId || numericId == null || lastNumericUserIdRef.current === numericId) return;
    lastNumericUserIdRef.current = numericId;
    void fetchSeatMap();
  }, [showtimeId, currentUserId, fetchSeatMap]);

  useEffect(() => {
    const numericShowtimeId = Number(showtimeId);
    if (!numericShowtimeId) return;

    void notificationHubService.subscribeShowtime(numericShowtimeId);

    const handleSeatStatusChanged = (e: Event) => {
      const detail = (e as CustomEvent<ShowtimeSeatsUpdatedPayload>).detail;
      if (!detail || Number(detail.showtimeId) !== numericShowtimeId) return;

      const currentSelected = selectedSeatsRef.current;
      let removedSeats: Seat[] = [];
      let expiredSeats: Seat[] = [];

      setSeatMap((prev) => {
        if (!prev) return prev;
        const result = applyRealtimeSeatPatch(prev, currentSelected, detail, currentUserId);
        removedSeats = result.lostSeats;
        expiredSeats = result.expiredSeats;
        return result.nextSeatMap;
      });

      if (detail.seats && detail.seats.length > 0) {
        const releasedOrSoldIds = new Set(
          detail.seats
            .filter((s) => s.status !== 'holding')
            .map((s) => Number(s.seatId))
        );
        if (releasedOrSoldIds.size > 0) {
          setRecoveredHeldSeats((prev) =>
            prev.length === 0 ? prev : prev.filter((s) => !releasedOrSoldIds.has(Number(s.numericId)))
          );
        }
      }

      const deselected = [...removedSeats, ...expiredSeats];
      if (deselected.length > 0) {
        const deselectedIds = new Set(deselected.map((s) => s.numericId));
        for (const seat of deselected) {
          toggleSeat(seat);
        }
        setPendingOrder(null);
        const remainingCount = currentSelected.filter((s) => !deselectedIds.has(s.numericId)).length;
        if (remainingCount === 0) {
          setHoldExpiresAt(null);
        }

        if (removedSeats.length > 0) {
          addToast(
            t('booking.seatsTakenRealtime', {
              seats: removedSeats.map((s) => s.label).join(', '),
              defaultValue: 'Seats {{seats}} were just taken by another customer.',
            }),
            'error'
          );
        } else if (expiredSeats.length > 0) {
          addToast(
            t('booking.seatsExpiredRealtime', {
              seats: expiredSeats.map((s) => s.label).join(', '),
              defaultValue: 'Your hold on seats {{seats}} has expired.',
            }),
            'error'
          );
        }
      }
    };

    const handleReconnected = () => {
      void fetchSeatMap();
    };

    window.addEventListener('cinema-seat-status-changed', handleSeatStatusChanged);
    window.addEventListener('cinema-signalr-reconnected', handleReconnected);

    return () => {
      window.removeEventListener('cinema-seat-status-changed', handleSeatStatusChanged);
      window.removeEventListener('cinema-signalr-reconnected', handleReconnected);
      void notificationHubService.unsubscribeShowtime(numericShowtimeId);
    };
  }, [showtimeId, currentUserId, toggleSeat, setPendingOrder, setHoldExpiresAt, addToast, fetchSeatMap, t]);

  // Fallback polling only when SignalR is disconnected
  useEffect(() => {
    if (!showtimeId || isSignalRConnected) return;
    const intervalId = setInterval(() => {
      fetchSeatMap();
    }, 30000);
    return () => clearInterval(intervalId);
  }, [showtimeId, isSignalRConnected, fetchSeatMap]);

  const summary = useMemo(() => {
    const subtotal = selectedSeats.reduce((sum, seat) => sum + seat.price, 0);
    return { subtotal, total: subtotal };
  }, [selectedSeats]);

  const isSelected = useCallback(
    (seat: Seat) => selectedSeats.some((item) => item.id === seat.id),
    [selectedSeats]
  );

  const handleToggleSeat = useCallback(
    async (seat: Seat) => {
      try {
        const isCurrentlySelected = selectedSeats.some((s) => s.id === seat.id);

        if (isCurrentlySelected) {
          await bookingService.releaseHeldSeats(showtimeId, [seat.numericId]);
          toggleSeat(seat);
          setPendingOrder(null);
          if (selectedSeats.length === 1) {
            setHoldExpiresAt(null);
          }
        } else {
          const maxSeats = 6;
          const currentPhysicalCount = selectedSeats.reduce(
            (total, s) => total + (s.type === 'couple' ? 2 : 1),
            0
          );
          const addingPhysicalCount = seat.type === 'couple' ? 2 : 1;

          if (currentPhysicalCount + addingPhysicalCount > maxSeats) {
            throw new Error(`Booking limit exceeded. You can select a maximum of ${maxSeats} physical seats.`);
          }

          await bookingService.holdSeats(showtimeId, [seat.numericId]);
          toggleSeat(seat);
          setPendingOrder(null);
          setHoldExpiresAt(new Date(Date.now() + 10 * 60 * 1000));
        }
      } catch (err: any) {
        const msg =
          err?.response?.data?.message ||
          err?.message ||
          'Could not update seat status. It may have just been taken.';
        addToast(msg, 'error');
        // Reload seat map to show the actual status of the seat
        fetchSeatMap();
      }
    },
    [selectedSeats, showtimeId, toggleSeat, setHoldExpiresAt, setPendingOrder, addToast, fetchSeatMap]
  );

  /** Call POST /showtimes/{id}/hold for all currently selected seats */
  const holdSelectedSeats = useCallback(async (): Promise<boolean> => {
    if (selectedSeats.length === 0) {
      setHoldError('Please select at least one seat.');
      return false;
    }
    setIsHolding(true);
    setHoldError(null);
    try {
      const seatIds = selectedSeats.map((s) => s.numericId);
      await bookingService.holdSeats(showtimeId, seatIds);
      // Hold is 10 minutes from now
      setHoldExpiresAt(new Date(Date.now() + 10 * 60 * 1000));
      return true;
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string; errorCode?: string } } };
      const msg =
        axiosErr?.response?.data?.message ||
        'Could not hold seats. They may have just been taken.';
      setHoldError(msg);
      return false;
    } finally {
      setIsHolding(false);
    }
  }, [selectedSeats, showtimeId, setHoldExpiresAt]);

  const keepRecoveredSeats = useCallback(() => {
    if (recoveredHeldSeats.length === 0) return;

    const recoveredIds = new Set(recoveredHeldSeats.map((s) => Number(s.numericId)));
    const nextSelected: Seat[] = recoveredHeldSeats.map((s) => ({ ...s, status: 'selected' }));
    setSelectedSeats(nextSelected);
    const ttlMs =
      recoveredMaxTtlSeconds != null && recoveredMaxTtlSeconds > 0
        ? recoveredMaxTtlSeconds * 1000
        : 10 * 60 * 1000;
    setHoldExpiresAt(new Date(Date.now() + ttlMs));
    setSeatMap((prev) => {
      if (!prev) return prev;
      return {
        rows: prev.rows.map((row) => ({
          ...row,
          seats: row.seats.map((seat) =>
            recoveredIds.has(Number(seat.numericId)) && seat.status === 'holding'
              ? { ...seat, status: 'available' as const }
              : seat
          ),
        })),
      };
    });
    setRecoveredHeldSeats([]);
    setRecoveredMaxTtlSeconds(null);
  }, [recoveredHeldSeats, recoveredMaxTtlSeconds, setSelectedSeats, setHoldExpiresAt]);

  const discardRecoveredSeats = useCallback(async () => {
    if (recoveredHeldSeats.length === 0) return;
    setIsDiscardingRecovered(true);
    try {
      await bookingService.releaseHeldSeats(
        showtimeId,
        recoveredHeldSeats.map((s) => s.numericId)
      );
    } catch (err) {
      console.warn('Failed to release recovered held seats:', err);
    } finally {
      setRecoveredHeldSeats([]);
      setRecoveredMaxTtlSeconds(null);
      setIsDiscardingRecovered(false);
      await fetchSeatMap();
    }
  }, [recoveredHeldSeats, showtimeId, fetchSeatMap]);

  return {
    seatMap,
    selectedSeats,
    isSelected,
    toggleSeat: handleToggleSeat,
    summary,
    isLoading,
    error,
    holdSelectedSeats,
    isHolding,
    holdError,
    isRealtimeConnected: isSignalRConnected,
    recoveredHeldSeats,
    isDiscardingRecovered,
    keepRecoveredSeats,
    discardRecoveredSeats,
  };
};
