import { describe, it, expect } from 'vitest';
import dayjs from 'dayjs';
import {
  runAutoFill,
  runAutoFillMultiDay,
  detectConflicts,
  getOperatingRange,
  isWeekendDate,
  resolveEffectiveConstraints,
  toMinutes,
} from '../../utils/scheduleUtils';
import { ScheduleConstraints, ScheduledMovie, ShowtimeBlock } from '../../types/schedule';

describe('Multi-Day Scheduling Logic & Date Range Isolation', () => {
  const constraints: ScheduleConstraints = {
    openTime: '08:30',
    closeTime: '23:45',
    cleaningTimeMinutes: 15,
    adsTimeMinutes: 10,
    goldenHoursStart: '18:30',
    goldenHoursEnd: '21:30',
    maxPreShiftMinutes: 45,
    staggerOffsetMinutes: 15,
  };

  it('generates a contiguous date list for a date range up to max limit', () => {
    const startDate = '2026-10-11';
    const endDate = '2026-10-17';

    const dates: string[] = [];
    let curr = dayjs(startDate);
    const end = dayjs(endDate);
    const maxDays = 14;
    let count = 0;

    while ((curr.isBefore(end, 'day') || curr.isSame(end, 'day')) && count < maxDays) {
      dates.push(curr.format('YYYY-MM-DD'));
      curr = curr.add(1, 'day');
      count++;
    }

    expect(dates).toHaveLength(7);
    expect(dates[0]).toBe('2026-10-11');
    expect(dates[6]).toBe('2026-10-17');
  });

  it('correctly filters movies per-day according to their release dates across the range', () => {
    const allMovies = [
      { id: 1, title: 'Already Released', releaseDate: '2026-09-01', durationMinutes: 120, priority: 2 },
      { id: 2, title: 'Releases on Oct 14', releaseDate: '2026-10-14', durationMinutes: 100, priority: 3 },
      { id: 3, title: 'Releases on Oct 20 (Future)', releaseDate: '2026-10-20', durationMinutes: 110, priority: 2 },
    ];

    const rangeDates = ['2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15'];

    const scheduledByDate: Record<string, number[]> = {};

    for (const d of rangeDates) {
      const availableOnDay = allMovies.filter((m) => !dayjs(d).isBefore(dayjs(m.releaseDate), 'day'));
      scheduledByDate[d] = availableOnDay.map((m) => m.id);
    }

    // Oct 11 - Oct 13: Only movie 1 is released
    expect(scheduledByDate['2026-10-11']).toEqual([1]);
    expect(scheduledByDate['2026-10-12']).toEqual([1]);
    expect(scheduledByDate['2026-10-13']).toEqual([1]);

    // Oct 14 - Oct 15: Movies 1 and 2 are released
    expect(scheduledByDate['2026-10-14']).toEqual([1, 2]);
    expect(scheduledByDate['2026-10-15']).toEqual([1, 2]);

    // Movie 3 is never released in this range
    for (const d of rangeDates) {
      expect(scheduledByDate[d]).not.toContain(3);
    }
  });

  it('isolates existing bookings between different days', () => {
    const day1Existing: ShowtimeBlock[] = [
      {
        id: 'existing-day1-1',
        title: 'Special Premiere',
        startTime: '19:00',
        endTime: '21:30',
        totalMinutes: 150,
        colorClass: 'bg-slate-500',
        isLocked: true,
        isConflict: false,
        offsetMinutes: 630,
      },
    ];

    const day2Existing: ShowtimeBlock[] = []; // Day 2 has no bookings

    const movies: ScheduledMovie[] = [
      { id: 1, title: 'Blockbuster', durationMinutes: 120, priority: 3, isHot: true, colorClass: 'bg-emerald-500' },
      { id: 2, title: 'Comedy', durationMinutes: 90, priority: 2, isHot: false, colorClass: 'bg-blue-500' },
    ];

    const day1Filled = runAutoFill(movies, constraints, day1Existing);
    const day2Filled = runAutoFill(movies, constraints, day2Existing);

    // Day 1 has locked block at 19:00, so generated blocks on Day 1 cannot overlap with 19:00-21:30
    const { open } = getOperatingRange(constraints.openTime, constraints.closeTime);
    const day1Conflicts = detectConflicts([...day1Existing, ...day1Filled], open);
    const day2Conflicts = detectConflicts([...day2Existing, ...day2Filled], open);

    expect(day1Conflicts.some((b) => b.isConflict)).toBe(false);
    expect(day2Conflicts.some((b) => b.isConflict)).toBe(false);

    // Day 2 was completely free, so it successfully schedules both movies
    const day2Blockbuster = day2Filled.find((b) => b.title === 'Blockbuster');
    const day2Comedy = day2Filled.find((b) => b.title === 'Comedy');
    expect(day2Blockbuster).toBeDefined();
    expect(day2Comedy).toBeDefined();
    expect(day2Filled.length).toBeGreaterThan(0);
  });
});

describe('Coordinated Multi-Day Scheduling (Fairness, Rotation & Weekday/Weekend)', () => {
  const weekConstraints: ScheduleConstraints = {
    openTime: '08:30',
    closeTime: '23:45',
    cleaningTimeMinutes: 15,
    adsTimeMinutes: 10, // buffer = 25 min
    goldenHoursStart: '18:30',
    goldenHoursEnd: '21:30',
    maxPreShiftMinutes: 45,
    staggerOffsetMinutes: 0,
    weekendProfile: {
      enabled: true,
      openTime: '08:00',
      closeTime: '00:30',
      goldenHoursStart: '17:00',
      goldenHoursEnd: '22:00',
    },
  };

  // Mon 2026-10-12 -> Sun 2026-10-18
  const fullWeekDates = [
    '2026-10-12', // Mon
    '2026-10-13', // Tue
    '2026-10-14', // Wed
    '2026-10-15', // Thu
    '2026-10-16', // Fri (weekend)
    '2026-10-17', // Sat (weekend)
    '2026-10-18', // Sun (weekend)
  ];

  const catalog6: ScheduledMovie[] = [
    { id: 1, title: 'Blockbuster Alpha', durationMinutes: 110, priority: 3, isHot: true, colorClass: 'bg-primary' },
    { id: 2, title: 'Blockbuster Beta', durationMinutes: 105, priority: 3, isHot: true, colorClass: 'bg-rose-500' },
    { id: 3, title: 'Thriller Gamma', durationMinutes: 100, priority: 2, colorClass: 'bg-violet-500' },
    { id: 4, title: 'Romance Delta', durationMinutes: 95, priority: 2, colorClass: 'bg-emerald-500' },
    { id: 5, title: 'Indie Epsilon', durationMinutes: 90, priority: 1, colorClass: 'bg-amber-500' },
    { id: 6, title: 'Doc Zeta', durationMinutes: 85, priority: 1, colorClass: 'bg-cyan-500' },
  ];

  it('guarantees zero movie omission across 7 days and varies daily lineups', () => {
    const dayConfigs = fullWeekDates.map((date) => ({
      date,
      movies: catalog6,
      locked: [] as ShowtimeBlock[],
    }));

    const weekly = runAutoFillMultiDay(dayConfigs, weekConstraints, 0);

    const counts: Record<number, number> = {};
    const signatures = new Set<string>();

    for (const d of fullWeekDates) {
      const blocks = weekly[d];
      expect(blocks.length).toBeGreaterThan(0);
      expect(blocks.some((b) => b.isConflict)).toBe(false);

      signatures.add(blocks.map((b) => `${b.movieId}@${b.startTime}`).join('|'));
      for (const b of blocks) {
        if (b.movieId !== undefined) {
          counts[b.movieId] = (counts[b.movieId] || 0) + 1;
        }
      }
    }

    // Every single selected movie gets screened across the week
    for (const movie of catalog6) {
      expect(counts[movie.id] || 0).toBeGreaterThanOrEqual(1);
    }

    // Priority ordering holds over the week
    const hotTotal = (counts[1] || 0) + (counts[2] || 0);
    const midTotal = (counts[3] || 0) + (counts[4] || 0);
    const lowTotal = (counts[5] || 0) + (counts[6] || 0);
    expect(hotTotal).toBeGreaterThan(midTotal);
    expect(midTotal).toBeGreaterThanOrEqual(lowTotal);

    // Schedules are not monotonous identical clones across all 7 days
    expect(signatures.size).toBeGreaterThanOrEqual(3);
  });

  it('keeps hot movies anchored in Golden Hours and rotates when 3+ hot movies are selected', () => {
    const threeHotCatalog: ScheduledMovie[] = [
      { id: 1, title: 'Hot 1', durationMinutes: 100, priority: 3, isHot: true, colorClass: 'bg-primary' },
      { id: 2, title: 'Hot 2', durationMinutes: 100, priority: 3, isHot: true, colorClass: 'bg-rose-500' },
      { id: 3, title: 'Hot 3', durationMinutes: 100, priority: 3, isHot: true, colorClass: 'bg-violet-500' },
      { id: 4, title: 'Standard 4', durationMinutes: 85, priority: 1, colorClass: 'bg-amber-500' },
    ];

    const dayConfigs = fullWeekDates.map((date) => ({
      date,
      movies: threeHotCatalog,
      locked: [] as ShowtimeBlock[],
    }));

    const weekly = runAutoFillMultiDay(dayConfigs, weekConstraints, 0);
    const goldenMovieIdsSeen = new Set<number>();

    for (const d of fullWeekDates) {
      const eff = resolveEffectiveConstraints(weekConstraints, d);
      const gStart = toMinutes(eff.goldenHoursStart!);
      const gEnd = toMinutes(eff.goldenHoursEnd!);

      const goldenBlocks = weekly[d].filter((b) => {
        const s = toMinutes(b.startTime);
        const e = s + b.totalMinutes;
        return s < gEnd && e > gStart;
      });

      expect(goldenBlocks.length).toBeGreaterThan(0);
      // Every day's prime slot features at least one hot movie
      expect(goldenBlocks.some((b) => [1, 2, 3].includes(b.movieId!))).toBe(true);
      goldenBlocks.forEach((b) => {
        if (b.movieId !== undefined) goldenMovieIdsSeen.add(b.movieId);
      });
    }

    // All 3 hot movies rotate into Golden Hours across the 7-day range
    expect(goldenMovieIdsSeen.has(1)).toBe(true);
    expect(goldenMovieIdsSeen.has(2)).toBe(true);
    expect(goldenMovieIdsSeen.has(3)).toBe(true);
  });

  it('gives Hot/P3 a larger share on Fri–Sun weekends and rotates P1/P2 more on Mon–Thu weekdays', () => {
    const dayConfigs = fullWeekDates.map((date) => ({
      date,
      movies: catalog6,
      locked: [] as ShowtimeBlock[],
    }));

    const weekly = runAutoFillMultiDay(dayConfigs, weekConstraints, 0);

    let weekdayTotal = 0;
    let weekdayHot = 0;
    let weekdayLow = 0;
    let weekendTotal = 0;
    let weekendHot = 0;
    let weekendLow = 0;

    for (const d of fullWeekDates) {
      const blocks = weekly[d];
      const hotCount = blocks.filter((b) => b.movieId === 1 || b.movieId === 2).length;
      const lowCount = blocks.filter((b) => b.movieId === 5 || b.movieId === 6).length;

      if (isWeekendDate(d)) {
        weekendTotal += blocks.length;
        weekendHot += hotCount;
        weekendLow += lowCount;
        // Weekend opens at 08:00
        expect(blocks[0].startTime).toBe('08:00');
      } else {
        weekdayTotal += blocks.length;
        weekdayHot += hotCount;
        weekdayLow += lowCount;
        // Weekday opens at 08:30
        expect(blocks[0].startTime).toBe('08:30');
      }
    }

    expect(weekendHot / weekendTotal).toBeGreaterThan(weekdayHot / weekdayTotal);
    expect(weekdayLow / weekdayTotal).toBeGreaterThan(weekendLow / weekendTotal);
  });

  it('immediately schedules a movie that releases mid-range without scheduling it beforehand', () => {
    const lateMovie: ScheduledMovie = {
      id: 99,
      title: 'Mid-Week Premiere',
      durationMinutes: 100,
      priority: 2,
      colorClass: 'bg-fuchsia-500',
    };
    const dayConfigs = fullWeekDates.map((date, idx) => ({
      date,
      movies: idx >= 3 ? [...catalog6.slice(0, 3), lateMovie] : catalog6.slice(0, 3),
      locked: [] as ShowtimeBlock[],
    }));

    const weekly = runAutoFillMultiDay(dayConfigs, weekConstraints, 0);

    // Days 0..2: movie 99 not yet released
    for (let i = 0; i < 3; i++) {
      expect(weekly[fullWeekDates[i]].some((b) => b.movieId === 99)).toBe(false);
    }

    // Day 3 (release day): movie 99 is immediately scheduled via unshown-first fairness
    expect(weekly[fullWeekDates[3]].some((b) => b.movieId === 99)).toBe(true);
  });

  it('handles overnight weekend boundaries and locked rentals with zero conflicts', () => {
    const friSatSun = ['2026-10-16', '2026-10-17', '2026-10-18'];
    const friRental: ShowtimeBlock = {
      id: 'rental-fri-1',
      title: 'Private Event',
      startTime: '14:00',
      endTime: '16:30',
      totalMinutes: 150,
      colorClass: 'bg-amber-600',
      isLocked: true,
      isConflict: false,
      offsetMinutes: 360, // 14:00 - 08:00
    };

    const dayConfigs = friSatSun.map((date, idx) => ({
      date,
      movies: catalog6.slice(0, 4),
      locked: idx === 0 ? [friRental] : [],
    }));

    const results = runAutoFillMultiDay(dayConfigs, weekConstraints, 0);

    for (let i = 0; i < friSatSun.length; i++) {
      const d = friSatSun[i];
      const blocks = results[d];
      const eff = resolveEffectiveConstraints(weekConstraints, d);
      const { open, totalMinutes } = getOperatingRange(eff.openTime, eff.closeTime);

      expect(blocks.some((b) => b.isConflict)).toBe(false);
      const combined = detectConflicts([...dayConfigs[i].locked, ...blocks], open);
      expect(combined.some((b) => b.isConflict)).toBe(false);

      // Every block fits strictly inside 08:00–00:30 (990 min)
      const last = blocks[blocks.length - 1];
      expect(last.offsetMinutes + last.totalMinutes).toBeLessThanOrEqual(totalMinutes);
    }
  });
});
