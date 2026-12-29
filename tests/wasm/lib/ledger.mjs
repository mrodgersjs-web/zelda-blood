// Read-only 12-column 100x-engineer-skill verify/ledger.tsv validator.
// 100% parity with .tooling/100x-engineer-skill/lib/verify.mjs.
// Strictly read-only — never modifies files outside tests/.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PROP6_SET } from './constants.mjs';

export const LEDGER_COLUMNS = Object.freeze([
  'id',
  'kind',
  'property',
  'covers',
  'covers_hash',
  'command',
  'level',
  'red',
  'status',
  'checked_at',
  'commit',
  'ran_hash',
]);

export const LEVELS = new Set(['exhaustive', 'bounded', 'sampled']);
export const STATUSES = new Set(['holds', 'broken', 'stale', 'unproven', 'unchecked', 'waived']);
export const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.100x',
  'dist',
  'build',
  'coverage',
  '.next',
  'vendor',
]);
export const RED_MAGIC = '# made by 100x verify mutate';

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const RED_FAIL_RE = /^FAIL\s+\S/m;

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function bodyDigest(text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

export function splitCovers(text) {
  return String(text ?? '')
    .split(',')
    .map((part) => part.trim().replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter(Boolean);
}

export function isSafeRelPath(entry) {
  if (!entry || entry === '-') return false;
  if (path.isAbsolute(entry)) return false;
  const parts = entry.split('/');
  return !parts.includes('..');
}

export function walkCovers(root, entry, out) {
  if (!isSafeRelPath(entry)) return false;
  const full = path.join(root, entry);
  let stat;
  try {
    stat = fs.lstatSync(full);
  } catch {
    return false;
  }
  if (stat.isSymbolicLink()) return fs.existsSync(full);
  if (stat.isFile()) {
    out.push(entry);
    return true;
  }
  if (!stat.isDirectory()) return false;
  for (const name of fs.readdirSync(full).sort()) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    walkCovers(root, `${entry}/${name}`, out);
  }
  return true;
}

export function hashCoversDetail(projectRoot, coversCsv) {
  const entries = splitCovers(coversCsv);
  if (entries.length === 0) {
    return { hash: null, files: 0, missing: [], entries };
  }
  const files = [];
  const missing = [];
  for (const entry of entries) {
    if (!walkCovers(projectRoot, entry, files)) {
      missing.push(entry);
    }
  }
  const uniqueFiles = [...new Set(files)].sort();
  if (missing.length > 0) {
    return { hash: null, files: uniqueFiles.length, missing, entries };
  }
  const h = crypto.createHash('sha256');
  for (const file of uniqueFiles) {
    h.update(`${file}\0`);
    h.update(fs.readFileSync(path.join(projectRoot, file)));
    h.update('\0');
  }
  return {
    hash: h.digest('hex').slice(0, 16),
    files: uniqueFiles.length,
    missing,
    entries,
  };
}

export function hashCovers(projectRoot, coversCsv) {
  return hashCoversDetail(projectRoot, coversCsv).hash;
}

export function readRedRun(raw) {
  const text = String(raw).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[0] !== RED_MAGIC) {
    return { by: 'hand', body: text };
  }
  const field = (index, name) =>
    lines[index]?.startsWith(`# ${name}: `) ? lines[index].slice(name.length + 4) : null;
  const command = field(1, 'command');
  const defect = field(2, 'defect');
  const exit = field(3, 'exit');
  const digest = field(4, 'digest');
  if ([command, defect, exit, digest].includes(null)) {
    return { by: 'tool', broken: 'its header is cut short', body: '' };
  }
  const body = lines.slice(5).join('\n');
  return {
    by: 'tool',
    command,
    defect,
    exit,
    digest,
    body,
    intact: bodyDigest(body) === digest,
  };
}

export function checkRedProof(projectRoot, row) {
  const named = row.red;
  if (!named || named === '-') {
    return { ok: false, why: `missing red proof path (got "${named ?? ''}")` };
  }
  if (!isSafeRelPath(named)) {
    return { ok: false, why: `unsafe red proof path "${named}"` };
  }
  const abs = path.join(projectRoot, named);
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return { ok: false, why: `missing red proof file "${named}"` };
  }
  if (!stat.isFile()) {
    return { ok: false, why: `red proof "${named}" is not a regular file` };
  }
  const made = readRedRun(fs.readFileSync(abs, 'utf8'));
  if (made.by === 'tool') {
    if (made.broken) {
      return { ok: false, why: `red proof "${named}" ${made.broken}` };
    }
    if (row.command && made.command !== oneLine(row.command)) {
      return {
        ok: false,
        why: `red proof "${named}" command mismatch ("${made.command}" != "${oneLine(row.command)}")`,
      };
    }
    if (!made.intact) {
      return { ok: false, why: `red proof "${named}" digest mismatch (body tampered)` };
    }
    if (!RED_FAIL_RE.test(made.body)) {
      return { ok: false, why: `red proof "${named}" lacks /^FAIL\\s+\\S/m line` };
    }
    return { ok: true, by: 'tool', why: '' };
  }
  if (!RED_FAIL_RE.test(made.body)) {
    return { ok: false, why: `red proof "${named}" lacks /^FAIL\\s+\\S/m line` };
  }
  return { ok: true, by: 'hand', why: '' };
}

export function validateLedger(projectRoot, ledgerPath = null) {
  const filePath = ledgerPath ?? path.join(projectRoot, 'verify', 'ledger.tsv');
  if (!fs.existsSync(filePath)) {
    return {
      exists: false,
      ok: false,
      path: filePath,
      rows: [],
      errors: [`Ledger file not found: ${filePath}`],
    };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  const errors = [];
  if (lines.length === 0) {
    return { exists: true, ok: false, path: filePath, rows: [], errors: ['Ledger is empty'] };
  }

  const header = lines[0].split('\t');
  if (
    header.length !== LEDGER_COLUMNS.length ||
    !LEDGER_COLUMNS.every((col, idx) => header[idx] === col)
  ) {
    errors.push(
      `Invalid ledger header: expected [${LEDGER_COLUMNS.join(', ')}], got [${header.join(', ')}]`
    );
  }

  const rows = [];
  const seenIds = new Set();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    if (cols.length !== LEDGER_COLUMNS.length) {
      errors.push(`Line ${i + 1}: expected ${LEDGER_COLUMNS.length} columns, got ${cols.length}`);
      continue;
    }
    const row = Object.fromEntries(LEDGER_COLUMNS.map((c, idx) => [c, cols[idx]]));
    rows.push(row);

    if (!ID_RE.test(row.id)) {
      errors.push(`Line ${i + 1}: invalid id "${row.id}"`);
    }
    if (seenIds.has(row.id)) {
      errors.push(`Line ${i + 1}: duplicate id "${row.id}"`);
    }
    seenIds.add(row.id);

    const isWaiver = row.kind === 'waived' || row.status === 'waived';
    if (isWaiver) {
      if (row.kind !== 'waived' || row.status !== 'waived') {
        errors.push(
          `Line ${i + 1} (${row.id}): inconsistent waiver row (kind="${row.kind}", status="${row.status}")`
        );
      }
      if (!String(row.property ?? '').trim()) {
        errors.push(`Line ${i + 1} (${row.id}): waived row requires non-empty property reason`);
      }
      const entries = splitCovers(row.covers);
      if (entries.length === 0 || !entries.every((e) => isSafeRelPath(e))) {
        errors.push(`Line ${i + 1} (${row.id}): waived row has invalid covers "${row.covers}"`);
      }
      continue;
    }

    if (!PROP6_SET.has(row.kind)) {
      errors.push(`Line ${i + 1} (${row.id}): invalid kind "${row.kind}"`);
    }
    if (!LEVELS.has(row.level)) {
      errors.push(`Line ${i + 1} (${row.id}): invalid level "${row.level}"`);
    }
    if (!STATUSES.has(row.status) || row.status === 'waived') {
      errors.push(`Line ${i + 1} (${row.id}): invalid status "${row.status}"`);
    }
    if (!String(row.property ?? '').trim()) {
      errors.push(`Line ${i + 1} (${row.id}): empty property description`);
    }
    if (!String(row.command ?? '').trim()) {
      errors.push(`Line ${i + 1} (${row.id}): empty command`);
    }

    const coverEntries = splitCovers(row.covers);
    if (coverEntries.length === 0 || !coverEntries.every((e) => isSafeRelPath(e))) {
      errors.push(`Line ${i + 1} (${row.id}): invalid covers "${row.covers}"`);
    }

    if (row.status === 'holds') {
      const detail = hashCoversDetail(projectRoot, row.covers);
      if (detail.missing.length > 0 || !detail.hash) {
        errors.push(
          `Line ${i + 1} (${row.id}): covers target missing for "${row.covers}" (missing=[${detail.missing.join(', ')}])`
        );
      }
      if (!row.covers_hash) {
        errors.push(`Line ${i + 1} (${row.id}): empty covers_hash on holds row`);
      } else if (detail.hash && row.covers_hash !== detail.hash) {
        errors.push(
          `Line ${i + 1} (${row.id}): stale covers_hash (ledger=${row.covers_hash} != actual=${detail.hash})`
        );
      }
      if (!row.ran_hash) {
        errors.push(`Line ${i + 1} (${row.id}): empty ran_hash on holds row`);
      } else if (detail.hash && row.ran_hash !== detail.hash) {
        errors.push(
          `Line ${i + 1} (${row.id}): ran_hash mismatch (ledger=${row.ran_hash} != actual=${detail.hash})`
        );
      }
      if (!row.red || row.red === '-') {
        errors.push(`Line ${i + 1} (${row.id}): holds row requires a real red proof file (got "${row.red}")`);
      } else {
        const rp = checkRedProof(projectRoot, row);
        if (!rp.ok) {
          errors.push(`Line ${i + 1} (${row.id}): ${rp.why}`);
        }
      }
    } else if (row.red && row.red !== '-') {
      if (!isSafeRelPath(row.red)) {
        errors.push(`Line ${i + 1} (${row.id}): unsafe red proof path "${row.red}"`);
      } else {
        const abs = path.join(projectRoot, row.red);
        if (fs.existsSync(abs)) {
          const rp = checkRedProof(projectRoot, row);
          if (!rp.ok) {
            errors.push(`Line ${i + 1} (${row.id}): ${rp.why}`);
          }
        }
      }
    }
  }

  return {
    exists: true,
    ok: errors.length === 0,
    path: filePath,
    rows,
    errors,
  };
}
