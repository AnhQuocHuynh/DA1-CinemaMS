import { describe, it, expect } from 'vitest';
import { Seat, SeatMap } from '../../types/booking';
import { applyRealtimeSeatPatch, reconcileFetchedSeatMap } from '../../utils/realtimeSeatPatch';

const makeSeat = (
  id: number,
  status: Seat['status'] = 'available',
  isPathway = false,
  heldByUserId: number | null = null,
  holdTtlSeconds: number | null = null
): Seat => ({
  id: String(id),
  numericId: id,
  label: `A${id}`,
  row: 'A',
  number: id,
  status,
  type: 'standard',
  columnSpan: 1,
  price: 85000,
  isPathway,
  heldByUserId,
  holdTtlSeconds,
});

const makeMap = (seats: Seat[]): SeatMap => ({
  rows: [{ rowLabel: 'A', seats }],
});

describe('applyRealtimeSeatPatch', () => {
  it('updates seat status for unselected seats and preserves pathway seats', () => {
    const map = makeMap([makeSeat(1), makeSeat(2, 'available', true)]);
    const result = applyRealtimeSeatPatch(
      map,
      [],
      {
        showtimeId: 10,
        eventType: 'HELD',
        seats: [
          { seatId: 1, status: 'holding', heldByUserId: 99, holdTtlSeconds: 600 },
          { seatId: 2, status: 'sold' },
        ],
      },
      7
    );

    expect(result.changed).toBe(true);
    expect(result.nextSeatMap.rows[0].seats[0].status).toBe('holding');
    expect(result.nextSeatMap.rows[0].seats[1].status).toBe('available');
    expect(result.lostSeats).toEqual([]);
  });

  it('keeps own selected held seats selectable while flagging seats held/sold by another user as lost', () => {
    const ownSeat = makeSeat(1, 'available');
    const contestedSeat = makeSeat(2, 'available');
    const soldSeat = makeSeat(3, 'available');
    const map = makeMap([ownSeat, contestedSeat, soldSeat]);

    const result = applyRealtimeSeatPatch(
      map,
      [ownSeat, contestedSeat, soldSeat],
      {
        showtimeId: 10,
        eventType: 'HELD',
        seats: [
          { seatId: 1, status: 'holding', heldByUserId: 7, holdTtlSeconds: 600 },
          { seatId: 2, status: 'holding', heldByUserId: 88, holdTtlSeconds: 600 },
          { seatId: 3, status: 'sold', heldByUserId: null, holdTtlSeconds: null },
        ],
      },
      7
    );

    expect(result.nextSeatMap.rows[0].seats[0].status).toBe('available');
    expect(result.nextSeatMap.rows[0].seats[1].status).toBe('holding');
    expect(result.nextSeatMap.rows[0].seats[2].status).toBe('sold');
    expect(result.lostSeats.map((s) => s.numericId)).toEqual([2, 3]);
  });

  it('reports expired holds on currently selected seats via expiredSeats', () => {
    const ownSeat = makeSeat(1, 'available');
    const map = makeMap([ownSeat]);

    const result = applyRealtimeSeatPatch(
      map,
      [ownSeat],
      {
        showtimeId: 10,
        eventType: 'EXPIRED',
        seats: [{ seatId: 1, status: 'available' }],
      },
      7
    );

    expect(result.expiredSeats.map((s) => s.numericId)).toEqual([1]);
    expect(result.lostSeats).toEqual([]);
  });
});

describe('reconcileFetchedSeatMap', () => {
  it('keeps own active hold selectable and reports remaining server TTL', () => {
    const ownSelected = makeSeat(1, 'selected');
    const fetchedMap = makeMap([makeSeat(1, 'holding', false, 7, 420)]);

    const result = reconcileFetchedSeatMap(fetchedMap, [ownSelected], 7, true);

    expect(result.lostSeats).toEqual([]);
    expect(result.expiredSeats).toEqual([]);
    expect(result.maxRemainingTtlSeconds).toBe(420);
    expect(result.nextSeatMap.rows[0].seats[0].status).toBe('available');
  });

  it('marks seats grabbed by another user or sold as lostSeats', () => {
    const takenSeat = makeSeat(1, 'selected');
    const soldSeat = makeSeat(2, 'selected');
    const fetchedMap = makeMap([makeSeat(1, 'holding', false, 88, 590), makeSeat(2, 'sold')]);

    const result = reconcileFetchedSeatMap(fetchedMap, [takenSeat, soldSeat], 7, true);

    expect(result.lostSeats.map((s) => s.numericId)).toEqual([1, 2]);
    expect(result.expiredSeats).toEqual([]);
    expect(result.nextSeatMap.rows[0].seats[0].status).toBe('holding');
    expect(result.nextSeatMap.rows[0].seats[1].status).toBe('sold');
  });

  it('marks previously held seats that reverted to available as expiredSeats', () => {
    const expiredSeat = makeSeat(1, 'selected');
    const fetchedMap = makeMap([makeSeat(1, 'available')]);

    const result = reconcileFetchedSeatMap(fetchedMap, [expiredSeat], 7, true);

    expect(result.expiredSeats.map((s) => s.numericId)).toEqual([1]);
    expect(result.lostSeats).toEqual([]);
  });

  it('does not falsely mark own held seats as lost when currentUserId is a non-numeric Keycloak UUID', () => {
    const ownSelected = makeSeat(1, 'selected');
    const uuid = '550e8400-e29b-41d4-a716-446655440000';

    const realtimeResult = applyRealtimeSeatPatch(
      makeMap([ownSelected]),
      [ownSelected],
      {
        showtimeId: 10,
        eventType: 'HELD',
        seats: [{ seatId: 1, status: 'holding', heldByUserId: 7, holdTtlSeconds: 500 }],
      },
      uuid
    );
    expect(realtimeResult.lostSeats).toEqual([]);
    expect(realtimeResult.nextSeatMap.rows[0].seats[0].status).toBe('available');

    const fetchResult = reconcileFetchedSeatMap(
      makeMap([makeSeat(1, 'holding', false, 7, 450)]),
      [ownSelected],
      uuid,
      true
    );
    expect(fetchResult.lostSeats).toEqual([]);
    expect(fetchResult.maxRemainingTtlSeconds).toBe(450);
    expect(fetchResult.nextSeatMap.rows[0].seats[0].status).toBe('available');
  });

  it('returns recoveredHeldSeats and max TTL for dangling holds owned by currentUserId when selectedSeats is empty', () => {
    const fetchedMap = makeMap([
      makeSeat(1, 'holding', false, 7, 320),
      makeSeat(2, 'holding', false, 7, 480),
      makeSeat(3, 'holding', false, 99, 550),
      makeSeat(4, 'available'),
      makeSeat(5, 'holding', true, 7, 600),
    ]);

    const result = reconcileFetchedSeatMap(fetchedMap, [], 7, false);

    expect(result.recoveredHeldSeats.map((s) => s.numericId)).toEqual([1, 2]);
    expect(result.recoveredMaxTtlSeconds).toBe(480);
    expect(result.lostSeats).toEqual([]);
    expect(result.expiredSeats).toEqual([]);
  });
});
