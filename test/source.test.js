// The list that FlareStore reads to install and update the iPhone app.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { notes, source } from '../ios/source.mjs';

const release = (v, more = {}) => ({
  tag_name: `ios-${v}`, draft: false, prerelease: false, published_at: '2026-12-26T00:00:00Z',
  assets: [{ name: 'Perch.ipa', size: 5, browser_download_url: `https://example.com/${v}.ipa`, digest: 'sha256:abc' }], ...more,
});

test('every release is listed, newest first', () => {
  const [app] = source([release('1.0.0'), release('1.1.0'), release('9.0.0', { draft: true }), { ...release('1.0.0'), tag_name: 'v3' }]).apps;
  assert.deepEqual(app.versions.map((v) => v.version), ['1.1.0', '1.0.0']);
  assert.equal(app.downloadURL, 'https://example.com/1.1.0.ipa');
  assert.equal(app.versions[0].sha256, 'abc');
  assert.ok(app.appPermissions.privacy.NSPhotoLibraryUsageDescription);
  assert.throws(() => source([]));
});
test('the source matches the app', () => {
  const project = readFileSync('ios/project.yml', 'utf8');
  const [app] = source([release('1.0.0')]).apps;
  assert.ok(project.includes(`PRODUCT_BUNDLE_IDENTIFIER: ${app.bundleIdentifier}\n`));
  assert.ok(project.includes(`CURRENT_PROJECT_VERSION: "${app.versions[0].buildVersion}"`));
  assert.ok(project.includes(`iOS: "${app.versions[0].minOSVersion}"`));
  assert.ok(notes(project.match(/MARKETING_VERSION: "(.+)"/)[1]).startsWith('- '));
  for (const url of [app.iconURL, ...app.screenshotURLs]) assert.ok(existsSync(url.split('/perch/main/')[1]), url);
});
