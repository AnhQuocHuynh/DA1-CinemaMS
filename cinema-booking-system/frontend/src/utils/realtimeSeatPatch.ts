import { Seat, SeatMap } from '../types/booking';
import { SeatStatusChangePayload, ShowtimeSeatsUpdatedPayload } from '../types/notification';

function parseNumericUserId(userId?: string | number | null): number | null {
  if (userId == null || userId === '') return null;
  const parsed = Number(userId);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export interface RealtimeSeatPatchResult {
  nextSeatMap: SeatMap;
  lostSeats: Seat[];
  expiredSeats: Seat[];
  changed: boolean;
}

export function applyRealtimeSeatPatch(
  seatMap: SeatMap,
  selectedSeats: Seat[],
  update: ShowtimeSeatsUpdatedPayload,
  currentUserId?: string | number | null
): RealtimeSeatPatchResult {
  if (!update.seats || update.seats.length === 0) {
    return { nextSeatMap: seatMap, lostSeats: [], expiredSeats: [], changed: false };
  }

  const numericCurrentUserId = parseNumericUserId(currentUserId);

  const changesBySeatId = new Map<number, SeatStatusChangePayload>();
  for (const change of update.seats) {
    changesBySeatId.set(Number(change.seatId), change);
  }

  const selectedById = new Map<number, Seat>();
  for (const seat of selectedSeats) {
    selectedById.set(Number(seat.numericId), seat);
  }

  const lostSeats: Seat[] = [];
  const expiredSeats: Seat[] = [];
  let changed = false;

  const nextRows = seatMap.rows.map((row) => {
    let rowChanged = false;
    const nextSeats = row.seats.map((seat) => {
      if (seat.isPathway) {
        return seat;
      }

      const change = changesBySeatId.get(Number(seat.numericId));
      if (!change) {
        return seat;
      }

      const selectedSeat = selectedById.get(Number(seat.numericId));
      let nextStatus: Seat['status'] = change.status;

      if (selectedSeat) {
        const heldBySomeoneElse =
          change.status === 'holding' &&
          change.heldByUserId != null &&
          numericCurrentUserId != null &&
          Number(change.heldByUserId) !== numericCurrentUserId;

        if (change.status === 'sold' || heldBySomeoneElse) {
          lostSeats.push(selectedSeat);
        } else if (change.status === 'available' && update.eventType === 'EXPIRED') {
          expiredSeats.push(selectedSeat);
        } else if (change.status === 'holding') {
          // Keep current user's held seats selectable in the UI
          nextStatus = 'available';
        }
      }

      if (seat.status === nextStatus) {
        return seat;
      }

      rowChanged = true;
      changed = true;
      return { ...seat, status: nextStatus };
    });

    return rowChanged ? { ...row, seats: nextSeats } : row;
  });

  if (!changed) {
    return { nextSeatMap: seatMap, lostSeats, expiredSeats, changed: false };
  }

  return {
    nextSeatMap: { rows: nextRows },
    lostSeats,
    expiredSeats,
    changed: true,
  };
}

export interface FetchReconciliationResult {
  nextSeatMap: SeatMap;
  lostSeats: Seat[];
  expiredSeats: Seat[];
  maxRemainingTtlSeconds: number | null;
  recoveredHeldSeats: Seat[];
  recoveredMaxTtlSeconds: number | null;
}

export function reconcileFetchedSeatMap(
  seatMap: SeatMap,
  selectedSeats: Seat[],
  currentUserId?: string | number | null,
  hasActiveHold = false
): FetchReconciliationResult {
  const numericCurrentUserId = parseNumericUserId(currentUserId);

  const selectedIds = new Set<number>();
  for (const sel of selectedSeats) {
    selectedIds.add(Number(sel.numericId));
  }

  const latestBySeatId = new Map<number, Seat>();
  const recoveredHeldSeats: Seat[] = [];
  let recoveredMaxTtlSeconds: number | null = null;

  for (const row of seatMap.rows) {
    for (const seat of row.seats) {
      const numericId = Number(seat.numericId);
      latestBySeatId.set(numericId, seat);

      if (
        !seat.isPathway &&
        !selectedIds.has(numericId) &&
        seat.status === 'holding' &&
        numericCurrentUserId != null &&
        seat.heldByUserId != null &&
        Number(seat.heldByUserId) === numericCurrentUserId
      ) {
        recoveredHeldSeats.push(seat);
        if (seat.holdTtlSeconds != null && seat.holdTtlSeconds > 0) {
          recoveredMaxTtlSeconds =
            recoveredMaxTtlSeconds == null
              ? seat.holdTtlSeconds
              : Math.max(recoveredMaxTtlSeconds, seat.holdTtlSeconds);
        }
      }
    }
  }

  const lostSeats: Seat[] = [];
  const expiredSeats: Seat[] = [];
  const ownedHoldSeatIds = new Set<number>();
  let maxRemainingTtlSeconds: number | null = null;

  for (const sel of selectedSeats) {
    const latest = latestBySeatId.get(Number(sel.numericId));
    if (!latest || latest.status === 'sold') {
      lostSeats.push(sel);
      continue;
    }

    if (latest.status === 'holding') {
      const heldByOther =
        latest.heldByUserId != null &&
        numericCurrentUserId != null &&
        Number(latest.heldByUserId) !== numericCurrentUserId;

      if (heldByOther) {
        lostSeats.push(sel);
      } else {
        ownedHoldSeatIds.add(Number(sel.numericId));
        if (latest.holdTtlSeconds != null && latest.holdTtlSeconds > 0) {
          maxRemainingTtlSeconds =
            maxRemainingTtlSeconds == null
              ? latest.holdTtlSeconds
              : Math.max(maxRemainingTtlSeconds, latest.holdTtlSeconds);
        }
      }
      continue;
    }

    if (latest.status === 'available' && hasActiveHold) {
      expiredSeats.push(sel);
    }
  }

  if (ownedHoldSeatIds.size === 0) {
    return {
      nextSeatMap: seatMap,
      lostSeats,
      expiredSeats,
      maxRemainingTtlSeconds,
      recoveredHeldSeats,
      recoveredMaxTtlSeconds,
    };
  }

  const nextRows = seatMap.rows.map((row) => {
    let rowChanged = false;
    const nextSeats = row.seats.map((seat) => {
      if (ownedHoldSeatIds.has(Number(seat.numericId)) && seat.status === 'holding') {
        rowChanged = true;
        return { ...seat, status: 'available' as const };
      }
      return seat;
    });
    return rowChanged ? { ...row, seats: nextSeats } : row;
  });

  return {
    nextSeatMap: { rows: nextRows },
    lostSeats,
    expiredSeats,
    maxRemainingTtlSeconds,
    recoveredHeldSeats,
    recoveredMaxTtlSeconds,
  };
}
