// The list of versions that FlareStore and other apps read to install and update Perch, in AltStore's format.
//   node ios/source.mjs notes 1.1.0            what's new in a version, from CHANGELOG.md
//   node ios/source.mjs apps releases.json     the whole list, from GitHub's list of releases
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const here = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const RAW = 'https://raw.githubusercontent.com/Imaginairium/perch/main/ios';
const SITE = 'https://github.com/Imaginairium/perch';
const about = 'Backs up your camera roll to your own Perch server, the way iCloud Photos does to Apple’s, and lets you browse, share and save it from there.\n\nNeeds your own Perch server, version 0.8 or later.';

export function notes(version) {
  const part = here('CHANGELOG.md').split(/^## /m).find((x) => x.split('\n')[0].trim() === version);
  if (!part) throw new Error(`CHANGELOG.md says nothing about ${version}`);
  return part.slice(part.indexOf('\n')).trim();
}

export function source(releases) {
  const project = here('project.yml');
  const uses = [...project.matchAll(/^\s+(NS\w+UsageDescription): (.+)$/gm)].map((m) => [m[1], m[2]]);
  const versions = releases
    .filter((r) => /^ios-\d/.test(r.tag_name) && !r.draft && !r.prerelease)
    .flatMap((r) => {
      const ipa = r.assets.find((a) => a.name === 'Perch.ipa');
      const version = r.tag_name.slice(4);
      return ipa ? [{
        version, buildVersion: '1', date: r.published_at, localizedDescription: notes(version),
        downloadURL: ipa.browser_download_url, size: ipa.size, minOSVersion: '17.0',
        ...(ipa.digest?.startsWith('sha256:') && { sha256: ipa.digest.slice(7) }),
      }] : [];
    })
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  if (!versions.length) throw new Error('No release has an IPA');
  const [newest] = versions;
  const icon = `${RAW}/Perch/Assets.xcassets/AppIcon.appiconset/icon.png`;
  return {
    name: 'Perch', identifier: 'app.perch.source', subtitle: 'The iPhone app for your own Perch server',
    iconURL: icon, website: SITE, tintColor: '#FF5C6C', featuredApps: ['app.perch.ios'],
    apps: [{
      name: 'Perch', bundleIdentifier: 'app.perch.ios', developerName: 'Perch', subtitle: 'Your photos, backed up to your own server',
      localizedDescription: about, iconURL: icon, tintColor: '#FF5C6C', category: 'photo-video',
      screenshots: ['photos', 'viewer', 'backup'].map((n) => ({ imageURL: `${RAW}/screens/${n}.jpg`, width: 506, height: 1100 })),
      versions,
      appPermissions: { entitlements: [], privacy: Object.fromEntries(uses) },
      // Older readers only know these.
      version: newest.version, versionDate: newest.date, versionDescription: newest.localizedDescription, downloadURL: newest.downloadURL, size: newest.size,
      screenshotURLs: ['photos', 'viewer', 'backup'].map((n) => `${RAW}/screens/${n}.jpg`),
    }],
    news: [],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [, , what, arg] = process.argv;
  console.log(what === 'notes' ? notes(arg) : JSON.stringify(source(JSON.parse(readFileSync(arg, 'utf8'))), null, 2));
}
