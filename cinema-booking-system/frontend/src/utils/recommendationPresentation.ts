import { AuthUser } from '../types/auth';
import { TopKRecommendation } from '../services/recommendationService';

export type MatchTier = 'love' | 'great' | 'worth' | 'different';

export interface RecommendationReason {
  key: string;
  defaultValue: string;
  params?: Record<string, string | number>;
  linkMovieId: number | null;
}

export interface RecommendationCardPresentation {
  match: number;
  confidence: number;
  tier: MatchTier;
  tierRank: number;
  badgeLabelKey: string;
  badgeLabelDefault: string;
  badgeClassName: string;
  reason: RecommendationReason;
}

interface TierMetadata {
  tier: MatchTier;
  badgeLabelKey: string;
  badgeLabelDefault: string;
  badgeClassName: string;
}

const TIER_METADATA: Record<number, TierMetadata> = {
  3: {
    tier: 'love',
    badgeLabelKey: 'home.badgeLove',
    badgeLabelDefault: "You'll love this",
    badgeClassName: 'bg-rose-600/90 text-white border-rose-300/30',
  },
  2: {
    tier: 'great',
    badgeLabelKey: 'home.badgeGreat',
    badgeLabelDefault: 'Great pick for you',
    badgeClassName: 'bg-amber-500/95 text-slate-950 border-amber-200/40',
  },
  1: {
    tier: 'worth',
    badgeLabelKey: 'home.badgeWorth',
    badgeLabelDefault: 'Worth a try',
    badgeClassName: 'bg-sky-600/90 text-white border-sky-300/30',
  },
  0: {
    tier: 'different',
    badgeLabelKey: 'home.badgeDifferent',
    badgeLabelDefault: 'Something different',
    badgeClassName: 'bg-slate-800/85 text-slate-100 border-white/15',
  },
};

/**
 * Normalizes backend prediction and uncertainty values into 0-100 percentages.
 */
export function computeMatchAndConfidence(
  rec: Pick<TopKRecommendation, 'predictedRating' | 'uncertaintyScore'>,
): { match: number; confidence: number } {
  const match = Math.round(Math.min(100, Math.max(0, rec.predictedRating * 20)));
  const confidence = Math.round(Math.min(100, Math.max(0, 100 - rec.uncertaintyScore)));
  return { match, confidence };
}

/**
 * Maps match and confidence percentages into a friendly display tier,
 * softening by one step when confidence is below 50%.
 */
export function computeMatchTier(match: number, confidence: number): { tierRank: number } & TierMetadata {
  let rawRank = 0;
  if (match >= 90) {
    rawRank = 3;
  } else if (match >= 75) {
    rawRank = 2;
  } else if (match >= 60) {
    rawRank = 1;
  }

  const tierRank = confidence < 50 ? Math.max(0, rawRank - 1) : rawRank;
  const meta = TIER_METADATA[tierRank] ?? TIER_METADATA[0];
  return { tierRank, ...meta };
}

/**
 * Builds a natural-language recommendation reason avoiding raw algorithmic strings.
 */
export function buildRecommendationReason(
  rec: Pick<TopKRecommendation, 'nearestMovieId' | 'nearestMovieTitle'>,
  options: {
    match: number;
    ratedStars?: number | null;
    primaryGenre?: string | null;
  },
): RecommendationReason {
  const nearestTitle = rec.nearestMovieTitle?.trim();
  if (rec.nearestMovieId != null && nearestTitle) {
    const stars = options.ratedStars;
    if (stars != null && stars >= 4.5) {
      return {
        key: 'home.reasonLovedStars',
        defaultValue: 'Since you gave “{{title}}” {{stars}}★',
        params: {
          title: nearestTitle,
          stars: Number.isInteger(stars) ? stars : Number(stars.toFixed(1)),
        },
        linkMovieId: rec.nearestMovieId,
      };
    }

    if ((stars != null && stars >= 4) || (stars == null && options.match >= 75)) {
      return {
        key: 'home.reasonEnjoyed',
        defaultValue: 'Because you enjoyed “{{title}}”',
        params: { title: nearestTitle },
        linkMovieId: rec.nearestMovieId,
      };
    }

    return {
      key: 'home.reasonSimilar',
      defaultValue: 'Similar vibe to “{{title}}”',
      params: { title: nearestTitle },
      linkMovieId: rec.nearestMovieId,
    };
  }

  const primaryGenre = options.primaryGenre?.trim();
  if (primaryGenre) {
    return {
      key: 'home.reasonGenre',
      defaultValue: 'Popular in {{genre}}',
      params: { genre: primaryGenre },
      linkMovieId: null,
    };
  }

  return {
    key: 'home.reasonPickedForYou',
    defaultValue: 'Picked for you',
    linkMovieId: null,
  };
}

/**
 * Builds the complete friendly presentation metadata for a recommendation card.
 */
export function buildRecommendationPresentation(
  rec: TopKRecommendation,
  options: {
    ratedStars?: number | null;
    primaryGenre?: string | null;
  } = {},
): RecommendationCardPresentation {
  const { match, confidence } = computeMatchAndConfidence(rec);
  const tierMeta = computeMatchTier(match, confidence);
  const reason = buildRecommendationReason(rec, {
    match,
    ratedStars: options.ratedStars,
    primaryGenre: options.primaryGenre,
  });

  return {
    match,
    confidence,
    tier: tierMeta.tier,
    tierRank: tierMeta.tierRank,
    badgeLabelKey: tierMeta.badgeLabelKey,
    badgeLabelDefault: tierMeta.badgeLabelDefault,
    badgeClassName: tierMeta.badgeClassName,
    reason,
  };
}

/**
 * Sorts recommendation items so visual card order always agrees with badge tier hierarchy.
 */
export function sortRecommendationsForDisplay<T extends { presentation: RecommendationCardPresentation }>(
  items: T[],
): T[] {
  return [...items].sort((a, b) => {
    if (b.presentation.tierRank !== a.presentation.tierRank) {
      return b.presentation.tierRank - a.presentation.tierRank;
    }
    if (b.presentation.match !== a.presentation.match) {
      return b.presentation.match - a.presentation.match;
    }
    return b.presentation.confidence - a.presentation.confidence;
  });
}

/**
 * Resolves a friendly first name or non-email username for section greetings.
 */
export function resolveUserGreetingName(user: AuthUser | null | undefined): string {
  const firstName = user?.firstName?.trim();
  if (firstName) {
    return firstName;
  }
  const username = user?.username?.trim();
  if (username && !username.includes('@')) {
    return username;
  }
  return '';
}
