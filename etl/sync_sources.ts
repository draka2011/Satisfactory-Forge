/**
 * Refresh the vendored ETL snapshots in etl/sources/ from local upstream checkouts.
 *
 *   npm run etl:sync-sources   -> copy CSV/JSON text sources + re-extract en-US.items.json
 *   npm run etl:extract-enus   -> only re-extract en-US.items.json (same as `--only=enus`)
 *
 * Upstream locations (all overridable):
 *   SF_FORGE_SKYBLOCK_ROOT     (default ../SkyblockPlusRedux)      vanilla + sf_plus CSVs
 *   SF_FORGE_FANTIS_ROOT       (default ../fantisfactory)          FantisFactory CSV, glossary, icon catalog
 *   SF_FORGE_SATISFACTORY_DIR  (default Steam install path)        game dir containing CommunityResources/Docs
 *   SF_FORGE_ENUS_RAW          (default <game>/CommunityResources/Docs/en-US.json)
 *
 * Missing upstream files are skipped with a message (the existing snapshot is kept).
 * After syncing, run `npm run etl` and commit both etl/sources/ and public/profiles/.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  VENDORED_FILES,
  VENDORED_SOURCES_DIR,
  extractEnUsItems,
  serializeEnUsItems,
  upstreamEnUsRaw,
  upstreamTextSources,
} from './source_paths';

function rel(p: string): string {
  return path.relative(process.cwd(), p) || p;
}

function syncTextSources(): { copied: number; skipped: number } {
  let copied = 0;
  let skipped = 0;
  for (const [key, src] of Object.entries(upstreamTextSources())) {
    const dest = path.join(VENDORED_SOURCES_DIR, VENDORED_FILES[key as keyof typeof VENDORED_FILES]);
    if (!fs.existsSync(src)) {
      console.warn(`  - skip ${key}: upstream not found at ${src} (keeping ${rel(dest)})`);
      skipped++;
      continue;
    }
    const before = fs.existsSync(dest) ? fs.readFileSync(dest) : undefined;
    const next = fs.readFileSync(src);
    fs.writeFileSync(dest, next);
    const changed = !before || !before.equals(next);
    console.log(`  ✓ ${key}: ${src} -> ${rel(dest)} (${next.length} bytes${changed ? ', UPDATED' : ', unchanged'})`);
    copied++;
  }
  return { copied, skipped };
}

function extractEnUs(): boolean {
  const src = upstreamEnUsRaw();
  const dest = path.join(VENDORED_SOURCES_DIR, VENDORED_FILES.enUsItems);
  if (!fs.existsSync(src)) {
    console.warn(`  - skip enUsItems: game en-US.json not found at ${src} (keeping ${rel(dest)})`);
    return false;
  }
  const buf = fs.readFileSync(src);
  const text =
    buf[0] === 0xff && buf[1] === 0xfe
      ? buf.toString('utf16le').replace(/^\uFEFF/, '')
      : buf.toString('utf8').replace(/^\uFEFF/, '');
  const items = extractEnUsItems(JSON.parse(text));
  const out = serializeEnUsItems(items);
  const changed = !fs.existsSync(dest) || fs.readFileSync(dest, 'utf-8') !== out;
  fs.writeFileSync(dest, out, 'utf-8');
  console.log(
    `  ✓ enUsItems: ${src} -> ${rel(dest)} (${items.length} items, ${Buffer.byteLength(out)} bytes${changed ? ', UPDATED' : ', unchanged'})`
  );
  return true;
}

function main() {
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
  fs.mkdirSync(VENDORED_SOURCES_DIR, { recursive: true });
  console.log(`Syncing ETL source snapshots into ${rel(VENDORED_SOURCES_DIR)}/ ...`);
  if (only && only !== 'enus' && only !== 'text') {
    throw new Error(`Unknown --only=${only} (expected "enus" or "text")`);
  }
  if (!only || only === 'text') syncTextSources();
  if (!only || only === 'enus') extractEnUs();
  console.log('Done. Run `npm run etl` to rebuild public/profiles from the refreshed snapshots.');
}

main();
