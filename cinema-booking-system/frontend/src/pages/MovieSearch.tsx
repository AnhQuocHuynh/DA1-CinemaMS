import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Film, Search, Calendar, MapPin } from 'lucide-react';
import { RatingBadge } from '../components/Review/RatingBadge';
import { formatDuration } from '../utils/movieData';
import { catalogService, CatalogSearchResponse } from '../services/catalogService';
import { movieService } from '../services/movieService';
import genericPoster from '../resources/generic_movie_poster.png'
import { useTranslation, Trans } from 'react-i18next';

export const MovieSearch: React.FC = () => {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(query);

  useEffect(() => {
    setSearchInput(query);
  }, [query]);

  const [isLoading, setIsLoading] = useState(true);
  const [results, setResults] = useState<CatalogSearchResponse | null>(null);
  const [status, setStatus] = useState<'ALL' | 'SHOWING' | 'UPCOMING'>('ALL');
  const [genreId, setGenreId] = useState<number | ''>('');
  const [genres, setGenres] = useState<{ id: number; name: string }[]>([]);

  useEffect(() => {
    movieService.getGenres().then(setGenres).catch(() => setGenres([]));
  }, []);

  useEffect(() => {
    const fetchSearch = async () => {
      setIsLoading(true);
      try {
        const data = await catalogService.search({
          keyword: query,
          size: 20,
          status: status === 'ALL' ? undefined : status,
          genreId: genreId === '' ? undefined : genreId,
        });
        setResults(data);
      } catch (error) {
        console.error('Error searching catalog:', error);
      } finally {
        setIsLoading(false);
      }
    };
    fetchSearch();
  }, [query, status, genreId]);

  const backendMovies = results?.movies || [];
  const backendEvents = results?.events || [];
  const totalCount = backendMovies.length + backendEvents.length;
  const trimmedQuery = query.trim();

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <header className="sticky top-0 z-50 bg-surface-container-lowest/90 backdrop-blur border-b border-outline-variant pt-safe">
        <div className="max-w-[1280px] mx-auto h-16 px-4 sm:px-6 flex items-center justify-between gap-3">
          <Link to="/" className="font-black tracking-tight text-lg truncate">CinemaArchitect</Link>
          <Link to="/" className="inline-flex items-center gap-2 min-h-[44px] px-2 -mr-2 text-sm text-on-surface-variant hover:text-on-surface shrink-0">
            <ArrowLeft size={16} /> {t('movieSearch.back', 'Back')}
          </Link>
        </div>
      </header>

      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 sm:py-10 pb-24 md:pb-10">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = searchInput.trim();
            setSearchParams(trimmed ? { q: trimmed } : {});
          }}
          className="mb-6 flex gap-2"
        >
          <div className="flex-1 flex items-center gap-2 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 min-h-[44px]">
            <Search size={18} className="text-on-surface-variant shrink-0" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t('common.searchPlaceholder', 'Search movies, events...')}
              className="w-full bg-transparent outline-none text-base sm:text-sm text-on-surface"
            />
          </div>
          <button
            type="submit"
            className="px-4 sm:px-6 min-h-[44px] rounded-xl bg-primary text-on-primary text-sm font-semibold hover:opacity-90 shrink-0"
          >
            {t('common.search', 'Search')}
          </button>
        </form>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6 mb-8 sm:mb-10">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">{t('movieSearch.title', 'Search Results')}</h1>
            <p className="text-sm text-on-surface-variant mt-1">
              {trimmedQuery ? (
                <Trans
                  i18nKey="movieSearch.showingResults"
                  count={totalCount}
                  values={{ count: totalCount, query: trimmedQuery }}
                  defaults='Showing {{count}} results for <highlight>"{{query}}"</highlight>'
                  components={{
                    highlight: <span className="font-semibold text-primary" />,
                    '1': <span className="font-semibold text-primary" />,
                  }}
                />
              ) : (
                <Trans
                  i18nKey="movieSearch.showingAllResults"
                  count={totalCount}
                  values={{ count: totalCount, catalogs: t('movieSearch.allCatalogs', 'all catalogs') }}
                  defaults="Showing {{count}} results for <highlight>{{catalogs}}</highlight>"
                  components={{
                    highlight: <span className="font-semibold text-primary" />,
                    '1': <span className="font-semibold text-primary" />,
                  }}
                />
              )}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-3 w-full sm:w-auto">
            <label className="text-sm text-on-surface-variant flex flex-col gap-1 w-full sm:w-auto">
              {t('movieSearch.status', 'Status')}
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as 'ALL' | 'SHOWING' | 'UPCOMING')}
                className="w-full sm:w-auto rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 min-h-[44px] text-base sm:text-sm text-on-surface"
              >
                <option value="ALL">{t('movieSearch.statusAll', 'All statuses')}</option>
                <option value="SHOWING">{t('movieSearch.showing', 'Now showing')}</option>
                <option value="UPCOMING">{t('movieSearch.upcoming', 'Coming soon')}</option>
              </select>
            </label>
            <label className="text-sm text-on-surface-variant flex flex-col gap-1 w-full sm:w-auto">
              {t('movieSearch.genre', 'Genre')}
              <select
                value={genreId}
                onChange={(event) => setGenreId(event.target.value === '' ? '' : Number(event.target.value))}
                className="w-full sm:w-auto rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 min-h-[44px] text-base sm:text-sm text-on-surface"
              >
                <option value="">{t('movieSearch.genreAll', 'All genres')}</option>
                {genres.map((genre) => (
                  <option key={genre.id} value={genre.id}>{genre.name}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {totalCount === 0 && !isLoading ? (
          <section className="rounded-2xl border border-dashed border-outline p-6 sm:p-16 text-center bg-surface-container-lowest">
            <Search className="mx-auto text-inverse-on-surface" size={44} />
            <h2 className="mt-4 text-xl font-bold">{t('movieSearch.noMatches', 'No exact matches found')}</h2>
            <p className="text-sm text-on-surface-variant mt-2">{t('movieSearch.tryAnother', 'Try another keyword like genre, theater, or name.')}</p>
          </section>
        ) : (
          <>
            {/* Loading skeleton */}
            {isLoading && (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 mb-8">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="rounded-xl overflow-hidden bg-surface-container-lowest border border-outline-variant animate-pulse">
                    <div className="aspect-[2/3] bg-surface-container-high" />
                    <div className="p-5 space-y-2">
                      <div className="h-4 bg-surface-container-high rounded w-3/4" />
                      <div className="h-3 bg-surface-container rounded w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* ── Movies results ─────────────────────────────────────── */}
            {backendMovies.length > 0 && (
              <>
                <div className="flex items-center gap-2 mb-4">
                  <Film size={16} className="text-primary" />
                  <span className="text-xs font-bold tracking-widest uppercase text-primary">{t('movieSearch.moviesLabel', 'Movies')}</span>
                </div>
                <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 mb-10">
                  {backendMovies.map((movie) => (
                    <article
                      key={movie.id}
                      className="rounded-xl overflow-hidden bg-surface-container-lowest border border-outline-variant hover:shadow-lg transition-shadow"
                    >
                      <Link to={`/movies/${movie.id}`}>
                        <img
                          src={movie.posterUrl || genericPoster}
                          alt={movie.title}
                          className="w-full aspect-[2/3] object-cover"
                          onError={(e) => {
                            const target = e.target as HTMLImageElement;
                            target.onerror = null;
                            target.src = genericPoster;
                          }}
                        />
                      </Link>
                      <div className="p-5 space-y-2">
                        <Link to={`/movies/${movie.id}`} className="block text-lg font-bold hover:opacity-90 transition-colors">
                          {movie.title}
                        </Link>
                        <p className="text-xs text-on-surface-variant">{(movie.genres || []).join(', ')} – {formatDuration(movie.durationMinutes)}</p>
                        <p className="text-sm text-on-surface-variant">
                          {new Date(movie.releaseDate).toLocaleDateString('vi-VN')}
                        </p>
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-on-surface-variant">{movie.ageRating}</span>
                          <RatingBadge type="movie" id={movie.id} />
                          <Link to={`/movies/${movie.id}`} className="text-sm font-semibold text-primary hover:underline min-h-[36px] inline-flex items-center">
                            {t('movieSearch.detailsBook', 'Details & Book')}
                          </Link>
                        </div>
                      </div>
                    </article>
                  ))}
                </section>
              </>
            )}

            {/* ── Events results ─────────────────────────────────────── */}
            {backendEvents.length > 0 && (
              <>
                <div className="flex items-center gap-2 mb-4">
                  <Calendar size={16} className="text-amber-500" />
                  <span className="text-xs font-bold tracking-widest uppercase text-amber-600">{t('movieSearch.eventsLabel', 'Events')}</span>
                </div>
                <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                  {backendEvents.map((event) => {
                    return (
                      <article
                        key={event.id}
                        className="rounded-xl overflow-hidden bg-surface-container-lowest border border-outline-variant hover:shadow-lg transition-shadow"
                      >
                        <Link to={`/events/${event.id}`}>
                          <img
                            src={event.imageUrl || genericPoster}
                            alt={event.name}
                            className="w-full aspect-[2/3] object-cover"
                            onError={(e) => {
                              const target = e.target as HTMLImageElement;
                              target.onerror = null;
                              target.src = genericPoster;
                            }}
                          />
                        </Link>
                        <div className="p-5 space-y-2">
                          <Link to={`/events/${event.id}`} className="block text-lg font-bold hover:text-amber-600 transition-colors">
                            {event.name}
                          </Link>
                          <div className="text-sm text-on-surface-variant flex items-center gap-2">
                            <Calendar size={14} className="text-on-surface-variant" />
                            <span>{new Date(event.startTime).toLocaleDateString('vi-VN')} - {new Date(event.endTime).toLocaleDateString('vi-VN')}</span>
                          </div>
                          <div className="text-sm text-on-surface-variant flex items-center gap-2">
                            <MapPin size={14} className="text-on-surface-variant" />
                            <span>{event.venue}</span>
                          </div>
                          <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-on-surface-variant">{t('movieSearch.specialEvent', 'Special Event')}</span>
                            <RatingBadge type="event" id={event.id} />
                            <Link to={`/events/${event.id}`} className="text-sm font-semibold text-amber-600 hover:underline min-h-[36px] inline-flex items-center">
                              {t('movieSearch.viewDetails', 'View Details')}
                            </Link>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </section>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
};

