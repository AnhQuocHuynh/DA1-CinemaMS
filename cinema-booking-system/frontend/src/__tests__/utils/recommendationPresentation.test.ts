import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TopKRecommendation } from '../../services/recommendationService';
import { AuthUser } from '../../types/auth';
import {
  buildRecommendationPresentation,
  buildRecommendationReason,
  computeMatchAndConfidence,
  computeMatchTier,
  resolveUserGreetingName,
  sortRecommendationsForDisplay,
} from '../../utils/recommendationPresentation';

const enTranslations = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../public/locales/en/translation.json'), 'utf8'),
);
const viTranslations = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../public/locales/vi/translation.json'), 'utf8'),
);

function makeRec(overrides: Partial<TopKRecommendation> = {}): TopKRecommendation {
  return {
    movieId: 101,
    title: 'Sample Movie',
    posterUrl: '',
    predictedRating: 4.5,
    uncertaintyScore: 10,
    nearestMovieId: 12,
    nearestMovieTitle: 'Inception',
    nearestMoviePosterUrl: null,
    ...overrides,
  };
}

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: '1',
    keycloakId: 'kc-1',
    email: 'alex@example.com',
    username: 'alex',
    role: 'USER',
    token: 'tok',
    refreshToken: 'ref',
    ...overrides,
  };
}

describe('recommendationPresentation', () => {
  it('computes normalized match and confidence percentages', () => {
    expect(computeMatchAndConfidence(makeRec({ predictedRating: 4.85, uncertaintyScore: 25 }))).toEqual({
      match: 97,
      confidence: 75,
    });
    expect(computeMatchAndConfidence(makeRec({ predictedRating: 6, uncertaintyScore: -5 }))).toEqual({
      match: 100,
      confidence: 100,
    });
    expect(computeMatchAndConfidence(makeRec({ predictedRating: -1, uncertaintyScore: 120 }))).toEqual({
      match: 0,
      confidence: 0,
    });
  });

  it('maps all four match tiers when confidence is >= 50%', () => {
    expect(computeMatchTier(95, 80).tier).toBe('love');
    expect(computeMatchTier(90, 50).tier).toBe('love');
    expect(computeMatchTier(89, 75).tier).toBe('great');
    expect(computeMatchTier(75, 60).tier).toBe('great');
    expect(computeMatchTier(74, 90).tier).toBe('worth');
    expect(computeMatchTier(60, 50).tier).toBe('worth');
    expect(computeMatchTier(59, 98).tier).toBe('different');
  });

  it('softens tier by one step when confidence is below 50%, floored at different', () => {
    expect(computeMatchTier(95, 49).tier).toBe('great');
    expect(computeMatchTier(80, 30).tier).toBe('worth');
    expect(computeMatchTier(65, 20).tier).toBe('different');
    expect(computeMatchTier(45, 10).tier).toBe('different');
  });

  it('sorts cards by displayed tierRank first, then match, then confidence', () => {
    const lowConfidenceSoftened = {
      id: 'softened',
      presentation: buildRecommendationPresentation(makeRec({ predictedRating: 4.3, uncertaintyScore: 70 })),
    };
    const solidGreat = {
      id: 'solid-great',
      presentation: buildRecommendationPresentation(makeRec({ predictedRating: 4.2, uncertaintyScore: 15 })),
    };
    const topLove = {
      id: 'top-love',
      presentation: buildRecommendationPresentation(makeRec({ predictedRating: 4.8, uncertaintyScore: 10 })),
    };

    const sorted = sortRecommendationsForDisplay([lowConfidenceSoftened, solidGreat, topLove]);
    expect(sorted.map((item) => item.id)).toEqual(['top-love', 'solid-great', 'softened']);
  });

  it('builds natural human reasons based on user rating, match, and cold-start fallback', () => {
    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: 7, nearestMovieTitle: 'Interstellar' }), {
        match: 95,
        ratedStars: 5,
      }),
    ).toEqual({
      key: 'home.reasonLovedStars',
      defaultValue: 'Since you gave “{{title}}” {{stars}}★',
      params: { title: 'Interstellar', stars: 5 },
      linkMovieId: 7,
    });

    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: 7, nearestMovieTitle: 'Interstellar' }), {
        match: 82,
        ratedStars: 4,
      }),
    ).toEqual({
      key: 'home.reasonEnjoyed',
      defaultValue: 'Because you enjoyed “{{title}}”',
      params: { title: 'Interstellar' },
      linkMovieId: 7,
    });

    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: 7, nearestMovieTitle: 'Interstellar' }), {
        match: 65,
        ratedStars: 2,
      }),
    ).toEqual({
      key: 'home.reasonSimilar',
      defaultValue: 'Similar vibe to “{{title}}”',
      params: { title: 'Interstellar' },
      linkMovieId: 7,
    });

    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: 7, nearestMovieTitle: 'Interstellar' }), {
        match: 85,
        ratedStars: null,
      }),
    ).toEqual({
      key: 'home.reasonEnjoyed',
      defaultValue: 'Because you enjoyed “{{title}}”',
      params: { title: 'Interstellar' },
      linkMovieId: 7,
    });

    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: 7, nearestMovieTitle: 'Interstellar' }), {
        match: 60,
        ratedStars: null,
      }),
    ).toEqual({
      key: 'home.reasonSimilar',
      defaultValue: 'Similar vibe to “{{title}}”',
      params: { title: 'Interstellar' },
      linkMovieId: 7,
    });

    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: null, nearestMovieTitle: null }), {
        match: 70,
        primaryGenre: 'Sci-Fi',
      }),
    ).toEqual({
      key: 'home.reasonGenre',
      defaultValue: 'Popular in {{genre}}',
      params: { genre: 'Sci-Fi' },
      linkMovieId: null,
    });

    expect(
      buildRecommendationReason(makeRec({ nearestMovieId: null, nearestMovieTitle: null }), {
        match: 70,
        primaryGenre: null,
      }),
    ).toEqual({
      key: 'home.reasonPickedForYou',
      defaultValue: 'Picked for you',
      linkMovieId: null,
    });
  });

  it('resolves user greeting name safely without exposing emails', () => {
    expect(resolveUserGreetingName(makeUser({ firstName: ' Minh ', username: 'minh@example.com' }))).toBe('Minh');
    expect(resolveUserGreetingName(makeUser({ firstName: '', username: 'cinema_fan' }))).toBe('cinema_fan');
    expect(resolveUserGreetingName(makeUser({ firstName: undefined, username: 'user@example.com' }))).toBe('');
    expect(resolveUserGreetingName(null)).toBe('');
  });

  it('maintains parity between EN and VI home recommendation translation keys', () => {
    const requiredHomeKeys = [
      'pickedForYou',
      'pickedForYouNamed',
      'recommendedDesc',
      'topKEmpty',
      'browseMoviesToRate',
      'allGenres',
      'allCountries',
      'resetFilters',
      'showMe',
      'presetFew',
      'presetTopPicks',
      'presetMore',
      'presetAll',
      'singleCatalogYear',
      'picksCountOne',
      'picksCountMany',
      'picksFilteredOne',
      'picksFilteredMany',
      'picksFilteredSubset',
      'badgeLove',
      'badgeGreat',
      'badgeWorth',
      'badgeDifferent',
      'reasonLovedStars',
      'reasonEnjoyed',
      'reasonSimilar',
      'reasonGenre',
      'reasonPickedForYou',
      'exactScores',
    ];

    for (const key of requiredHomeKeys) {
      expect(typeof enTranslations.home[key]).toBe('string');
      expect(enTranslations.home[key].trim().length).toBeGreaterThan(0);
      expect(typeof viTranslations.home[key]).toBe('string');
      expect(viTranslations.home[key].trim().length).toBeGreaterThan(0);
    }
  });
});
