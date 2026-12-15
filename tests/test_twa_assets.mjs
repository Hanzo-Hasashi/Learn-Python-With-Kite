import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssetLinks, normalizeSha256Fingerprint, TWA_PACKAGE_ID } from '../web/scripts/generate-twa-assetlinks.mjs';

const fingerprint = '0123456789abcdef'.repeat(4);

test('normalizes certificate fingerprints to Android colon-delimited form', () => {
  assert.equal(
    normalizeSha256Fingerprint(fingerprint),
    '01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF',
  );
});

test('rejects missing or malformed signing fingerprints', () => {
  assert.throws(() => normalizeSha256Fingerprint(''), /exactly 32 hexadecimal bytes/);
  assert.throws(() => normalizeSha256Fingerprint('not-a-fingerprint'), /exactly 32 hexadecimal bytes/);
});

test('generates the Android app-link statement for Kite', () => {
  assert.deepEqual(createAssetLinks(fingerprint), [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: TWA_PACKAGE_ID,
      sha256_cert_fingerprints: ['01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF'],
    },
  }]);
});
