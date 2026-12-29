'use strict';

// Logger sederhana dengan masking secret. Semua output yang dicetak ke terminal
// atau ditulis ke log WAJIB lewat logger ini.

const SECRET_NAME_RE = /(SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|APP_PASSWORD|PRIVATE_KEY|DATABASE_URL|SERVICE_ACCOUNT|ANON_KEY|CREDENTIALS_KEY|AUTHORIZATION)/i;
const MIN_SECRET_LEN = 6;

function collectSecrets() {
  const values = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (!value) continue;
    if (SECRET_NAME_RE.test(key) && String(value).length >= MIN_SECRET_LEN) {
      values.push(String(value));
    }
  }
  return values;
}

function maskString(text) {
  let out = String(text === undefined || text === null ? '' : text);
  if (!out) return out;

  // Basic / Bearer authorization values
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1***');
  out = out.replace(/(Basic\s+)[A-Za-z0-9+/=]{6,}/gi, '$1***');
  // Query string key / token / password
  out = out.replace(/([?&](?:key|api_key|apikey|token|secret|password|pass|access_token)=)[^&\s"']+/gi, '$1***');
  // JSON-like fields
  out = out.replace(/("(?:api_key|apiKey|password|app_password|token|secret|private_key)"\s*:\s*")[^"]+(")/gi, '$1***$2');
  // Postgres credentials in URLs
  out = out.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s/]+(@)/gi, '$1***$2');
  // Google API keys & JWTs & Supabase keys as generic patterns
  out = out.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '***');
  out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '***');
  out = out.replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}\b/g, '***');
  // PEM private keys
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '***');

  // Known secret env values (catches anything not covered by patterns)
  for (const secret of collectSecrets()) {
    if (secret && out.includes(secret)) {
      out = out.split(secret).join('***');
    }
  }
  return out;
}

function createLogger(options = {}) {
  const quiet = Boolean(options.quiet);
  const debugEnabled = Boolean(options.debug || process.env.AUDIT_DEBUG === '1');
  const sink = options.sink || console;

  function line(level, args) {
    const time = new Date().toISOString().slice(11, 19);
    const text = args
      .map((arg) => {
        if (arg instanceof Error) return `${arg.message}`;
        if (typeof arg === 'string') return arg;
        try { return JSON.stringify(arg); } catch { return String(arg); }
      })
      .join(' ');
    return `[${time}] [${level}] ${maskString(text)}`;
  }

  return {
    info(...args) { if (!quiet) sink.log(line('INFO', args)); },
    warn(...args) { if (!quiet) sink.error(line('WARN', args)); },
    error(...args) { if (!quiet) sink.error(line('ERROR', args)); },
    debug(...args) { if (!quiet && debugEnabled) sink.log(line('DEBUG', args)); },
    mask: maskString,
    raw(...args) { if (!quiet) sink.log(...args.map((a) => maskString(a))); },
  };
}

const defaultLogger = createLogger();

module.exports = { createLogger, maskString, defaultLogger, collectSecrets };
