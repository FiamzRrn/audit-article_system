'use strict';

// Definisi situs fixture site-b ("Bisnis Digital ID").

const articles = require('./site-b/articles');

module.exports = {
  site: {
    id: 'site-b',
    name: 'Bisnis Digital ID',
    url: 'https://site-b.example',
    sourceLabel: 'generator-v2',
    generator: 'generator-v2',
    language: 'id',
    timezone: 'Asia/Jakarta',
    promptVersion: 'v2.3.0',
    aiModel: 'gemini-3.5-flash',
    author: 'Redaksi Bisnis Digital',
  },
  categories: [
    { id: 1, name: 'Uncategorized', slug: 'uncategorized', count: 0 },
    { id: 2, name: 'Digital Marketing', slug: 'digital-marketing', count: 2 },
    { id: 3, name: 'Desain', slug: 'desain', count: 1 },
  ],
  tags: [
    { id: 21, name: 'Digital Marketing', slug: 'digital-marketing', count: 2 },
    { id: 22, name: 'UMKM', slug: 'umkm', count: 2 },
    { id: 23, name: 'Logo', slug: 'logo', count: 1 },
    { id: 24, name: 'Branding', slug: 'branding', count: 1 },
    { id: 25, name: 'Konsultasi', slug: 'konsultasi', count: 1 },
  ],
  // 201 terindex atas; 202 tidak terindex; 203 terindex bawah (posisi > 10).
  gsc: {
    201: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-20T03:00:00Z' },
      search: { clicks: 58, impressions: 990, ctr: 0.0586, position: 2.4 },
    },
    202: {
      inspect: { verdict: 'FAIL', coverageState: 'Crawled - currently not indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-18T03:00:00Z' },
      search: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    },
    203: {
      inspect: { verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-12-21T03:00:00Z' },
      search: { clicks: 4, impressions: 310, ctr: 0.0129, position: 14.2 },
    },
  },
  ghostRows: [],
  articles: [...Object.values(articles)],
};
