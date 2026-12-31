/**
 * scheduleUtils.ts
 * Pure utility functions and algorithms for the Auto Showtime Creator.
 * Uses dayjs for all date/time arithmetic. No React dependencies.
 */

import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import duration from 'dayjs/plugin/duration';
import {
  AutoFillOptions,
  DayType,
  MultiDayConfig,
  ScheduleCarryState,
  ScheduleConstraints,
  ScheduledMovie,
  ShowtimeBlock,
} from '../types/schedule';

dayjs.extend(customParseFormat);
dayjs.extend(duration);

// ── Colour palette ────────────────────────────────────────────────────────────

/** Tailwind bg-* classes assigned round-robin to movies in the pool. */
export const COLOUR_CLASSES = [
  'bg-primary',
  'bg-violet-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-cyan-500',
  'bg-fuchsia-500',
  'bg-lime-500',
] as const;

// ── Time conversion helpers ───────────────────────────────────────────────────

/** Parse an "HH:mm" string into total minutes since midnight. */
export function toMinutes(hhmm: string): number {
  const t = dayjs(hhmm, 'HH:mm');
  return t.hour() * 60 + t.minute();
}

/** Format total minutes since midnight back to "HH:mm" (wraps cleanly at 24h). */
export function toHHMM(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return dayjs().hour(h).minute(m).format('HH:mm');
}

/**
 * Compute the open and close minutes from midnight.
 * If closeTime <= openTime, closeTime crosses midnight into the next day (+1440 min).
 */
export function getOperatingRange(
  openHHMM: string,
  closeHHMM: string
): { open: number; close: number; totalMinutes: number } {
  const open = toMinutes(openHHMM);
  let close = toMinutes(closeHHMM);
  if (close <= open) {
    close += 1440;
  }
  return { open, close, totalMinutes: close - open };
}

/**
 * Combine a YYYY-MM-DD date string with an HH:mm time string and optional dayOffset
 * into a full ISO 8601 datetime string (seconds set to :00).
 */
export function toISO(date: string, hhmm: string, dayOffset = 0): string {
  const base = dayjs(`${date} ${hhmm}`, 'YYYY-MM-DD HH:mm');
  return base.add(dayOffset, 'day').format('YYYY-MM-DDTHH:mm:ss');
}

/**
 * Add `minutes` to an "HH:mm" string and return a new "HH:mm".
 */
export function addMinutes(hhmm: string, minutes: number): string {
  return toHHMM(toMinutes(hhmm) + minutes);
}

// ── Free Slot Helper ──────────────────────────────────────────────────────────

export interface TimeSlot {
  start: number; // minutes from midnight
  end: number;   // minutes from midnight
}

/**
 * Compute available unreserved intervals between open and close,
 * subtracting all locked blocks (events, existing showtimes).
 * Handles overnight / 24h ranges where close > 1440 min.
 */
export function computeFreeSlots(
  open: number,
  close: number,
  lockedBlocks: ShowtimeBlock[]
): TimeSlot[] {
  const sortedLocked = [...lockedBlocks]
    .map((b) => {
      let start: number;
      let end: number;
      if (typeof b.offsetMinutes === 'number' && b.offsetMinutes >= 0) {
        start = open + b.offsetMinutes;
        end = start + b.totalMinutes;
      } else {
        start = toMinutes(b.startTime);
        end = toMinutes(b.endTime);
        if (close > 1440 && start < open && start + 1440 < close) {
          start += 1440;
          end += 1440;
        } else if (end <= start) {
          end += 1440;
        }
      }
      return { start, end };
    })
    .sort((a, b) => a.start - b.start);

  const slots: TimeSlot[] = [];
  let cursor = open;

  for (const locked of sortedLocked) {
    if (locked.end <= cursor) continue;
    if (locked.start >= close) break;

    if (locked.start > cursor) {
      slots.push({
        start: cursor,
        end: Math.min(locked.start, close),
      });
    }
    cursor = Math.max(cursor, locked.end);
  }

  if (cursor < close) {
    slots.push({ start: cursor, end: close });
  }

  return slots;
}

/**
 * Split or remove free slots when a new block is placed.
 */
export function subtractIntervalFromSlots(
  slots: TimeSlot[],
  occupiedStart: number,
  occupiedEnd: number
): TimeSlot[] {
  const result: TimeSlot[] = [];

  for (const slot of slots) {
    if (occupiedEnd <= slot.start || occupiedStart >= slot.end) {
      // No overlap
      result.push(slot);
    } else {
      // Overlaps
      if (occupiedStart > slot.start) {
        result.push({ start: slot.start, end: occupiedStart });
      }
      if (occupiedEnd < slot.end) {
        result.push({ start: occupiedEnd, end: slot.end });
      }
    }
  }

  return result.sort((a, b) => a.start - b.start);
}

// ── Weekday / Weekend & Multi-Day Helpers ─────────────────────────────────────

/**
 * Determine whether a YYYY-MM-DD date falls on a peak weekend day (Fri–Sun).
 * Mon–Thu = weekday (balanced catalog rotation); Fri–Sun = weekend (peak demand).
 */
export function isWeekendDate(dateStr: string): boolean {
  const day = dayjs(dateStr, 'YYYY-MM-DD').day();
  return day === 0 || day === 5 || day === 6; // Sun, Fri, Sat
}

/** Resolve day type for an optional YYYY-MM-DD date string. */
export function getDayType(dateStr?: string): DayType {
  return dateStr && isWeekendDate(dateStr) ? 'weekend' : 'weekday';
}

/**
 * Apply weekend operating/golden hour overrides when `weekendProfile.enabled`
 * is true and `dateStr` falls on Friday, Saturday, or Sunday.
 */
export function resolveEffectiveConstraints(
  constraints: ScheduleConstraints,
  dateStr?: string
): ScheduleConstraints {
  if (dateStr && constraints.weekendProfile?.enabled && isWeekendDate(dateStr)) {
    return {
      ...constraints,
      openTime: constraints.weekendProfile.openTime || constraints.openTime,
      closeTime: constraints.weekendProfile.closeTime || constraints.closeTime,
      goldenHoursStart: constraints.weekendProfile.goldenHoursStart || constraints.goldenHoursStart,
      goldenHoursEnd: constraints.weekendProfile.goldenHoursEnd || constraints.goldenHoursEnd,
    };
  }
  return constraints;
}

/** Create an empty multi-day carry state for cross-day fairness tracking. */
export function createInitialCarryState(): ScheduleCarryState {
  return {
    screeningCounts: {},
    smoothWeights: {},
    dayIndex: 0,
  };
}

function getEffectiveWeight(
  movie: ScheduledMovie,
  dayType: DayType,
  useWeekendWeighting: boolean
): number {
  const p = Math.max(1, Math.min(3, movie.priority));
  if (!useWeekendWeighting) {
    return p;
  }
  if (dayType === 'weekend') {
    if (movie.isHot && p === 3) return 8;
    if (movie.isHot || p === 3) return 6;
    if (p === 2) return 3;
    return 1;
  }
  // weekday: balanced catalog rotation
  if (p === 3) return 4;
  if (p === 2) return 3;
  return 2;
}

// ── 5-Phase Auto-Fill Scheduling Algorithm ────────────────────────────────────

/**
 * 5-Phase Heuristic Scheduling Algorithm:
 * 1. Free Slot Discovery (Locked block protection).
 * 2. Golden Hour Dual-Screening Optimization (Backward-Shift Heuristic, day-aware rotation).
 * 3. Unshown-First + Smooth Weighted Round-Robin (SWRR) Catalog Distribution with multi-day carry state.
 * 4. Knapsack Best-Fit Gap-Filling.
 * 5. Multi-Room Stagger Offset & Conflict Verification.
 *
 * @param selectedMovies  Movies in the pool with priority and duration.
 * @param constraints     Operating window, buffers, golden hours, pre-shift limit, weekend overrides.
 * @param lockedBlocks    Immovable existing blocks.
 * @param roomIndex       Optional index of the room in theater for stagger calculation.
 * @param options         Optional date, dayType override, and multi-day carry state.
 */
export function runAutoFill(
  selectedMovies: ScheduledMovie[],
  constraints: ScheduleConstraints,
  lockedBlocks: ShowtimeBlock[],
  roomIndex = 0,
  options?: AutoFillOptions
): ShowtimeBlock[] {
  if (!selectedMovies.length) return [];

  const effectiveConstraints = resolveEffectiveConstraints(constraints, options?.date);
  const dayType: DayType = options?.dayType ?? getDayType(options?.date);
  const useWeekendWeighting = Boolean(
    options?.dayType || (options?.date && constraints.weekendProfile?.enabled)
  );
  const carry = options?.carryState;
  const dayIndex = carry?.dayIndex ?? 0;

  const buffer = effectiveConstraints.cleaningTimeMinutes + effectiveConstraints.adsTimeMinutes;
  const { open, close } = getOperatingRange(
    effectiveConstraints.openTime,
    effectiveConstraints.closeTime
  );

  let goldenStart = toMinutes(effectiveConstraints.goldenHoursStart || '18:30');
  let goldenEnd = toMinutes(effectiveConstraints.goldenHoursEnd || '21:30');
  if (goldenEnd <= goldenStart) {
    goldenEnd += 1440;
  }
  if (goldenStart < open && close > 1440 && goldenStart + 1440 < close) {
    goldenStart += 1440;
    goldenEnd += 1440;
  }

  const maxPreShift = effectiveConstraints.maxPreShiftMinutes ?? 45;
  const staggerOffset = roomIndex * (effectiveConstraints.staggerOffsetMinutes ?? 0);

  // Staggered open time for this specific room
  const effectiveOpen = Math.min(open + staggerOffset, close);

  // Minimum duration required for any movie block
  const minMovieDuration = Math.min(...selectedMovies.map((m) => m.durationMinutes));
  const minBlockTime = minMovieDuration + buffer;

  // Fairness / SWRR tracking initialized from optional carry state
  const counts: Record<number, number> = { ...(carry?.screeningCounts ?? {}) };
  const smoothWeights: Record<number, number> = { ...(carry?.smoothWeights ?? {}) };
  const weightsById: Record<number, number> = {};
  let totalWeight = 0;

  for (const movie of selectedMovies) {
    if (counts[movie.id] === undefined) counts[movie.id] = 0;
    if (smoothWeights[movie.id] === undefined) smoothWeights[movie.id] = 0;
    const w = getEffectiveWeight(movie, dayType, useWeekendWeighting);
    weightsById[movie.id] = w;
    totalWeight += w;
  }

  const creditPlacement = (movie: ScheduledMovie) => {
    counts[movie.id] = (counts[movie.id] ?? 0) + 1;
    for (const m of selectedMovies) {
      smoothWeights[m.id] = (smoothWeights[m.id] ?? 0) + weightsById[m.id];
    }
    smoothWeights[movie.id] -= totalWeight;
  };

  // ── Phase 1: Free Slot Discovery ───────────────────────────────────────────
  let freeSlots = computeFreeSlots(effectiveOpen, close, lockedBlocks)
    .filter((slot) => slot.end - slot.start >= minBlockTime);

  const generatedBlocks: Array<Omit<ShowtimeBlock, 'id' | 'isConflict'>> = [];
  const placedGolden: Array<{ startMin: number; endMin: number; movieId: number }> = [];

  // Helper to record a Phase 2 block, credit SWRR, and carve out its time from free slots
  const recordBlock = (movie: ScheduledMovie, startMin: number) => {
    const totalBlock = movie.durationMinutes + buffer;
    const endMin = startMin + totalBlock;

    generatedBlocks.push({
      movieId: movie.id,
      title: movie.title,
      startTime: toHHMM(startMin),
      endTime: toHHMM(endMin),
      totalMinutes: totalBlock,
      movieDurationMinutes: movie.durationMinutes,
      colorClass: movie.colorClass,
      isLocked: false,
      offsetMinutes: startMin - open,
    });

    placedGolden.push({ startMin, endMin, movieId: movie.id });
    creditPlacement(movie);

    freeSlots = subtractIntervalFromSlots(freeSlots, startMin, endMin)
      .filter((slot) => slot.end - slot.start >= minBlockTime);
  };

  const appendBlock = (movie: ScheduledMovie, startMin: number) => {
    const totalBlock = movie.durationMinutes + buffer;
    const endMin = startMin + totalBlock;

    generatedBlocks.push({
      movieId: movie.id,
      title: movie.title,
      startTime: toHHMM(startMin),
      endTime: toHHMM(endMin),
      totalMinutes: totalBlock,
      movieDurationMinutes: movie.durationMinutes,
      colorClass: movie.colorClass,
      isLocked: false,
      offsetMinutes: startMin - open,
    });
  };

  // ── Phase 2: Golden Hour Dual-Screening (Backward-Shift Heuristic) ───────────
  // Find prime movies (Priority 3 or isHot), followed by next-best movies in catalog
  const primeMovies = selectedMovies.filter((m) => m.priority === 3 || m.isHot);
  const otherMovies = selectedMovies
    .filter((m) => !primeMovies.includes(m))
    .sort((a, b) => b.priority - a.priority);

  let m1: ScheduledMovie | undefined;
  let m2: ScheduledMovie | undefined;

  if (!carry) {
    // Preserve deterministic single-day selection order
    const topMovies = [...primeMovies, ...otherMovies];
    if (topMovies.length > 0) {
      m1 = topMovies[0];
      m2 = topMovies[1] || topMovies[0];
    }
  } else {
    // Multi-day rotation: keep Hot/P3 anchored while alternating order / cycling >2 hot films
    if (primeMovies.length >= 2) {
      m1 = primeMovies[dayIndex % primeMovies.length];
      m2 = primeMovies[(dayIndex + 1) % primeMovies.length];
    } else if (primeMovies.length === 1) {
      m1 = primeMovies[0];
      if (otherMovies.length > 0) {
        if (dayType === 'weekend') {
          const maxP = otherMovies[0].priority;
          const secondaryPool = otherMovies.filter((m) => m.priority === maxP);
          m2 = secondaryPool[dayIndex % secondaryPool.length];
        } else {
          m2 = otherMovies[dayIndex % otherMovies.length];
        }
      } else {
        m2 = m1;
      }
    } else if (otherMovies.length > 0) {
      m1 = otherMovies[dayIndex % otherMovies.length];
      m2 = otherMovies.length > 1 ? otherMovies[(dayIndex + 1) % otherMovies.length] : m1;
    }
  }

  if (m1 && m2) {
    const b1 = m1.durationMinutes + buffer;
    const b2 = m2.durationMinutes + buffer;

    // Find a free slot that intersects the prime evening timeframe
    const earliestPreShiftStart = Math.max(effectiveOpen, goldenStart - maxPreShift);
    const goldenSlot = freeSlots.find(
      (slot) => slot.start < goldenEnd && slot.end > earliestPreShiftStart && slot.end - slot.start >= b1
    );

    if (goldenSlot) {
      let placedDual = false;

      // Strategy 2A: Backward-Shift Lookback
      // Anchor Movie 2 around prime post-dinner sweet spot (e.g. 19:45 - 20:15)
      const earliestAllowed = Math.max(goldenSlot.start, earliestPreShiftStart);
      const idealM2Start = Math.max(
        goldenStart,
        Math.min(goldenStart + 90, goldenEnd - b2 + 30)
      );
      // Determine Movie 1 start: shifted back from ideal M2, bounded by earliestAllowed
      const shiftedM1Start = Math.max(earliestAllowed, idealM2Start - b1);
      const actualM2Start = shiftedM1Start + b1;

      if (
        shiftedM1Start >= earliestAllowed &&
        actualM2Start >= goldenStart &&
        actualM2Start <= goldenEnd &&
        actualM2Start + b2 <= goldenSlot.end
      ) {
        // Dual placement succeeded via Backward-Shift!
        recordBlock(m1, shiftedM1Start);
        recordBlock(m2, actualM2Start);
        placedDual = true;
      }

      // Strategy 2B: Sequential fit inside slot without pre-shift
      if (!placedDual) {
        const seqStart = Math.max(goldenSlot.start, goldenStart);
        if (seqStart + b1 + b2 <= goldenSlot.end) {
          recordBlock(m1, seqStart);
          recordBlock(m2, seqStart + b1);
          placedDual = true;
        }
      }

      // Strategy 2C: Single prime screening fallback
      if (!placedDual) {
        const singleStart = Math.max(goldenSlot.start, goldenStart);
        if (singleStart + b1 <= goldenSlot.end) {
          recordBlock(m1, singleStart);
        } else if (goldenSlot.start + b1 <= goldenSlot.end) {
          recordBlock(m1, goldenSlot.start);
        }
      }
    }
  }

  // ── Phase 3: Unshown-First + Smooth Weighted Round-Robin (SWRR) ─────────────
  // ── Phase 4: Knapsack Best-Fit Gap-Filling ─────────────────────────────────
  for (const slot of freeSlots) {
    let cursor = slot.start;
    const precedingGolden = placedGolden.find((g) => g.endMin === slot.start);
    const followingGolden = placedGolden.find((g) => g.startMin === slot.end);
    let lastMovieId: number | undefined = precedingGolden?.movieId;

    while (cursor + minBlockTime <= slot.end) {
      const remainingTime = slot.end - cursor;

      // Guarantee every selected movie gets screened before repeating favorites
      const unshown = selectedMovies.filter((m) => (counts[m.id] ?? 0) === 0);
      let preferred: ScheduledMovie;

      if (unshown.length > 0) {
        preferred =
          unshown.length > 1 && unshown[0].id === lastMovieId ? unshown[1] : unshown[0];
      } else {
        // Smooth Weighted Round-Robin with soft anti-back-to-back penalty
        // (checks both the preceding block and an immediately following Golden Hour block)
        let bestScore = -Infinity;
        preferred = selectedMovies[0];

        for (const candidate of selectedMovies) {
          const candidateBlock = candidate.durationMinutes + buffer;
          const isLastInSlotBeforeGolden =
            followingGolden !== undefined &&
            candidate.id === followingGolden.movieId &&
            remainingTime - candidateBlock < minBlockTime;
          const repeatsAdjacent =
            candidate.id === lastMovieId || isLastInSlotBeforeGolden;

          const projected = (smoothWeights[candidate.id] ?? 0) + weightsById[candidate.id];
          const penalty =
            selectedMovies.length >= 2 && repeatsAdjacent ? totalWeight * 0.35 : 0;
          const score = projected - penalty;

          const currentBestCount = counts[preferred.id] ?? 0;
          const candidateCount = counts[candidate.id] ?? 0;

          if (
            score > bestScore ||
            (score === bestScore && candidateCount < currentBestCount)
          ) {
            bestScore = score;
            preferred = candidate;
          }
        }
      }

      const preferredBlock = preferred.durationMinutes + buffer;

      if (preferredBlock <= remainingTime) {
        appendBlock(preferred, cursor);
        creditPlacement(preferred);
        lastMovieId = preferred.id;
        cursor += preferredBlock;
      } else {
        // Phase 4: Knapsack Best-Fit for tail gap where preferred film does not fit
        const fittingMovies = selectedMovies
          .filter((m) => m.durationMinutes + buffer <= remainingTime)
          .sort((a, b) => {
            const totalDiff = (b.durationMinutes + buffer) - (a.durationMinutes + buffer);
            if (totalDiff !== 0) return totalDiff;
            const aNotRepeat = a.id !== lastMovieId ? 1 : 0;
            const bNotRepeat = b.id !== lastMovieId ? 1 : 0;
            if (bNotRepeat !== aNotRepeat) return bNotRepeat - aNotRepeat;
            const countDiff = (counts[a.id] ?? 0) - (counts[b.id] ?? 0);
            if (countDiff !== 0) return countDiff;
            return (smoothWeights[b.id] ?? 0) - (smoothWeights[a.id] ?? 0);
          });

        if (fittingMovies.length === 0) {
          break;
        }

        const bestFit = fittingMovies[0];
        const bestFitBlock = bestFit.durationMinutes + buffer;
        appendBlock(bestFit, cursor);
        creditPlacement(bestFit);
        lastMovieId = bestFit.id;
        cursor += bestFitBlock;
      }
    }
  }

  // Persist cross-day state when running in multi-day mode
  if (carry) {
    carry.screeningCounts = { ...counts };
    carry.smoothWeights = { ...smoothWeights };
    carry.dayIndex = dayIndex + 1;
  }

  // ── Phase 5: Sorting & Conflict Detection ───────────────────────────────────
  const sortedBlocks = generatedBlocks
    .sort((a, b) => a.offsetMinutes - b.offsetMinutes)
    .map((block, idx) => ({
      ...block,
      id: `block-${idx}`,
      isConflict: false,
    }));

  return detectConflicts(sortedBlocks, open);
}

/**
 * Generate coordinated schedules across multiple dates using shared carry state
 * so no movie is starved, hot movies stay anchored in Golden Hours, and
 * weekdays vs. weekends use distinct demand weighting and operating profiles.
 */
export function runAutoFillMultiDay(
  dayConfigs: MultiDayConfig[],
  constraints: ScheduleConstraints,
  roomIndex = 0
): Record<string, ShowtimeBlock[]> {
  const carryState = createInitialCarryState();
  const result: Record<string, ShowtimeBlock[]> = {};

  for (const config of dayConfigs) {
    const effective = resolveEffectiveConstraints(constraints, config.date);
    const { open } = getOperatingRange(effective.openTime, effective.closeTime);
    const filled = runAutoFill(config.movies, constraints, config.locked, roomIndex, {
      date: config.date,
      carryState,
    });
    const withConflicts = detectConflicts([...config.locked, ...filled], open);
    result[config.date] = withConflicts.filter((b) => !b.isLocked);
  }

  return result;
}

// ── Conflict detection ────────────────────────────────────────────────────────

/**
 * Recalculate the `isConflict` flag and `offsetMinutes` for every block.
 * Two blocks conflict when their time intervals overlap.
 * Uses linear timeline offsetMinutes when present to support overnight windows.
 *
 * @param blocks  All blocks on the timeline (locked + generated).
 * @param open    Opening time in minutes since midnight, used to compute offsets.
 */
export function detectConflicts(blocks: ShowtimeBlock[], open: number): ShowtimeBlock[] {
  return blocks.map((block) => {
    const bStart = typeof block.offsetMinutes === 'number'
      ? open + block.offsetMinutes
      : toMinutes(block.startTime);
    const bEnd = typeof block.offsetMinutes === 'number'
      ? bStart + block.totalMinutes
      : toMinutes(block.endTime) <= bStart ? toMinutes(block.endTime) + 1440 : toMinutes(block.endTime);

    const conflict = blocks.some((other) => {
      if (other.id === block.id) return false;
      const oStart = typeof other.offsetMinutes === 'number'
        ? open + other.offsetMinutes
        : toMinutes(other.startTime);
      const oEnd = typeof other.offsetMinutes === 'number'
        ? oStart + other.totalMinutes
        : toMinutes(other.endTime) <= oStart ? toMinutes(other.endTime) + 1440 : toMinutes(other.endTime);

      return bStart < oEnd && bEnd > oStart;
    });
    return {
      ...block,
      isConflict: conflict,
      offsetMinutes: typeof block.offsetMinutes === 'number' ? block.offsetMinutes : bStart - open,
    };
  });
}
