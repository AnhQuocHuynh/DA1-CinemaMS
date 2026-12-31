import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../contexts/ToastContext';
import { uploadImageToCloudinary, uploadVideoToCloudinary } from '../../../utils/cloudinary';
import { movieService } from '../../../services/movieService';
import { Plus } from 'lucide-react';

interface MovieModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: any) => Promise<void>;
  initialData?: any;
}

export const MovieModal: React.FC<MovieModalProps> = ({ isOpen, onClose, onSubmit, initialData }) => {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    durationMinutes: '',
    releaseDate: '',
    ageRating: 'PG-13',
    posterUrl: '',
    trailerUrl: '',
    language: 'English',
    region: 'USA',
    director: '',
    actors: '',
    imdbRating: '',
    active: true,
    genreIds: [] as number[],
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingPoster, setIsUploadingPoster] = useState(false);
  const [isUploadingTrailer, setIsUploadingTrailer] = useState(false);
  const [availableGenres, setAvailableGenres] = useState<{ id: number; name: string }[]>([]);
  const [newGenreName, setNewGenreName] = useState('');
  const [isAddingGenre, setIsAddingGenre] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setNewGenreName('');
      return;
    }

    let isMounted = true;

    const initializeModal = async () => {
      try {
        const genres = await movieService.getGenres();
        if (!isMounted) return;
        setAvailableGenres(genres);

        if (initialData) {
          setFormData({
            title: initialData.title || '',
            description: initialData.description || '',
            durationMinutes: initialData.durationMinutes !== undefined && initialData.durationMinutes !== null 
              ? String(initialData.durationMinutes) 
              : '',
            releaseDate: initialData.releaseDate 
              ? new Date(initialData.releaseDate).toISOString().split('T')[0] 
              : '',
            ageRating: initialData.ageRating || 'PG-13',
            posterUrl: initialData.posterUrl || '',
            trailerUrl: initialData.trailerUrl || '',
            language: initialData.language || 'English',
            region: initialData.region || 'USA',
            director: initialData.director || '',
            actors: initialData.actors || '',
            imdbRating: initialData.imdbRating != null ? String(initialData.imdbRating) : '',
            active: initialData.active ?? true,
            genreIds: initialData.genres 
              ? initialData.genres
                  .map((g: string | { id?: number; name?: string }) => {
                    if (typeof g === 'object' && g?.id) return g.id;
                    const name = typeof g === 'string' ? g : g?.name;
                    return genres.find((item) => item.name.toLowerCase() === name?.toLowerCase())?.id;
                  })
                  .filter(Boolean) as number[]
              : (initialData.genreIds || []),
          });
        } else {
          setFormData({
            title: '',
            description: '',
            durationMinutes: '120',
            releaseDate: new Date().toISOString().split('T')[0],
            ageRating: 'PG-13',
            posterUrl: '',
            trailerUrl: '',
            language: 'English',
            region: 'USA',
            director: '',
            actors: '',
            imdbRating: '',
            active: true,
            genreIds: [],
          });
        }
      } catch (err) {
        console.error('Failed to load genres for movie modal', err);
        if (!isMounted) return;
        if (initialData) {
          setFormData({
            title: initialData.title || '',
            description: initialData.description || '',
            durationMinutes: initialData.durationMinutes !== undefined && initialData.durationMinutes !== null 
              ? String(initialData.durationMinutes) 
              : '',
            releaseDate: initialData.releaseDate 
              ? new Date(initialData.releaseDate).toISOString().split('T')[0] 
              : '',
            ageRating: initialData.ageRating || 'PG-13',
            posterUrl: initialData.posterUrl || '',
            trailerUrl: initialData.trailerUrl || '',
            language: initialData.language || 'English',
            region: initialData.region || 'USA',
            director: initialData.director || '',
            actors: initialData.actors || '',
            imdbRating: initialData.imdbRating != null ? String(initialData.imdbRating) : '',
            active: initialData.active ?? true,
            genreIds: initialData.genreIds || [],
          });
        } else {
          setFormData({
            title: '',
            description: '',
            durationMinutes: '120',
            releaseDate: new Date().toISOString().split('T')[0],
            ageRating: 'PG-13',
            posterUrl: '',
            trailerUrl: '',
            language: 'English',
            region: 'USA',
            director: '',
            actors: '',
            imdbRating: '',
            active: true,
            genreIds: [],
          });
        }
      }
    };

    initializeModal();

    return () => {
      isMounted = false;
    };
  }, [isOpen, initialData]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked : value,
    }));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingPoster(true);
    try {
      const url = await uploadImageToCloudinary(file);
      setFormData((prev) => ({ ...prev, posterUrl: url }));
      addToast(t('adminMovieModal.imageUploadSuccess', 'Image uploaded successfully'), 'success');
    } catch (err: any) {
      console.warn('Cloudinary upload failed', err);
      addToast(err?.message || t('adminMovieModal.imageUploadError', 'Image upload failed. Please configure Cloudinary or paste a poster URL.'), 'error');
    } finally {
      setIsUploadingPoster(false);
    }
  };

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingTrailer(true);
    try {
      const url = await uploadVideoToCloudinary(file);
      setFormData((prev) => ({ ...prev, trailerUrl: url }));
      addToast(t('adminMovieModal.videoUploadSuccess', 'Video uploaded successfully'), 'success');
    } catch (err: any) {
      addToast(err?.message || t('adminMovieModal.videoUploadError', 'Failed to upload video'), 'error');
    } finally {
      setIsUploadingTrailer(false);
    }
  };

  const handleAddInlineGenre = async () => {
    const trimmed = newGenreName.trim();
    if (!trimmed) return;

    // If genre already exists in availableGenres, select it directly to prevent duplicate API errors
    const existing = availableGenres.find(
      (g) => g.name.trim().toLowerCase() === trimmed.toLowerCase()
    );

    if (existing) {
      setFormData((prev) => ({
        ...prev,
        genreIds: prev.genreIds.includes(existing.id)
          ? prev.genreIds
          : [...prev.genreIds, existing.id],
      }));
      setNewGenreName('');
      addToast(t('adminMovieModal.genreSelected', { name: existing.name, defaultValue: 'Genre "{{name}}" selected' }), 'info');
      return;
    }

    setIsAddingGenre(true);
    try {
      const addedGenre = await movieService.createGenre(trimmed);
      setAvailableGenres((prev) => [...prev, addedGenre]);
      setFormData((prev) => ({ ...prev, genreIds: [...prev.genreIds, addedGenre.id] }));
      setNewGenreName('');
      addToast(t('adminMovieModal.genreAddSuccess', 'Genre added successfully'), 'success');
    } catch (err: any) {
      addToast(err?.message || t('adminMovieModal.genreAddError', 'Failed to add genre'), 'error');
    } finally {
      setIsAddingGenre(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Strict Validation
    if (!formData.title.trim()) return addToast(t('adminMovieModal.titleRequired', 'Title is required'), 'error');

    const finalDuration = Number(formData.durationMinutes) > 0 ? Number(formData.durationMinutes) : 120;
    const finalReleaseDate = formData.releaseDate || new Date().toISOString().split('T')[0];
    const finalPosterUrl = formData.posterUrl.trim();

    const finalImdb = formData.imdbRating && !isNaN(Number(formData.imdbRating)) ? Number(formData.imdbRating) : null;

    setIsSubmitting(true);
    try {
      await onSubmit({
        ...formData,
        durationMinutes: finalDuration,
        releaseDate: finalReleaseDate,
        posterUrl: finalPosterUrl,
        genreIds: formData.genreIds,
        region: formData.region?.trim() || null,
        director: formData.director?.trim() || null,
        actors: formData.actors?.trim() || null,
        imdbRating: finalImdb
      });
      addToast(
        initialData
          ? t('adminMovieModal.updateSuccess', 'Movie successfully updated!')
          : t('adminMovieModal.addSuccess', 'Movie successfully added!'),
        'success'
      );
      onClose();
    } catch (err: any) {
      addToast(err?.message || t('adminMovieModal.saveError', 'Failed to save movie'), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-surface-container-lowest w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-surface-container flex items-center justify-between bg-surface-container-low/50">
          <h2 className="text-xl font-bold text-on-surface">{initialData ? t('adminMovieModal.editTitle', 'Edit Movie') : t('adminMovieModal.addTitle', 'Add New Movie')}</h2>
          <button onClick={onClose} aria-label={t('common.close', 'Close')} className="text-on-surface-variant hover:text-error transition-colors p-1 rounded-md hover:bg-surface-container">
            ✕
          </button>
        </div>
        
        <div className="p-6 overflow-y-auto flex-1">
          <form id="movie-form" onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.movieTitle', 'Movie Title')} <span className="text-error">*</span></label>
                <input required type="text" name="title" value={formData.title} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.titlePlaceholder', 'e.g. Inception')} />
              </div>
              
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.duration', 'Duration (mins)')} <span className="text-error">*</span></label>
                <input required type="number" min="1" name="durationMinutes" value={formData.durationMinutes} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.durationPlaceholder', 'e.g. 148')} />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.releaseDate', 'Release Date')} <span className="text-error">*</span></label>
                <input required type="date" name="releaseDate" value={formData.releaseDate} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.ageRating', 'Age Rating')}</label>
                <select name="ageRating" value={formData.ageRating} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none">
                  <option value="G">G</option>
                  <option value="PG">PG</option>
                  <option value="PG-13">PG-13</option>
                  <option value="R">R</option>
                  <option value="NC-17">NC-17</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.language', 'Language')}</label>
                <input type="text" name="language" value={formData.language} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.languagePlaceholder', 'e.g. English')} />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.region', 'Country / Region')}</label>
                <input list="country-suggestions" type="text" name="region" value={formData.region} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.regionPlaceholder', 'e.g. USA, Vietnam, South Korea...')} />
                <datalist id="country-suggestions">
                  <option value="Vietnam" />
                  <option value="USA" />
                  <option value="UK" />
                  <option value="South Korea" />
                  <option value="Japan" />
                  <option value="France" />
                  <option value="Germany" />
                  <option value="China" />
                  <option value="India" />
                  <option value="Thailand" />
                  <option value="Spain" />
                  <option value="Italy" />
                  <option value="Canada" />
                  <option value="Australia" />
                </datalist>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.director', 'Director')}</label>
                <input type="text" name="director" value={formData.director} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.directorPlaceholder', 'e.g. Christopher Nolan')} />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.imdbRating', 'IMDb Rating (0.0 - 10.0)')}</label>
                <input type="number" step="0.1" min="0" max="10" name="imdbRating" value={formData.imdbRating} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.imdbPlaceholder', 'e.g. 8.6')} />
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.actors', 'Cast & Actors')}</label>
                <input type="text" name="actors" value={formData.actors} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder={t('adminMovieModal.actorsPlaceholder', 'e.g. Leonardo DiCaprio, Joseph Gordon-Levitt, Elliot Page')} />
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.posterUrl', 'Poster URL')}</label>
                <div className="flex gap-2 items-center">
                  <input type="text" name="posterUrl" value={formData.posterUrl} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder="https://..." />
                  <label className="cursor-pointer bg-primary text-on-primary px-4 py-3 rounded-lg font-bold text-sm flex items-center justify-center hover:opacity-90 transition-colors whitespace-nowrap h-full">
                    {isUploadingPoster ? t('adminMovieModal.uploading', 'Uploading...') : t('adminMovieModal.uploadImage', 'Upload Image')}
                    <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={isUploadingPoster} />
                  </label>
                </div>
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.trailerUrl', 'Trailer URL')}</label>
                <div className="flex gap-2 items-center">
                  <input type="url" name="trailerUrl" value={formData.trailerUrl} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none" placeholder="https://youtube.com/..." />
                  <label className="cursor-pointer bg-primary text-on-primary px-4 py-3 rounded-lg font-bold text-sm flex items-center justify-center hover:opacity-90 transition-colors whitespace-nowrap h-full">
                    {isUploadingTrailer ? t('adminMovieModal.uploading', 'Uploading...') : t('adminMovieModal.uploadVideo', 'Upload Video')}
                    <input type="file" accept="video/*" className="hidden" onChange={handleVideoUpload} disabled={isUploadingTrailer} />
                  </label>
                </div>
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.genres', 'Genres')}</label>
                <div className="flex flex-wrap gap-2">
                  {availableGenres.map(genre => (
                    <button
                      key={genre.id}
                      type="button"
                      onClick={() => {
                        setFormData(prev => ({
                          ...prev,
                          genreIds: prev.genreIds.includes(genre.id)
                            ? prev.genreIds.filter(id => id !== genre.id)
                            : [...prev.genreIds, genre.id]
                        }));
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                        formData.genreIds.includes(genre.id)
                          ? 'bg-primary text-on-primary'
                          : 'bg-surface-container border border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
                      }`}
                    >
                      {genre.name}
                    </button>
                  ))}
                  <div className="flex items-center gap-1">
                    <input 
                      type="text"
                      placeholder={t('adminMovieModal.addGenrePlaceholder', 'Add genre...')}
                      value={newGenreName}
                      onChange={(e) => setNewGenreName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddInlineGenre())}
                      className="bg-surface-container-highest border-none rounded-full px-3 py-1.5 text-xs text-on-surface outline-none focus:ring-1 focus:ring-primary w-28"
                    />
                    {newGenreName.trim() && (
                      <button 
                        type="button" 
                        onClick={handleAddInlineGenre}
                        disabled={isAddingGenre}
                        className="bg-primary text-on-primary p-1.5 rounded-full hover:opacity-90 disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminMovieModal.description', 'Description')}</label>
                <textarea rows={3} name="description" value={formData.description} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none resize-none" placeholder={t('adminMovieModal.descriptionPlaceholder', 'Movie synopsis...')}></textarea>
              </div>

              <div className="space-y-1 md:col-span-2 flex items-center gap-3 mt-2">
                <input type="checkbox" id="active" name="active" checked={formData.active} onChange={handleChange} className="w-4 h-4 text-primary rounded focus:ring-primary border-outline" />
                <label htmlFor="active" className="text-sm font-semibold text-on-surface-variant cursor-pointer">{t('adminMovieModal.activeLabel', 'Movie is active and visible')}</label>
              </div>
            </div>
          </form>
        </div>
        
        <div className="px-6 py-4 border-t border-surface-container bg-surface-container-lowest flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={isSubmitting} className="px-4 py-2 rounded-lg font-bold text-sm text-on-surface-variant hover:bg-surface-container transition-colors disabled:opacity-50">
            {t('common.cancel', 'Cancel')}
          </button>
          <button type="submit" form="movie-form" disabled={isSubmitting} className="px-6 py-2 rounded-lg font-bold text-sm bg-primary text-on-primary hover:opacity-90 transition-colors disabled:opacity-50 flex items-center gap-2 shadow-lg shadow-primary/20">
            {isSubmitting ? t('adminMovieModal.saving', 'Saving...') : t('adminMovieModal.saveMovie', 'Save Movie')}
          </button>
        </div>
      </div>
    </div>
  );
};
