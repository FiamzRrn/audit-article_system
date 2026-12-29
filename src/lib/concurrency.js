'use strict';

// Utilitas concurrency & retry sederhana (tanpa dependency).

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Jalankan fn(item, index) untuk semua item dengan batas concurrency.
// Urutan hasil mengikuti urutan input. Error per item ditangkap dan
// dikembalikan sebagai { ok: false, error } agar item lain tetap jalan.
async function mapLimit(items, limit, fn, { stopOnError = false } = {}) {
  const list = Array.from(items || []);
  const concurrency = Math.max(1, Number(limit) || 1);
  const results = new Array(list.length);
  let nextIndex = 0;
  let failed = false;

  async function worker() {
    while (true) {
      if (failed) return;
      const index = nextIndex++;
      if (index >= list.length) return;
      try {
        results[index] = { ok: true, value: await fn(list[index], index) };
      } catch (error) {
        results[index] = { ok: false, error };
        if (stopOnError) failed = true;
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function withRetry(fn, options = {}) {
  const retries = Number.isFinite(options.retries) ? options.retries : 2;
  const baseDelayMs = Number.isFinite(options.baseDelayMs) ? options.baseDelayMs : 500;
  const maxDelayMs = Number.isFinite(options.maxDelayMs) ? options.maxDelayMs : 15000;
  const shouldRetry = options.shouldRetry || (() => true);
  const onRetry = options.onRetry || (() => {});
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === retries || !shouldRetry(error, attempt)) break;
      const delay = Math.min(maxDelayMs, baseDelayMs * (2 ** attempt)) + Math.floor(Math.random() * 150);
      onRetry({ attempt: attempt + 1, delay, error });
      await sleep(delay);
    }
  }
  throw lastError;
}

// Antrean sederhana untuk membatasi laju request (mis. LLM / WP).
class RateLimiter {
  constructor({ concurrency = 1, minIntervalMs = 0 } = {}) {
    this.concurrency = Math.max(1, concurrency);
    this.minIntervalMs = Math.max(0, minIntervalMs);
    this.active = 0;
    this.lastStart = 0;
    this.queue = [];
  }

  schedule(task) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this._drain();
    });
  }

  _drain() {
    if (this.active >= this.concurrency || !this.queue.length) return;
    const wait = Math.max(0, this.lastStart + this.minIntervalMs - Date.now());
    this.active++;
    const job = this.queue.shift();
    setTimeout(() => {
      this.lastStart = Date.now();
      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.active--;
          this._drain();
        });
    }, wait);
  }
}

module.exports = { sleep, mapLimit, withRetry, RateLimiter };
