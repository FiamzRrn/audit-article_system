'use strict';

// Entry point programatik (dipakai test & integrasi lain).
const { loadEnv } = require('./lib/env');
loadEnv();

const config = require('./lib/config');
const db = require('./lib/db');
const logger = require('./lib/logger');
const util = require('./lib/util');
const validate = require('./lib/validate');
const html = require('./lib/html');
const text = require('./lib/text');
const http = require('./lib/http');
const concurrency = require('./lib/concurrency');
const { runAudit } = require('./audit/engine');
const { runLayer1 } = require('./audit/layer1');
const scoring = require('./audit/scoring');
const { runLayer2 } = require('./audit/layer2');
const { GeminiClient } = require('./audit/geminiClient');
const schema = require('./audit/schema');
const grouping = require('./grouping/grouping');
const { computeWindow, ingestSite } = require('./ingestion/ingest');
const { WordPressClient } = require('./ingestion/wordpressClient');
const { FixtureSource } = require('./ingestion/fixtureSource');
const { writeReports } = require('./reporting/report');
const performance = require('./performance');

module.exports = {
  config, db, logger, util, validate, html, text, http, concurrency,
  runAudit, runLayer1, scoring, runLayer2, GeminiClient, schema, grouping,
  computeWindow, ingestSite, WordPressClient, FixtureSource, writeReports, performance,
};
