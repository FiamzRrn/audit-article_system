'use strict';

// Definisi situs fixture site-a ("Jurnal SEO Nusantara").
// 8 artikel dalam window default 30 +/- 5 hari, masing-masing mewakili satu skenario audit.

const articles1 = require('./site-a/articles-1');
const articles2 = require('./site-a/articles-2');

module.exports = {
  site: {
    id: 'site-a',
    name: 'Jurnal SEO Nusantara',
    url: 'https://site-a.example',
    sourceLabel: 'generator-v1',
    generator: 'generator-v1',
    language: 'id',
    timezone: 'Asia/Jakarta',
    promptVersion: 'legacy-hardcoded-v1',
    aiModel: 'gemini-3.5-flash-lite',
    author: 'Tim Redaksi',
  },
  categories: [
    { id: 1, name: 'Uncategorized', slug: 'uncategorized', count: 0 },
    { id: 2, name: 'SEO', slug: 'seo', count: 6 },
    { id: 3, name: 'Content Marketing', slug: 'content-marketing', count: 1 },
    { id: 4, name: 'Teknis', slug: 'teknis', count: 1 },
  ],
  tags: [
    { id: 11, name: 'SEO', slug: 'seo', count: 6 },
    { id: 12, name: 'Jasa SEO', slug: 'jasa-seo', count: 3 },
    { id: 13, name: 'Jakarta', slug: 'jakarta', count: 3 },
    { id: 14, name: 'Tips SEO', slug: 'tips-seo', count: 1 },
    { id: 15, name: 'Content Marketing', slug: 'content-marketing', count: 1 },
    { id: 16, name: 'Audit Teknis', slug: 'audit-teknis', count: 3 },
    { id: 17, name: 'Kecepatan Website', slug: 'kecepatan-website', count: 1 },
    { id: 18, name: 'Digital Marketing', slug: 'digital-marketing', count: 1 },
  ],
  ghostRows: [
    {
      id: 9001,
      wp_post_id: 99999,
      wp_link: 'https://site-a.example/artikel-hilang-di-wordpress/',
      keyword: 'artikel ghost',
      title: 'Artikel Ghost',
      meta_title: 'Artikel Ghost di Generator',
      meta_description: 'Artikel yang tercatat published di generator tetapi tidak ada di WordPress.',
      slug: 'artikel-hilang-di-wordpress',
      status: 'published',
      prompt_version: 'legacy-hardcoded-v1',
      ai_model: 'gemini-3.5-flash-lite',
    },
  ],
  articles: [...Object.values(articles1), ...Object.values(articles2)],
};
