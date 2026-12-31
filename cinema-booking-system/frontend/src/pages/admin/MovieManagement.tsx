import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { AdminTopBar } from '../../components/admin/AdminTopBar';
import { useAdminMovies } from '../../hooks/useAdminMovies';
import { MovieModal } from '../../components/admin/modals/MovieModal';
import { GenreManagementModal } from '../../components/admin/modals/GenreManagementModal';
import { RatingBadge } from '../../components/Review/RatingBadge';
import { movieService } from '../../services/movieService';
import { recommendationService } from '../../services/recommendationService';
import { ImdbImportModal } from '../../components/admin/modals/ImdbImportModal';
import { AdminDataState, AdminTableSkeleton } from '../../components/admin/AdminDataState';
import { useTranslation } from 'react-i18next';

export const MovieManagement: React.FC = () => {
  const { t } = useTranslation();
  const { movies, isLoading, isRetrying, retry, addMovie, updateMovie, deleteMovie } = useAdminMovies();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGenreModalOpen, setIsGenreModalOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [recalculateMessage, setRecalculateMessage] = useState('');
  const [selectedMovie, setSelectedMovie] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const filteredMovies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return movies.filter((movie) => {
      if (statusFilter !== 'all' && movie.status !== statusFilter) return false;
      if (!q) return true;
      return (
        movie.title.toLowerCase().includes(q) ||
        movie.status.toLowerCase().includes(q)
      );
    });
  }, [movies, searchQuery, statusFilter]);

  const handleRecalculate = async () => {
    setRecalculateMessage('');
    try {
      await recommendationService.recalculateMaxDissimilarity();
      setRecalculateMessage(t('adminMovies.recalculated', 'Similarity threshold updated.'));
    } catch {
      setRecalculateMessage(t('adminMovies.recalculateFailed', 'Could not recalculate similarity.'));
    }
  };

  const handleAddClick = () => {
    setSelectedMovie(null);
    setIsModalOpen(true);
  };

  const handleEditClick = async (id: number) => {
    try {
      const fullMovie = await movieService.getMovieById(id);
      setSelectedMovie(fullMovie);
      setIsModalOpen(true);
    } catch (error) {
      console.error('Failed to fetch movie details', error);
      const movie = movies.find(m => m.id === id);
      setSelectedMovie(movie);
      setIsModalOpen(true);
    }
  };

  const handleDeleteClick = async (id: number) => {
    if (window.confirm(t('adminMovies.deleteConfirm', 'Are you sure you want to delete this movie?'))) {
      await deleteMovie(id);
    }
  };

  const handleModalSubmit = async (data: any) => {
    if (selectedMovie) {
      await updateMovie(selectedMovie.id, data);
    } else {
      await addMovie(data);
    }
  };

  return (
    <AdminLayout activeItemId="movies">
      <AdminTopBar title={t('adminMovies.console', 'Admin Console')} searchPlaceholder={t('adminMovies.search', 'Search movies, tags, or status...')} />
      <main className="p-6 md:p-10 min-h-screen">
        <AdminPageHeader
          eyebrow={t('adminMovies.eyebrow', 'Catalog Control')}
          title={t('adminMovies.title', 'Movie Management')}
          subtitle={t('adminMovies.subtitle', 'Curate releases, adjust availability, and maintain the lineup.')}
          actions={
            <div className="flex flex-wrap gap-3">
              <button onClick={() => setIsImportOpen(true)} className="px-4 py-2 bg-surface-container-high text-on-surface rounded-lg font-semibold text-sm hover:bg-surface-container-highest">
                {t('adminMovies.importImdb', 'Import IMDb')}
              </button>
              <button onClick={handleRecalculate} className="px-4 py-2 bg-surface-container-high text-on-surface rounded-lg font-semibold text-sm hover:bg-surface-container-highest">
                {t('adminMovies.recalculate', 'Recalculate similarity')}
              </button>
              <button onClick={() => setIsGenreModalOpen(true)} className="px-4 py-2 bg-surface-container-high text-on-surface rounded-lg font-semibold text-sm hover:bg-surface-container-highest flex items-center gap-2">
                {t('adminMovies.manageGenres', 'Manage Genres')}
              </button>
              <button onClick={handleAddClick} className="px-4 py-2 bg-primary text-on-primary rounded-lg font-semibold text-sm hover:opacity-90 flex items-center gap-2">
                <Plus className="w-4 h-4" />
                {t('adminMovies.addMovie', 'Add Movie')}
              </button>
            </div>
          }
        />
        {recalculateMessage && (
          <p className="mt-4 text-sm text-on-surface-variant">{recalculateMessage}</p>
        )}

        <section className="mt-10 bg-surface-container-lowest rounded-xl overflow-hidden border border-outline-variant/20">
          <div className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-surface-container-low/40">
            <div className="flex items-center gap-3 bg-surface-container-highest px-4 py-2 rounded-lg w-full md:w-80">
              <Search className="w-4 h-4 text-outline" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-transparent border-none focus:ring-0 text-sm w-full placeholder:text-outline outline-none"
                placeholder={t('adminMovies.searchTitle', 'Search by title or status')}
                type="search"
              />
            </div>
            <div className="flex items-center gap-2 text-xs font-semibold">
              {(
                [
                  { id: 'all', label: t('common.all', 'All') },
                  { id: 'active', label: t('adminMovies.active', 'Active') },
                  { id: 'inactive', label: t('adminMovies.inactive', 'Inactive') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <AdminDataState
            isLoading={isLoading}
            isEmpty={!isLoading && movies.length === 0}
            onRetry={retry}
            isRetrying={isRetrying}
            emptyMessage={t('adminMovies.empty', 'No movies found.')}
            skeleton={<AdminTableSkeleton rows={5} cols={5} />}
          >
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low/50">
                <tr>
                  <th className="px-6 py-4 text-[10px] uppercase tracking-widest font-bold text-secondary">{t('adminMovies.colTitle', 'Title')}</th>
                  <th className="px-6 py-4 text-[10px] uppercase tracking-widest font-bold text-secondary">{t('adminMovies.colStatus', 'Status')}</th>
                  <th className="px-6 py-4 text-[10px] uppercase tracking-widest font-bold text-secondary">{t('adminMovies.colBookings', 'Bookings')}</th>
                  <th className="px-6 py-4 text-[10px] uppercase tracking-widest font-bold text-secondary">{t('adminMovies.colRating', 'Rating')}</th>
                  <th className="px-6 py-4 text-[10px] uppercase tracking-widest font-bold text-secondary text-right">{t('adminMovies.colActions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {filteredMovies.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-10 text-center text-sm text-on-surface-variant">
                      {t('adminMovies.emptyMatch', 'No movies match your search.')}
                    </td>
                  </tr>
                ) : (
                  filteredMovies.map((movie) => (
                    <tr key={movie.id} className="hover:bg-surface-container-low transition-colors">
                      <td className="px-6 py-4 font-medium text-on-surface">{movie.title}</td>
                      <td className="px-6 py-4">
                        <span
                          className={`px-2 py-1 rounded text-[10px] font-bold uppercase tracking-tight ${
                            movie.status === 'active'
                              ? 'bg-success-container text-on-success-container'
                              : movie.status === 'draft'
                                ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                                : 'bg-surface-container text-on-surface-variant'
                          }`}
                        >
                          {movie.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-on-surface">{movie.bookings}</td>
                      <td className="px-6 py-4 text-sm text-on-surface"><RatingBadge type="movie" id={movie.id} /></td>
                      <td className="px-6 py-4 text-right space-x-2">
                        <button onClick={() => handleEditClick(movie.id)} className="px-3 py-1 bg-primary text-on-primary rounded text-xs hover:opacity-90">{t('adminMovies.edit', 'Edit')}</button>
                        <button onClick={() => handleDeleteClick(movie.id)} className="px-3 py-1 bg-error text-on-error rounded text-xs hover:opacity-90">{t('adminMovies.delete', 'Delete')}</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </AdminDataState>
        </section>
      </main>

      <MovieModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleModalSubmit}
        initialData={selectedMovie}
      />

      <GenreManagementModal 
        isOpen={isGenreModalOpen}
        onClose={() => setIsGenreModalOpen(false)}
      />

      <ImdbImportModal isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} />
    </AdminLayout>
  );
};
