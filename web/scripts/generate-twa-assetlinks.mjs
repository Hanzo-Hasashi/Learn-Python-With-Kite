import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TWA_PACKAGE_ID = 'com.kite.learn';

export function normalizeSha256Fingerprint(value) {
  const compact = String(value || '').replace(/[:\s]/g, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(compact)) {
    throw new Error('TWA_SHA256_FINGERPRINT must contain exactly 32 hexadecimal bytes.');
  }
  return compact.match(/.{2}/g).join(':');
}

export function createAssetLinks(fingerprint) {
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: TWA_PACKAGE_ID,
      sha256_cert_fingerprints: [normalizeSha256Fingerprint(fingerprint)],
    },
  }];
}

async function main() {
  const fingerprint = process.env.TWA_SHA256_FINGERPRINT;
  const document = createAssetLinks(fingerprint);
  const outputPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.well-known/assetlinks.json');
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  process.stdout.write(`Wrote ${outputPath}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
