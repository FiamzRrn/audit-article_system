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
  // Data GSC fixture per post id (pengganti URL Inspection + Search Analytics API).
  // 101 & 104 terindex atas; 103 & 105 terindex bawah; 107 terindex tanpa impresi;
  // 102 & 108 tidak terindex; 106 sengaja tidak punya data -> belum diketahui.
  gsc: {
    101: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-20T03:00:00Z' },
      search: { clicks: 96, impressions: 1500, ctr: 0.064, position: 3.2 },
    },
    102: {
      inspect: { verdict: 'FAIL', coverageState: 'Crawled - currently not indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-18T03:00:00Z' },
      search: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    },
    103: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-21T03:00:00Z' },
      search: { clicks: 3, impressions: 240, ctr: 0.0125, position: 18.4 },
    },
    104: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-22T03:00:00Z' },
      search: { clicks: 35, impressions: 820, ctr: 0.0427, position: 6.1 },
    },
    105: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-22T03:00:00Z' },
      search: { clicks: 1, impressions: 110, ctr: 0.0091, position: 24.7 },
    },
    107: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-19T03:00:00Z' },
      search: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    },
    108: {
      inspect: { verdict: 'FAIL', coverageState: 'Not found (404)', indexingState: 'INDEXING_ALLOWED', pageFetchState: 'NOT_FOUND', lastCrawlTime: '2026-12-17T03:00:00Z' },
      search: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    },
  },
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
