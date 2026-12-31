import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider, Trans, initReactI18next } from 'react-i18next';
import enTranslation from '../../../public/locales/en/translation.json';
import viTranslation from '../../../public/locales/vi/translation.json';

function createTestI18n(lng: 'en' | 'vi') {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    lng,
    fallbackLng: 'en',
    resources: {
      en: { translation: { movieSearch: enTranslation.movieSearch } },
      vi: { translation: { movieSearch: viTranslation.movieSearch } },
    },
    interpolation: { escapeValue: false },
  });
  return instance;
}

function renderShowingResults(lng: 'en' | 'vi', query: string, count: number): string {
  const instance = createTestI18n(lng);
  const trimmedQuery = query.trim();

  return renderToStaticMarkup(
    <I18nextProvider i18n={instance}>
      {trimmedQuery ? (
        <Trans
          i18nKey="movieSearch.showingResults"
          count={count}
          values={{ count, query: trimmedQuery }}
          defaults='Showing {{count}} results for <highlight>"{{query}}"</highlight>'
          components={{
            highlight: <span className="font-semibold text-primary" />,
            '1': <span className="font-semibold text-primary" />,
          }}
        />
      ) : (
        <Trans
          i18nKey="movieSearch.showingAllResults"
          count={count}
          values={{ count, catalogs: instance.t('movieSearch.allCatalogs', 'all catalogs') }}
          defaults="Showing {{count}} results for <highlight>{{catalogs}}</highlight>"
          components={{
            highlight: <span className="font-semibold text-primary" />,
            '1': <span className="font-semibold text-primary" />,
          }}
        />
      )}
    </I18nextProvider>
  );
}

describe('MovieSearch <Trans> interpolation', () => {
  it('interpolates count and query in English without raw placeholders', () => {
    const html = renderShowingResults('en', 'Inception', 8);
    expect(html).toContain('Showing 8 results for <span class="font-semibold text-primary">&quot;Inception&quot;</span>');
    expect(html).not.toContain('{{query}}');
    expect(html).not.toContain('{{count}}');
  });

  it('interpolates count and query in Vietnamese without raw placeholders', () => {
    const html = renderShowingResults('vi', 'Inception', 8);
    expect(html).toContain('Hiển thị 8 kết quả cho <span class="font-semibold text-primary">&quot;Inception&quot;</span>');
    expect(html).not.toContain('{{query}}');
    expect(html).not.toContain('{{count}}');
  });

  it('renders unquoted all catalogs in English when query is empty', () => {
    const html = renderShowingResults('en', '   ', 8);
    expect(html).toBe('Showing 8 results for <span class="font-semibold text-primary">all catalogs</span>');
    expect(html).not.toContain('{{query}}');
    expect(html).not.toContain('{{catalogs}}');
    expect(html).not.toContain('{{count}}');
  });

  it('renders unquoted tất cả danh mục in Vietnamese when query is empty', () => {
    const html = renderShowingResults('vi', '', 8);
    expect(html).toBe('Hiển thị 8 kết quả cho <span class="font-semibold text-primary">tất cả danh mục</span>');
    expect(html).not.toContain('{{query}}');
    expect(html).not.toContain('{{catalogs}}');
    expect(html).not.toContain('{{count}}');
  });
});
