import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadContent, commonsFileName, commonsPageUrl, licenseUrl } from '../scripts/lib/content.mjs';
import { build } from '../scripts/build.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

/** Legt ein Mini-Projekt in einem temporären Ordner an. */
function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vogel-'));
  const all = {
    'content/site.yml': 'title: Test\n',
    'content/birds/fischadler/bird.yml': 'name: Fischadler\nenglish: Osprey\nscientific: Pandion haliaetus\nmarks: [A]\n',
    'content/regions/see/region.yml': 'name: See\ntitle: Vögel am See\ngroups:\n  - id: wasser\n    label: Wasser\nbirds:\n  - id: fischadler\n    group: wasser\n',
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    if (text === null) continue;
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  fs.cpSync(path.join(ROOT, 'assets'), path.join(dir, 'assets'), { recursive: true });
  return dir;
}

const messages = (list) => list.map((e) => `${e.path}: ${e.message}`).join('\n');

test('minimal content loads without errors', () => {
  const r = loadContent(fixture({}));
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.equal(r.regions.length, 1);
  assert.equal(r.regions[0].entries[0].species.name, 'Fischadler');
});

test('typo in a field name is reported with a suggestion', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nbehaviour: Jagt\n' }));
  assert.match(messages(r.errors), /behaviour.*Meintest du „behavior“/);
});

test('unknown bird id in a region is reported with a suggestion', () => {
  const r = loadContent(fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadlr\n' }));
  assert.match(messages(r.errors), /birds\[0\]\.id.*Meintest du „fischadler“/);
});

test('unknown group is reported', () => {
  const r = loadContent(fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\ngroups:\n  - id: wasser\n    label: W\nbirds:\n  - id: fischadler\n    group: wassr\n' }));
  assert.match(messages(r.errors), /Gruppe „wassr“.*Meintest du „wasser“/);
});

const TWO_GROUPS = 'groups:\n  - id: wasser\n    label: Wasser\n  - id: himmel\n    label: Am Himmel\n';

test('a species can belong to several groups; the first one is the main group', () => {
  const r = loadContent(fixture({
    'content/regions/see/region.yml': `name: See\ntitle: T\n${TWO_GROUPS}birds:\n  - id: fischadler\n    group: [himmel, wasser, himmel]\n`,
  }));
  assert.equal(r.errors.length, 0, messages(r.errors));
  // „wasser“ ist nur zweite Gruppe, hat aber trotzdem eine Art
  assert.doesNotMatch(messages(r.warnings), /keine Arten/);
  const entry = r.regions[0].entries[0];
  assert.equal(entry.group, 'himmel');
  assert.deepEqual(entry.groups, ['himmel', 'wasser'], 'doppelte Angaben zählen einmal');
  // Eine einzelne id ergibt eine Liste mit einem Eintrag
  const single = loadContent(fixture({})).regions[0].entries[0];
  assert.equal(single.group, 'wasser');
  assert.deepEqual(single.groups, ['wasser']);
});

test('group lists are checked item by item', () => {
  const region = (group) => `name: See\ntitle: T\n${TWO_GROUPS}birds:\n  - id: fischadler\n    group: ${group}\n`;
  // Tippfehler in einer Liste: Stelle mit Index und Vorschlag
  const typo = loadContent(fixture({ 'content/regions/see/region.yml': region('[wasser, himml]') }));
  const e = typo.errors.find((x) => x.path === 'birds[0].group[1]');
  assert.ok(e, messages(typo.errors));
  assert.match(e.message, /Gruppe „himml“ ist oben unter groups nicht definiert\. Meintest du „himmel“/);
  assert.deepEqual(typo.regions[0].entries[0].groups, ['wasser'], 'der gültige Teil bleibt');
  // Kein Text (z. B. ein Block mit Unterfeldern) ist ein Fehler, einzeln und in der Liste
  const block = loadContent(fixture({ 'content/regions/see/region.yml': region('\n      id: wasser') }));
  assert.match(messages(block.errors), /birds\[0\]\.group: .*group braucht die id einer Gruppe/);
  const nested = loadContent(fixture({ 'content/regions/see/region.yml': region('[wasser, [himmel]]') }));
  assert.match(messages(nested.errors), /birds\[0\]\.group\[1\]: .*group braucht die id einer Gruppe/);
  // Eine leere Liste heißt: Gruppe fehlt
  const empty = loadContent(fixture({ 'content/regions/see/region.yml': region('[]') }));
  assert.match(messages(empty.errors), /birds\[0\]\.id: .*Gruppe fehlt/);
});

test('groups on a species are ignored with a hint when the region has none', () => {
  const r = loadContent(fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\n    group: [himmel, wasser]\n' }));
  assert.equal(r.errors.length, 0, messages(r.errors));
  const w = r.warnings.find((x) => x.path === 'birds[0].group');
  assert.ok(w, messages(r.warnings));
  assert.match(w.message, /die Region hat keine groups; die Angabe wird ignoriert/);
  const entry = r.regions[0].entries[0];
  assert.equal(entry.group, undefined);
  assert.deepEqual(entry.groups, []);
});

test('fields that are no longer used are reported as unknown', () => {
  const site = loadContent(fixture({ 'content/site.yml': 'title: Test\nspecies_intro: A\nphoto_hint_linked: B\nphoto_hint_shown: C\n' }));
  const m = messages(site.errors);
  for (const key of ['photo_hint_linked', 'photo_hint_shown']) assert.match(m, new RegExp(`${key}: Unbekanntes Feld „${key}“`));
  // species_intro gibt es weiterhin (allgemein, je Tiergruppe und je Region)
  assert.ok(!site.errors.some((e) => e.path === 'species_intro'), m);
  assert.equal(site.errors.length, 2, m);
});

test('species_intro appears under „Über <Region>“: from the region, else the animal type, else the site', () => {
  const REGION = 'name: See\ntitle: T\ngroups:\n  - id: wasser\n    label: W\nbirds:\n  - id: fischadler\n    group: wasser\n';
  const about = (files) => {
    const dir = fixture(files);
    const out = path.join(dir, '_site');
    const r = build({ root: dir, out });
    assert.ok(r.ok, messages(r.errors));
    const home = fs.readFileSync(path.join(out, 'see', 'index.html'), 'utf8');
    return /<section class="about" aria-labelledby="ueber">\n<h2 id="ueber">Über See<\/h2>\n([\s\S]*?)<\/section>/.exec(home)?.[1] ?? null;
  };
  const SITE = 'title: Test\nspecies_intro: Allgemein\n';
  const ANIMALS = 'animals:\n  voegel:\n    species_intro: Nur Vögel\n';
  assert.equal(about({ 'content/site.yml': SITE }), '<p class="note">Allgemein</p>\n');
  assert.equal(about({ 'content/site.yml': SITE + ANIMALS }), '<p class="note">Nur Vögel</p>\n');
  assert.equal(
    about({ 'content/site.yml': SITE + ANIMALS, 'content/regions/see/region.yml': REGION + 'species_intro: Am See {arten} Arten\nlead: Ein See.\n' }),
    '<p class="lead">Ein See.</p>\n<p class="note">Am See 1 Arten</p>\n',
  );
  // Ohne Einleitung, Fakten und species_intro entfällt der Abschnitt
  assert.equal(about({}), null);
});

test('site birds must belong to the region', () => {
  const r = loadContent(fixture({
    'content/birds/kolibri/bird.yml': 'name: Kolibri\nscientific: Amazilia rutila\n',
    'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\nplaces:\n  sites:\n    - name: Ufer\n      birds: [kolibri]\n',
  }));
  assert.match(messages(r.errors), /places\.sites\[0\]\.birds\[0\].*keine Art dieser Region/);
});

test('YAML syntax errors point to the line', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nbehavior: Jagt: über dem See\n' }));
  assert.equal(r.errors.length, 1, messages(r.errors));
  assert.equal(r.errors[0].line, 3);
  assert.match(r.errors[0].message, /Anführungszeichen/);
});

test('missing required fields and bad values are reported', () => {
  const r = loadContent(fixture({
    'content/birds/fischadler/bird.yml': 'name: Fischadler\niucn: XX\nmarks: Nur ein Text\n',
  }));
  const m = messages(r.errors);
  assert.match(m, /scientific: Pflichtfeld/);
  assert.match(m, /iucn: „XX“ ist nicht erlaubt/);
});

test('a single string is accepted where a list is expected', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nmarks: Nur ein Merkmal\n' }));
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.deepEqual(r.birds.get('fischadler').marks, ['Nur ein Merkmal']);
});

test('invalid folder names are rejected', () => {
  const r = loadContent(fixture({ 'content/birds/Grünreiher/bird.yml': 'name: Grünreiher\nscientific: Butorides virescens\n' }));
  assert.match(messages(r.errors), /Ordnername „Grünreiher“ ist ungültig/);
});

test('errors in draft regions do not block a normal build', () => {
  const dir = fixture({ 'content/regions/neu/region.yml': 'draft: true\nname: Neu\ntitle: Neu\nbirds:\n  - id: gibtsnicht\n' });
  const normal = loadContent(dir);
  assert.equal(normal.errors.length, 0, messages(normal.errors));
  assert.match(messages(normal.warnings), /Entwurf/);
  assert.equal(normal.regions.length, 1);
  const withDrafts = loadContent(dir, { drafts: true });
  assert.match(messages(withDrafts.errors), /gibtsnicht/);
});

test('a freshly scaffolded empty draft region is only a warning, also in the preview', () => {
  const dir = fixture({ 'content/regions/neu/region.yml': 'draft: true\nname: Neu\ntitle: Neu\nbirds: []\n' });
  const r = loadContent(dir, { drafts: true });
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.match(messages(r.warnings), /mindestens eine Art/);
});

test('errors in a species used only by draft regions do not block a normal build', () => {
  const dir = fixture({
    'content/birds/neu/bird.yml': 'name: Neu\nscientific: Novus avis\nbehaviour: Tippfehler\n',
    'content/regions/entwurf/region.yml': 'draft: true\nname: E\ntitle: E\nbirds:\n  - id: neu\n',
  });
  const normal = loadContent(dir);
  assert.equal(normal.errors.length, 0, messages(normal.errors));
  assert.match(messages(normal.warnings), /Entwurf.*behaviour/);
  assert.match(messages(loadContent(dir, { drafts: true }).errors), /behaviour/);
  // Sobald eine veröffentlichte Region die Art nutzt, ist es wieder ein Fehler
  const published = fixture({
    'content/birds/neu/bird.yml': 'name: Neu\nscientific: Novus avis\nbehaviour: Tippfehler\n',
    'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: neu\n',
  });
  assert.match(messages(loadContent(published).errors), /behaviour/);
});

test('a broken species file causes no follow-up errors in regions', () => {
  const r = loadContent(fixture({
    'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: [kaputt\n',
    'content/regions/see/region.yml': 'name: See\ntitle: T\ngroups:\n  - id: wasser\n    label: W\nbirds:\n  - id: fischadler\n    group: wasser\nplaces:\n  sites:\n    - name: Ufer\n      birds: [fischadler]\n',
  }));
  assert.equal(r.errors.length, 1, messages(r.errors));
  assert.equal(r.errors[0].file, 'content/birds/fischadler/bird.yml');
  assert.doesNotMatch(messages(r.warnings), /keine Arten|keiner Region/);
});

test('numbers in text fields are kept exactly as written', () => {
  const r = loadContent(fixture({
    'content/regions/see/region.yml': 'name: See\ntitle: T\nfacts:\n  - value: 2.500\n    label: Paare\n  - value: 0043\n    label: Vorwahl\nbirds:\n  - id: fischadler\n    status: 1.0\n',
  }));
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.deepEqual(r.regions[0].facts.map((f) => f.value), ['2.500', '0043']);
  assert.equal(r.regions[0].entries[0].status, '1.0');
});

test('placeholders work in all region texts', () => {
  const r = loadContent(fixture({
    'content/regions/see/region.yml': 'name: See\ntitle: "{arten} Arten am See"\neyebrow: "{orte} Orte"\nbirds:\n  - id: fischadler\n    text: Eine von {arten}\nplaces:\n  sites:\n    - name: A\n      text: Ort 1 von {orte}\n',
  }));
  assert.equal(r.errors.length, 0, messages(r.errors));
  const reg = r.regions[0];
  assert.equal(reg.title, '1 Arten am See');
  assert.equal(reg.eyebrow, '1 Orte');
  assert.equal(reg.entries[0].text, 'Eine von 1');
  assert.equal(reg.sites[0].text, 'Ort 1 von 1');
});

test('messages carry line numbers and a hint for unquoted colons', () => {
  const r = loadContent(fixture({
    'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nmarks:\n  - Erster Punkt\n  - Achtung: zweiter Punkt\n',
  }));
  const e = r.errors.find((x) => x.path === 'marks[1]');
  assert.ok(e, messages(r.errors));
  assert.equal(e.line, 5);
  assert.match(e.message, /in Anführungszeichen.*"Achtung: zweiter Punkt"/);
});

test('template texts must be replaced before publishing', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nmarks: [Erstes Merkmal]\n' }));
  assert.match(messages(r.errors), /Vorlagentext noch nicht ersetzt: „Erstes Merkmal“/);
});

test('urls must be absolute web addresses', () => {
  const r = loadContent(fixture({
    'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\nsources:\n  list:\n    - title: A\n      url: www.example.org\n    - title: B\n      url: javascript:alert(1)\n',
  }));
  assert.equal(r.errors.filter((e) => /keine gültige Adresse/.test(e.message)).length, 2, messages(r.errors));
});

test('a text cut off by an unquoted " #" is reported', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nsize: Platz #1 der Größten\n' }));
  assert.match(messages(r.warnings), /Text endet vor „ #1/);
});

test('unknown keys that look like object properties are reported', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nconstructor: x\n' }));
  assert.match(messages(r.errors), /Unbekanntes Feld „constructor“/);
});

test('season months are validated', () => {
  const r = loadContent(fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\nseason:\n  rows:\n    - label: X\n      months: 0-3\n' }));
  assert.match(messages(r.errors), /season\.rows\[0\]\.months/);
});

test('Commons helpers normalise file names and licences', () => {
  assert.equal(commonsFileName('https://commons.wikimedia.org/wiki/File:Great_Egret_(Ardea_alba)_RWD.jpg'), 'Great Egret (Ardea alba) RWD.jpg');
  assert.equal(commonsFileName('Datei:Foo_bar.jpg'), 'Foo bar.jpg');
  assert.equal(
    commonsPageUrl('003 Ringed kingfisher flying with a fish in Encontro das Águas State Park Photo by Giles Laurent.jpg'),
    'https://commons.wikimedia.org/wiki/File:003_Ringed_kingfisher_flying_with_a_fish_in_Encontro_das_%C3%81guas_State_Park_Photo_by_Giles_Laurent.jpg',
  );
  assert.equal(commonsPageUrl('Eupsittula canicularis, Guacalillo, Costa Rica 1.jpg'), 'https://commons.wikimedia.org/wiki/File:Eupsittula_canicularis,_Guacalillo,_Costa_Rica_1.jpg');
  assert.equal(licenseUrl('CC BY-SA 4.0'), 'https://creativecommons.org/licenses/by-sa/4.0/');
  assert.equal(licenseUrl('CC BY 2.0'), 'https://creativecommons.org/licenses/by/2.0/');
  assert.equal(licenseUrl('CC0'), 'https://creativecommons.org/publicdomain/zero/1.0/');
  assert.equal(licenseUrl('Eigene Lizenz'), null);
});

test('build writes pages for a fixture and refuses to wipe a project folder', () => {
  const dir = fixture({});
  const out = path.join(dir, '_site');
  const r = build({ root: dir, out });
  assert.ok(r.ok, messages(r.errors));
  assert.ok(fs.existsSync(path.join(out, 'see', 'index.html')));
  assert.ok(fs.existsSync(path.join(out, 'index.html')));
  assert.throws(() => build({ root: dir, out: dir }), /Projekt oder ein übergeordneter Ordner/);
  assert.throws(() => build({ root: dir, out: path.dirname(dir) }), /Projekt oder ein übergeordneter Ordner/);
  assert.throws(() => build({ root: dir, out: path.join(dir, 'assets') }), /nicht leer/);
  assert.ok(fs.existsSync(path.join(dir, 'assets', 'style.css')));
  // ein früherer Build darf überschrieben werden
  assert.ok(build({ root: dir, out }).ok);
  // auch ein abgebrochener Build im Standardordner _site blockiert nicht
  fs.rmSync(path.join(out, '.nojekyll'));
  assert.ok(build({ root: dir, out }).ok);
});

/** Liest eine erzeugte Seite; `rel` relativ zum Ausgabeordner. */
const page = (out, rel) => fs.readFileSync(path.join(out, rel), 'utf8');
/** Menüpunkte einer Seite (nav-find, nav-orte …) in Reihenfolge. */
const navKeys = (html) => [...html.matchAll(/<a href="[^"]*" class="nav-([a-z]+)/g)].map((m) => m[1]);

test('subpages without content are left out, also in the menu', () => {
  // Minimal: nur Hauptseite, Steckbrief und Quellen
  const dir = fixture({});
  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  for (const rel of ['see/index.html', 'see/arten/fischadler/index.html', 'see/quellen/index.html']) {
    assert.ok(fs.existsSync(path.join(out, rel)), rel);
    assert.deepEqual(navKeys(page(out, rel)), ['find', 'sources'], rel);
  }
  for (const sub of ['orte', 'wann-und-wie', 'weitere-arten']) assert.ok(!fs.existsSync(path.join(out, 'see', sub)), sub);
  assert.doesNotMatch(page(out, 'see/arten/fischadler/index.html'), /Gute Orte/);

  // Mit Orten (ohne Karte), Tipps und weiteren Arten gibt es alle Unterseiten
  const full = fixture({
    'content/regions/see/region.yml':
      'name: See\ntitle: T\ngroups:\n  - id: wasser\n    label: W\nbirds:\n  - id: fischadler\n    group: wasser\n' +
      'places:\n  sites:\n    - name: Ufer\n      birds: [fischadler]\n' +
      'tips:\n  items:\n    - text: Früh aufstehen\n' +
      'more:\n  groups:\n    - title: Enten\n      species:\n        - name: Stockente\n',
  });
  const fullOut = path.join(full, '_site');
  assert.ok(build({ root: full, out: fullOut }).ok);
  for (const sub of ['orte', 'wann-und-wie', 'weitere-arten', 'quellen']) assert.ok(fs.existsSync(path.join(fullOut, 'see', sub, 'index.html')), sub);
  assert.deepEqual(navKeys(page(fullOut, 'see/index.html')), ['find', 'orte', 'season', 'more', 'sources']);
  const places = page(fullOut, 'see/orte/index.html');
  assert.match(places, /<div class="places no-map">/);
  assert.match(places, /<li class="site" id="ufer">/);
  assert.match(places, /<a class="site-find" href="\.\.\/\?ort=ufer#finder">/);
  assert.match(page(fullOut, 'see/arten/fischadler/index.html'), /<h2 class="k">Gute Orte<\/h2><ul class="site-links"><li><a href="\.\.\/\.\.\/orte\/#ufer">/);
  assert.match(page(fullOut, 'see/wann-und-wie/index.html'), /Früh aufstehen/);
  assert.match(page(fullOut, 'see/weitere-arten/index.html'), /<strong>Stockente<\/strong>/);
});

test('habitats: the finder offers every group with species, the list is headed by main groups', () => {
  // „wasser“ ist nur zweite Gruppe des Fischadlers, „nacht“ hat gar keine Art
  const dir = fixture({
    'content/birds/reiher/bird.yml': 'name: Reiher\nenglish: Heron\nscientific: Ardea alba\nmarks: [A]\n',
    'content/regions/see/region.yml':
      'name: See\ntitle: T\ngroups:\n  - id: wald\n    label: Wald\n  - id: wasser\n    label: Wasser\n  - id: himmel\n    label: Am Himmel\n  - id: nacht\n    label: Nachts\n' +
      'birds:\n  - id: fischadler\n    group: [himmel, wasser]\n  - id: reiher\n    group: wald\n',
  });
  const out = path.join(dir, '_site');
  const r = build({ root: dir, out });
  assert.ok(r.ok, messages(r.errors));
  assert.match(messages(r.warnings), /Gruppe „nacht“ hat keine Arten/);
  assert.doesNotMatch(messages(r.warnings), /Gruppe „wasser“/);
  const home = page(out, 'see/index.html');
  // Auswahl „Lebensraum“ zwischen Größe und Ort: jede Gruppe mit einer Art, auch als zweite Gruppe
  assert.match(home, /<fieldset class="frow"><legend>Lebensraum<\/legend><div class="opts o-habitats">/);
  assert.deepEqual([...home.matchAll(/data-l="([^"]+)"/g)].map((m) => m[1]), ['wald', 'wasser', 'himmel']);
  // Überschriften in der Reihenfolge der groups, je Art nur unter ihrer Hauptgruppe
  assert.deepEqual([...home.matchAll(/<h3 class="tier grp">([^<]+) <span>(\d+) Arte?n?<\/span>/g)].map((m) => `${m[1]} ${m[2]}`), ['Wald 1', 'Am Himmel 1']);
  assert.deepEqual([...home.matchAll(/<article class="bird" id="([^"]+)"/g)].map((m) => m[1]), ['reiher', 'fischadler']);
  assert.match(home, /<article class="bird" id="fischadler"[^>]* data-groups="himmel wasser"/);
  assert.match(home, /<article class="bird" id="reiher"[^>]* data-groups="wald"/);
  // Keine Spur des früheren Filters
  assert.doesNotMatch(home, /class="filters"|data-g=/);
  // Steckbrief: alle Lebensräume als Kärtchen, Blättern in der Reihenfolge der Liste
  const sp = page(out, 'see/arten/fischadler/index.html');
  assert.match(sp, /<li class="hab">Am Himmel<\/li><li class="hab">Wasser<\/li><\/ul>/);
  assert.match(sp, /<a rel="prev" href="\.\.\/reiher\/">/);
  assert.doesNotMatch(sp, /rel="next"/);
});

test('a region without groups has no habitat question', () => {
  const dir = fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\n' });
  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  const home = page(out, 'see/index.html');
  assert.match(home, /<section class="finder" id="finder"/);
  assert.doesNotMatch(home, /o-habitats|data-l=|data-groups=/);
  assert.match(home, /<h3 class="tier grp">Alle Arten <span>1 Art<\/span><\/h3>/);
  assert.doesNotMatch(page(out, 'see/arten/fischadler/index.html'), /class="hab"/);
});

test('a tab in the indentation gets the tab hint', () => {
  const r = loadContent(fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nbehavior: >-\n\tJagt über dem See.\n' }));
  assert.equal(r.errors.length, 1, messages(r.errors));
  assert.match(r.errors[0].message, /Tabulator/);
  assert.doesNotMatch(r.errors[0].message, /at line/);
});

test('a photo downloaded for a Commons file is not shown after switching to a url photo', () => {
  const dir = fixture({
    'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nphoto:\n  url: https://example.com/foto\n  source: Flickr\n  author: A\n  license: CC BY 2.0\n',
    'content/birds/fischadler/photo.jpg': 'x',
    'content/birds/fischadler/.photo-source': 'Old.jpg\n',
  });
  const r = loadContent(dir);
  assert.equal(r.birds.get('fischadler').photo.local, null);
  assert.match(messages(r.warnings), /stammt von Commons/);
});

test('length, colours, months and near are validated', () => {
  const r = loadContent(fixture({
    'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nlength: Spannweite 150\ncolors: [braun, weis, lila]\n',
    'content/regions/see/region.yml':
      'name: See\ntitle: T\nbirds:\n  - id: fischadler\n    months: 13\nplaces:\n  sites:\n    - name: Ufer\n      near: [Ufr]\n    - name: Wald\n      near: [Wald]\n',
  }));
  const m = messages(r.errors);
  assert.match(m, /length: „Spannweite 150“ ist keine Länge/);
  assert.match(m, /colors\[1\]: „weis“ ist keine der Farben\. Meintest du „weiß“/);
  assert.match(m, /colors\[2\]: „lila“ ist keine der Farben/);
  assert.match(m, /birds\[0\]\.months: „13“ ist kein Monat/);
  assert.match(m, /places\.sites\[0\]\.near\[0\]: „Ufr“ ist kein Ort dieser Region.*Meintest du „Ufer“/);
  assert.match(m, /places\.sites\[1\]\.near\[0\]: Ein Ort kann nicht an sich selbst angrenzen/);
});

test('missing length and colours are hints, and the size chip falls back to the length', () => {
  const bare = loadContent(fixture({}));
  assert.match(messages(bare.warnings), /length: Körperlänge fehlt/);
  assert.match(messages(bare.warnings), /colors: Farben fehlen/);
  const dir = fixture({ 'content/birds/fischadler/bird.yml': 'name: Fischadler\nenglish: Osprey\nscientific: Pandion haliaetus\nmarks: [A]\nlength: 52-60\ncolors: [Braun, weiss]\n' });
  const r = loadContent(dir);
  assert.doesNotMatch(messages(r.warnings), /length|colors/);
  const bird = r.birds.get('fischadler');
  assert.deepEqual(bird.len, [52, 60]);
  assert.deepEqual(bird.colorIds, ['braun', 'weiss']);
  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  // Steckbrief: Größe als erstes Kärtchen
  const html = fs.readFileSync(path.join(out, 'see', 'arten', 'fischadler', 'index.html'), 'utf8');
  assert.match(html, /<ul class="chips"><li>52–60 cm<\/li>/);
  // Hauptseite: Größe in der kompakten Karte, Daten für „Vogel gesehen?“
  const home = fs.readFileSync(path.join(out, 'see', 'index.html'), 'utf8');
  assert.match(home, /data-len="52 60" data-colors="braun weiss"/);
  assert.match(home, /<p class="bird-sub"><span>52–60 cm<\/span><\/p>/);
});

const SVG = '<svg viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10" onclick="x()"/></svg>';
const ILLUSTRATION = 'illustration:\n  file: Osprey drawing.svg\n  author: Jane Doe\n  license: CC BY-SA 4.0\n';

test('illustrations need licence details and are copied cleaned', () => {
  const base = 'name: Fischadler\nenglish: Osprey\nscientific: Pandion haliaetus\nmarks: [A]\nlength: 55\ncolors: [braun]\n';
  // Datei ohne Angaben
  const orphan = loadContent(fixture({ 'content/birds/fischadler/illustration.svg': SVG }));
  assert.match(messages(orphan.warnings), /illustration: Es liegt eine illustration\.svg im Ordner, aber ohne Angaben/);
  // Angaben ohne Datei
  const missing = loadContent(fixture({ 'content/birds/fischadler/bird.yml': base + ILLUSTRATION }));
  assert.match(messages(missing.warnings), /illustration\.svg fehlt noch.*npm run grafiken -- fischadler/);
  // Keine CC-Lizenz
  const nc = loadContent(fixture({ 'content/birds/fischadler/bird.yml': base + ILLUSTRATION.replace('CC BY-SA 4.0', 'Alle Rechte vorbehalten'), 'content/birds/fischadler/illustration.svg': SVG }));
  assert.match(messages(nc.warnings), /keine Creative-Commons-Lizenz/);
  // CC0 und gemeinfrei sind erlaubt (so stehen sie auf Commons)
  for (const license of ['CC0', 'Public domain']) {
    const free = loadContent(fixture({ 'content/birds/fischadler/bird.yml': base + ILLUSTRATION.replace('CC BY-SA 4.0', license), 'content/birds/fischadler/illustration.svg': SVG }));
    assert.doesNotMatch(messages(free.warnings), /keine Creative-Commons-Lizenz|unbekannt/, license);
  }

  const dir = fixture({ 'content/birds/fischadler/bird.yml': base + ILLUSTRATION, 'content/birds/fischadler/illustration.svg': SVG });
  const out = path.join(dir, '_site');
  const r = build({ root: dir, out });
  assert.ok(r.ok, messages(r.errors));
  assert.match(messages(r.warnings), /Skripte.*entfernt/);
  const copied = fs.readFileSync(path.join(out, 'illustrations', 'birds', 'fischadler.svg'), 'utf8');
  assert.doesNotMatch(copied, /<script|onclick/);
  assert.match(copied, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  // Steckbrief (drei Ebenen unter der Wurzel): Illustration mit Nachweis direkt darunter
  const html = fs.readFileSync(path.join(out, 'see', 'arten', 'fischadler', 'index.html'), 'utf8');
  assert.match(html, /<figure class="slide illus"><img src="\.\.\/\.\.\/\.\.\/illustrations\/birds\/fischadler\.svg\?v=[0-9a-f]{10}" alt="Illustration: Fischadler"/);
  assert.match(html, /<p class="credit">Illustration: <a href="https:\/\/commons\.wikimedia\.org\/wiki\/File:Osprey_drawing\.svg" rel="noopener">Fischadler<\/a> · Jane Doe · <a href="https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\/"/);
  // Zeichnung fehlt hier: Dann ist die Illustration die erste Ansicht, ohne Platzhalter und ohne Umschalter
  assert.doesNotMatch(html, /Zeichnung folgt/);
  assert.doesNotMatch(html, /class="tabs"/);
  // Bildnachweise stehen auf der Seite „Quellen“, mit Link zurück zum Steckbrief
  const sources = fs.readFileSync(path.join(out, 'see', 'quellen', 'index.html'), 'utf8');
  assert.match(sources, /<li>Illustration: <a href="https:\/\/commons\.wikimedia\.org\/wiki\/File:Osprey_drawing\.svg"[^\n]*<span class="for">\(<a href="\.\.\/arten\/fischadler\/"/);
  assert.match(sources, /Die Illustration \(SVG\) liegt im Repository/);

  // Gehört die Datei laut Merkdatei zu einer anderen Commons-Datei, wird sie nicht gezeigt
  fs.writeFileSync(path.join(dir, 'content/birds/fischadler/.illustration-source'), 'Other.svg\n');
  const stale = loadContent(dir);
  assert.equal(stale.birds.get('fischadler').illustration.local, null);
  assert.match(messages(stale.warnings), /Die gespeicherte Grafik stammt von „Other\.svg“/);
});

test('a species used only by a broken draft region does not block the build', () => {
  const r = loadContent(fixture({
    'content/birds/neu/bird.yml': 'name: Neu\nenglish: New\n',
    'content/regions/entwurf/region.yml': 'draft: true\nname: E\ntitle: E\nbirds:\n  - id: neu\nplaces:\n  sites:\n    - name: X\n      tagline: Schilf: Lacken\n',
  }));
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.match(messages(r.warnings), /scientific: \(Entwurf/);
});

test('a photo without source marker is not shown for a Commons file', () => {
  const r = loadContent(fixture({
    'content/birds/fischadler/bird.yml': 'name: Fischadler\nscientific: Pandion haliaetus\nphoto:\n  file: Osprey.jpg\n  author: A\n  license: CC BY 2.0\n',
    'content/birds/fischadler/photo.jpg': 'x',
  }));
  const p = r.birds.get('fischadler').photo;
  assert.equal(p.local, null);
  assert.equal(p.stale, true);
  assert.match(messages(r.warnings), /Herkunftsvermerk/);
});

// ---------------------------------------------------------------------------
// Tiergruppen (Vögel, Schmetterlinge)

const FALTER = 'name: Julia-Falter\nenglish: Julia Heliconian\nscientific: Dryas iulia\nwingspan: 8,2-9,2\ncolors: [orange, schwarz]\nmarks: [A]\nfoodplants: Passionsblumen\n';
const FALTER_REGION = 'name: See\ntitle: Falter am See\nbutterflies:\n  - id: dryas-iulia\n    status: 4 Funde\nplaces:\n  sites:\n    - name: Ufer\n      butterflies: [dryas-iulia]\n';

test('butterflies load from their own folder and region file', () => {
  const dir = fixture({ 'content/butterflies/dryas-iulia/butterfly.yml': FALTER, 'content/regions/see/butterflies.yml': FALTER_REGION });
  const r = loadContent(dir);
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.deepEqual(r.regions.map((g) => `${g.kind.id}:${g.path}`), ['voegel:see/', 'schmetterlinge:schmetterlinge/see/']);
  const sp = r.species.get('schmetterlinge').get('dryas-iulia');
  assert.deepEqual(sp.len, [8.2, 9.2]);
  assert.equal(sp.sizeLabel, 'Spannweite 8,2–9,2 cm');
  assert.equal(r.regions[1].entries[0].siteIdx[0], 0);

  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  // Hauptseite: „Schmetterling gesehen?“ mit Größen nach der Spannweite, Karte mit Spannweite
  const home = page(out, 'schmetterlinge/see/index.html');
  assert.match(home, /<section class="finder" id="finder" aria-labelledby="finder-h" hidden>/);
  assert.match(home, /<h2 id="finder-h" tabindex="-1">Schmetterling gesehen\?<\/h2>/);
  assert.match(home, /<legend>Spannweite<\/legend><div class="opts o-sizes o-sizes-5">/);
  assert.match(home, /data-s="handteller" data-min="8" data-max="11" data-say="handtellergroß"/);
  assert.match(home, /<article class="bird" id="dryas-iulia" data-len="8\.2 9\.2" data-colors="orange schwarz" data-sites="0">/);
  assert.match(home, /<h4 class="bird-name"><a href="arten\/dryas-iulia\/">Julia-Falter<\/a><\/h4>\n<p class="bird-sub"><span>Spannweite 8,2–9,2 cm<\/span><\/p>/);
  // Menü der Region: der erste Punkt heißt nach der Tiergruppe
  assert.match(home, /<a href="" class="nav-find on" aria-current="page"><svg [^>]*>[\s\S]*?<\/svg><span>Falter gesehen\?<\/span><\/a>/);
  // Steckbrief: Spannweite, Raupenfutter und Link der Tiergruppe
  const html = page(out, 'schmetterlinge/see/arten/dryas-iulia/index.html');
  assert.match(html, /<ul class="chips"><li>Spannweite 8,2–9,2 cm<\/li><li>4 Funde<\/li>/);
  assert.match(html, /<h2 class="k">Raupenfutter<\/h2><p>Passionsblumen<\/p>/);
  assert.match(html, /inaturalist\.org\/taxa\/search\?q=Dryas\+iulia/);
  assert.match(html, /<a href="\.\.\/\.\.\/orte\/#ufer">/);
  // Orte: „Hier einen Schmetterling gesehen?“
  assert.match(page(out, 'schmetterlinge/see/orte/index.html'), /<a class="site-find" href="\.\.\/\?ort=ufer#finder"><svg [^>]*>[\s\S]*?<\/svg>Hier einen Schmetterling gesehen\?<\/a>/);
  for (const rel of ['schmetterlinge/see/index.html', 'schmetterlinge/see/arten/dryas-iulia/index.html', 'schmetterlinge/see/orte/index.html', 'schmetterlinge/see/quellen/index.html']) {
    assert.doesNotMatch(page(out, rel), /xeno-canto|Fischadler|Vogel gesehen/, rel);
  }
  // Übersicht der Schmetterlinge und Auswahl oben
  const index = fs.readFileSync(path.join(out, 'schmetterlinge', 'index.html'), 'utf8');
  assert.match(index, /<h1>Schmetterlingsführer<\/h1>/);
  assert.match(index, /<a href="\.\.\/">Vögel <b>1<\/b><\/a>/);
  assert.match(index, /<a href="\.\.\/schmetterlinge\/" aria-current="page"><span class="k-long">Schmetterlinge<\/span><span class="k-short">Falter<\/span> <b>1<\/b><\/a>/);
  assert.doesNotMatch(index, /href="\.\.\/see\/"/);
  const birds = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(birds, /<h1>Vogelführer<\/h1>/);
  assert.match(birds, /<li class="region-card"><a href="see\/">/);
  assert.doesNotMatch(birds, /region-card"><a href="schmetterlinge/);
});

test('the animal type switch leads to the overview when the other type lacks this region', () => {
  const dir = fixture({
    'content/butterflies/dryas-iulia/butterfly.yml': FALTER,
    'content/regions/wald/butterflies.yml': 'name: Wald\ntitle: Falter im Wald\nbutterflies:\n  - id: dryas-iulia\n',
  });
  const out = path.join(dir, '_site');
  const r = build({ root: dir, out });
  assert.ok(r.ok, messages(r.errors));
  const kinds = (rel) => /<nav class="kinds" aria-label="Tiergruppe wählen"><ul>(.*?)<\/ul><\/nav>/.exec(page(out, rel))?.[1];
  // Hauptseite: die eigene Tiergruppe ist die Seite selbst, die andere führt zu ihrer Übersicht
  assert.equal(
    kinds('see/index.html'),
    '<li><a href="../see/" aria-current="page">Vögel <b>1</b></a></li><li><a href="../schmetterlinge/" aria-label="Schmetterlinge (andere Regionen)"><span class="k-long">Schmetterlinge</span><span class="k-short">Falter</span></a></li>',
  );
  // Steckbriefe und Unterseiten gehören zur Tiergruppe, sind aber nicht ihre Hauptseite
  assert.match(kinds('see/arten/fischadler/index.html'), /^<li><a href="\.\.\/\.\.\/\.\.\/see\/" aria-current="true">Vögel <b>1<\/b><\/a><\/li><li><a href="\.\.\/\.\.\/\.\.\/schmetterlinge\/" aria-label="Schmetterlinge \(andere Regionen\)">/);
  assert.match(kinds('schmetterlinge/wald/quellen/index.html'), /^<li><a href="\.\.\/\.\.\/\.\.\/" aria-label="Vögel \(andere Regionen\)">Vögel<\/a><\/li><li><a href="\.\.\/\.\.\/\.\.\/schmetterlinge\/wald\/" aria-current="true">/);
});

test('short names in the animal type switch follow site.yml', () => {
  const kinds = (siteYml) => {
    const dir = fixture({
      'content/site.yml': siteYml,
      'content/butterflies/dryas-iulia/butterfly.yml': FALTER,
      'content/regions/see/butterflies.yml': FALTER_REGION,
    });
    const out = path.join(dir, '_site');
    assert.ok(build({ root: dir, out }).ok);
    return /<nav class="kinds" aria-label="Tiergruppe wählen"><ul>(.*?)<\/ul><\/nav>/.exec(page(out, 'index.html'))[1];
  };
  // Ein eigener Name gilt ohne eigenen Kurznamen auch auf schmalen Bildschirmen
  assert.match(kinds('title: Test\nanimals:\n  schmetterlinge:\n    label: Tagfalter\n'), /<a href="schmetterlinge\/">Tagfalter <b>1<\/b><\/a>/);
  // … der Standardname dagegen behält den Kurznamen
  assert.match(kinds('title: Test\nanimals:\n  schmetterlinge:\n    label: Schmetterlinge\n'), /<span class="k-short">Falter<\/span>/);
  assert.match(
    kinds('title: Test\nanimals:\n  voegel:\n    short: Vogel\n'),
    /<a href="\.\/" aria-current="page"><span class="k-long">Vögel<\/span><span class="k-short">Vogel<\/span> <b>1<\/b><\/a>.*<span class="k-short">Falter<\/span>/,
  );
});

test('a region file may not use species of another animal type', () => {
  const r = loadContent(fixture({
    'content/butterflies/dryas-iulia/butterfly.yml': FALTER,
    'content/regions/see/butterflies.yml': 'name: See\ntitle: T\nbutterflies:\n  - id: fischadler\n',
  }));
  assert.match(messages(r.errors), /butterflies\[0\]\.id: Art „fischadler“ gibt es nicht unter content\/butterflies\/\. Sie liegt unter content\/birds\/ \(Vögel\); Tiergruppen werden nicht gemischt/);
  const site = loadContent(fixture({
    'content/butterflies/dryas-iulia/butterfly.yml': FALTER,
    'content/regions/see/butterflies.yml': 'name: See\ntitle: T\nbutterflies:\n  - id: dryas-iulia\nplaces:\n  sites:\n    - name: Ufer\n      birds: [dryas-iulia]\n',
  }));
  assert.match(messages(site.errors), /places\.sites\[0\]\.birds: Unbekanntes Feld „birds“/);
});

test('the folder name of an animal type cannot be a region', () => {
  const r = loadContent(fixture({ 'content/regions/schmetterlinge/region.yml': 'name: S\ntitle: S\nbirds:\n  - id: fischadler\n' }));
  assert.match(messages(r.errors), /„schmetterlinge“ ist für die Seiten der Tiergruppe Schmetterlinge reserviert/);
});

test('a region folder without any region file is reported', () => {
  const r = loadContent(fixture({ 'content/regions/leer/notiz.txt': 'x' }));
  assert.match(messages(r.errors), /keine Regionsdatei \(region\.yml, butterflies\.yml, seacreatures\.yml\)/);
});

test('a butterfly-only site has no switch and its overview at the root', () => {
  const dir = fixture({
    'content/regions/see/region.yml': null,
    'content/birds/fischadler/bird.yml': null,
    'content/butterflies/dryas-iulia/butterfly.yml': FALTER,
    'content/regions/see/butterflies.yml': FALTER_REGION,
  });
  const out = path.join(dir, '_site');
  const r = build({ root: dir, out });
  assert.ok(r.ok, messages(r.errors));
  const root = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(root, /<h1>Schmetterlingsführer<\/h1>/);
  assert.match(root, /href="schmetterlinge\/see\/"/);
  assert.doesNotMatch(root, /class="kinds"/);
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'schmetterlinge', 'see', 'index.html'), 'utf8'), /class="kinds"/);
});

const HAI = 'name: Ammenhai\nenglish: Nurse Shark\nscientific: Ginglymostoma cirratum\nlength: 150-308\ncolors: [braun, grau]\nmarks: [A]\ncaution: Beißt, wenn man ihn am Schwanz zieht.\n';
const HAI_REGION = 'name: See\ntitle: Meerestiere am See\nseacreatures:\n  - id: ammenhai\n    status: 3 Meldungen\nplaces:\n  sites:\n    - name: Riff\n      seacreatures: [ammenhai]\n';

test('sea creatures load from their own folder and region file, with lengths in metres and a caution paragraph', () => {
  const dir = fixture({ 'content/seacreatures/ammenhai/seacreature.yml': HAI, 'content/regions/see/seacreatures.yml': HAI_REGION });
  const r = loadContent(dir);
  assert.equal(r.errors.length, 0, messages(r.errors));
  assert.deepEqual(r.regions.map((g) => `${g.kind.id}:${g.path}`), ['voegel:see/', 'meerestiere:meerestiere/see/']);
  assert.deepEqual(r.species.get('meerestiere').get('ammenhai').len, [150, 308]);

  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  const home = page(out, 'meerestiere/see/index.html');
  assert.match(home, /<h2 id="finder-h" tabindex="-1">Meerestier gesehen\?<\/h2>/);
  assert.match(home, /<legend>Länge<\/legend><div class="opts o-sizes o-sizes-6">/);
  assert.match(home, /data-s="mensch" data-min="100" data-max="200" data-say="menschengroß"/);
  assert.match(home, /data-s="riesig" data-min="200" data-max="0" data-say="riesig"/);
  assert.match(home, /<article class="bird" id="ammenhai" data-len="150 308" data-colors="braun grau" data-sites="0">/);
  assert.match(home, /<p class="bird-sub"><span>1,5–3,08 m<\/span><\/p>/);
  assert.match(home, /class="nav-find on" aria-current="page"><svg [^>]*>[\s\S]*?<\/svg><span>Tier gesehen\?<\/span>/);
  const html = page(out, 'meerestiere/see/arten/ammenhai/index.html');
  assert.match(html, /<ul class="chips"><li>1,5–3,08 m<\/li><li>3 Meldungen<\/li>/);
  assert.match(html, /<h2 class="k">Vorsicht<\/h2><p>Beißt, wenn man ihn am Schwanz zieht\.<\/p>/);
  assert.match(html, /inaturalist\.org\/taxa\/search\?q=Ginglymostoma\+cirratum/);
  assert.match(page(out, 'meerestiere/see/orte/index.html'), /<a class="site-find" href="\.\.\/\?ort=riff#finder"><svg [^>]*>[\s\S]*?<\/svg>Hier ein Meerestier gesehen\?<\/a>/);
  for (const rel of ['meerestiere/see/index.html', 'meerestiere/see/arten/ammenhai/index.html', 'meerestiere/see/orte/index.html']) {
    assert.doesNotMatch(page(out, rel), /xeno-canto|Fischadler|Vogel gesehen/, rel);
  }
  const index = page(out, 'meerestiere/index.html');
  assert.match(index, /<h1>Meeresführer<\/h1>/);
  assert.match(index, /<a href="\.\.\/meerestiere\/" aria-current="page"><span class="k-long">Meerestiere<\/span><span class="k-short">Meer<\/span> <b>1<\/b><\/a>/);
});

test('sea creatures may be up to 10 m long; the folder name „meerestiere“ is reserved', () => {
  const long = (len) => loadContent(fixture({
    'content/seacreatures/ammenhai/seacreature.yml': HAI.replace('150-308', len),
    'content/regions/see/seacreatures.yml': HAI_REGION,
  }));
  assert.equal(long('400-1000').errors.length, 0, messages(long('400-1000').errors));
  assert.match(messages(long('1200').errors), /length/);
  const r = loadContent(fixture({ 'content/regions/meerestiere/region.yml': 'name: M\ntitle: M\nbirds:\n  - id: fischadler\n' }));
  assert.match(messages(r.errors), /„meerestiere“ ist für die Seiten der Tiergruppe Meerestiere reserviert/);
});

test('more species need a name or a scientific name; scientific names alone are italic', () => {
  const bad = loadContent(fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\nmore:\n  groups:\n    - title: G\n      species:\n        - en: Only English\n' }));
  assert.match(messages(bad.errors), /more\.groups\[0\]\.species\[0\]: Bitte name .* oder sci/);
  const dir = fixture({ 'content/regions/see/region.yml': 'name: See\ntitle: T\nbirds:\n  - id: fischadler\nmore:\n  groups:\n    - title: G\n      species:\n        - sci: Pandion haliaetus\n          en: Osprey\n' });
  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  assert.match(page(out, 'see/weitere-arten/index.html'), /<li><strong><i>Pandion haliaetus<\/i><\/strong><span>Osprey<\/span><\/li>/);
});

test('a species named by its scientific name gets an italic heading without repeating it', () => {
  const dir = fixture({
    'content/butterflies/anartia-fatima/butterfly.yml': 'name: Anartia fatima\nenglish: Banded Peacock\nscientific: Anartia fatima\nwingspan: 5-7\ncolors: [braun]\nmarks: [A]\n',
    'content/regions/see/butterflies.yml': 'name: See\ntitle: T\nbutterflies:\n  - id: anartia-fatima\n',
  });
  const out = path.join(dir, '_site');
  assert.ok(build({ root: dir, out }).ok);
  // Steckbrief: kursive Überschrift, darunter nur der englische Name
  const html = page(out, 'schmetterlinge/see/arten/anartia-fatima/index.html');
  assert.match(html, /<h1><i>Anartia fatima<\/i><\/h1>\n<p class="names">Banded Peacock<\/p>/);
  // Artkarte auf der Hauptseite
  assert.match(page(out, 'schmetterlinge/see/index.html'), /<h4 class="bird-name"><a href="arten\/anartia-fatima\/"><i>Anartia fatima<\/i><\/a><\/h4>/);
});

test('wingspan errors and hints name the wingspan', () => {
  const r = loadContent(fixture({
    'content/butterflies/x/butterfly.yml': 'name: X\nscientific: X y\nwingspan: groß\nmarks: [A]\ncolors: [rot]\n',
    'content/butterflies/z/butterfly.yml': 'name: Z\nscientific: Z y\nmarks: [A]\ncolors: [rot]\n',
    'content/regions/see/butterflies.yml': 'name: See\ntitle: T\nbutterflies:\n  - id: x\n  - id: z\n',
  }));
  assert.match(messages(r.errors), /wingspan: „groß“ ist keine Länge \(Spannweite in cm/);
  assert.match(messages(r.warnings), /wingspan: Spannweite fehlt \(z\. B\. wingspan: 7-9,5\); bei „Schmetterling gesehen\?“/);
});

const ABUNDANCE_REGION = (lines, head = '') =>
  `name: See\ntitle: T\n${head}birds:\n  - id: fischadler\n${lines}  - id: amsel\n`;
const AMSEL = { 'content/birds/amsel/bird.yml': 'name: Amsel\nenglish: Blackbird\nscientific: Turdus merula\nmarks: [A]\n' };

test('abundance is read per region entry in any spelling of the four levels', () => {
  for (const [text, id] of [['sehr häufig', 'sehr-haeufig'], ['Häufig', 'haeufig'], ['"gelegentlich"', 'gelegentlich'], ['selten', 'selten']]) {
    const r = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION(`    abundance: ${text}\n`) }));
    assert.equal(r.errors.length, 0, messages(r.errors));
    assert.equal(r.regions[0].entries[0].abundance, id);
    assert.equal(r.regions[0].entries[1].abundance, null);
  }
});

test('an unknown abundance is an error with a suggestion', () => {
  const r = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundance: seltn\n') }));
  const e = r.errors.find((x) => x.path === 'birds[0].abundance');
  assert.ok(e, messages(r.errors));
  assert.match(e.message, /Art „fischadler“: „seltn“ ist keine der Häufigkeiten\. Meintest du „selten“\? Erlaubt: sehr häufig, häufig, gelegentlich, selten/);
  assert.equal(e.line, 5);
  const none = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundance: oft\n') }));
  assert.match(messages(none.errors), /birds\[0\]\.abundance: Art „fischadler“: „oft“ ist keine der Häufigkeiten\. Erlaubt:/);
  // Ein Tippfehler im Feldnamen fällt wie bei allen Feldern auf
  const typo = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundanz: selten\n') }));
  assert.match(messages(typo.errors), /birds\[0\]\.abundanz: Unbekanntes Feld „abundanz“\. Meintest du „abundance“/);
});

test('missing abundance is one hint per region, not for drafts, and never an error', () => {
  const partly = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundance: selten\n') }));
  assert.equal(partly.errors.length, 0, messages(partly.errors));
  const hints = partly.warnings.filter((w) => /Häufigkeit fehlt/.test(w.message));
  assert.equal(hints.length, 1);
  assert.equal(hints[0].path, 'birds');
  assert.match(hints[0].message, /Häufigkeit fehlt bei 1 von 2 Arten \(z\. B\. abundance: häufig\): amsel; bei „Vogel gesehen\?“ zählt die Häufigkeit dann nicht/);
  // Ein leeres Feld (abundance:) gilt wie alle leeren Felder als nicht angegeben
  const empty = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundance:\n') }));
  assert.equal(empty.errors.length, 0, messages(empty.errors));
  assert.match(messages(empty.warnings), /Häufigkeit fehlt bei 2 von 2 Arten.*: fischadler, amsel;/);
  // Vollständig: kein Hinweis
  const full = loadContent(fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundance: selten\n') + '    abundance: sehr häufig\n' }));
  assert.equal(full.errors.length, 0, messages(full.errors));
  assert.doesNotMatch(messages(full.warnings), /Häufigkeit/);
  // Entwürfe: kein Hinweis, auch nicht in der Vorschau
  for (const drafts of [false, true]) {
    const draft = loadContent(fixture({
      ...AMSEL,
      'content/regions/see/region.yml': ABUNDANCE_REGION('', 'draft: true\n'),
      'content/regions/teich/region.yml': 'name: Teich\ntitle: T\nbirds:\n  - id: fischadler\n    abundance: selten\n',
    }), { drafts });
    assert.equal(draft.errors.length, 0, messages(draft.errors));
    assert.doesNotMatch(messages(draft.warnings), /Häufigkeit/);
  }
});

test('abundance shows as a tag in the list and the profile, and the finder asks for it only when a species has one', () => {
  const page = (dir, rel) => fs.readFileSync(path.join(dir, '_site', rel), 'utf8');
  const withData = fixture({ ...AMSEL, 'content/regions/see/region.yml': ABUNDANCE_REGION('    abundance: sehr häufig\n') });
  assert.ok(build({ root: withData, out: path.join(withData, '_site') }).ok);
  const home = page(withData, 'see/index.html');
  const tag = '<span class="vh">Häufigkeit: </span>sehr häufig';
  assert.match(home, /<legend>Häufigkeit <small>wie oft gesehen\?<\/small><\/legend><div class="opts o-abundances">/);
  assert.deepEqual([...home.matchAll(/<button type="button" data-h="([a-z-]+)" aria-pressed="false" title="[^"]+">([^<]+)<\/button>/g)].map((m) => [m[1], m[2]]), [
    ['sehr-haeufig', 'Sehr häufig'],
    ['haeufig', 'Häufig'],
    ['gelegentlich', 'Gelegentlich'],
    ['selten', 'Selten'],
  ]);
  const card = (id) => new RegExp(`<article class="bird" id="${id}"[^>]*>[\\s\\S]*?</article>`).exec(home)[0];
  assert.match(card('fischadler'), /^<article class="bird" id="fischadler"[^>]* data-abundance="sehr-haeufig">/);
  assert.ok(card('fischadler').includes(`<span class="abund a-sehr-haeufig" title="Häufigkeit hier: kaum zu übersehen, viele am Tag">${tag}</span>`));
  assert.doesNotMatch(card('amsel'), /abund/);
  assert.ok(page(withData, 'see/arten/fischadler/index.html').includes(`<li class="abund a-sehr-haeufig" title="Häufigkeit hier: kaum zu übersehen, viele am Tag">${tag}</li>`));
  assert.doesNotMatch(page(withData, 'see/arten/amsel/index.html'), /abund/);
  // Ohne Angaben: keine Frage, keine Kärtchen
  const without = fixture({});
  assert.ok(build({ root: without, out: path.join(without, '_site') }).ok);
  assert.doesNotMatch(page(without, 'see/index.html'), /data-h=|o-abundances|abund/);
});
