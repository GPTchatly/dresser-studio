// NEW (i18n): the messages. Every catalog has the English keys, the same {placeholders} in
// every message and the plural forms its language needs; the start-up strings exist in all 11 languages; t() answers in
// the page's language as plain text; the language is the page's <html lang> and nothing else, English when it is
// unknown or there is no page; the limits speak Spanish on /es/; every message that quotes a button or a step names it
// exactly as that control's own catalog label reads, in every language and plural form; a component's message kept
// as a Text reads in the page's language of the moment; the Avatar and Fabric tabs show their display tables' labels
// in the page's language while every value they store stays the same; the Sewing panel's notch and stretch counts take
// each language's plural forms; and an adjusted size's changes are said in the page's language with the same numbers.
// NEW (i18n, M2/M3): the Sewing panel's connection line is one catalog message, and no English text reaches the page
// from the tabs, the fitting room and the four dialogs except the texts listed on purpose (units, file names, formats).
// The page's language is set as the code reads it: document.documentElement.lang.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
// NEW (i18n, M2/M3): the 2D editor is rendered through its callbacks to catch the notice it hands to the page.
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
register('./offline-loader.mjs', import.meta.url);
const { LOCALES } = await import('../.test-build/src/i18n/locales.js');
const { currentLocale, formatNumber, loadMessages, t, textOf } = await import('../.test-build/src/i18n/index.js');
const { PatternEditor2D } = await import('../.test-build/src/components/PatternEditor2D.js');
// NEW (i18n, M2/M3, AC-2): the Avatar and Fabric panels and the display tables they label.
const { BodyPanel, FabricPanel, NumberControl, SeamsPanel } = await import('../.test-build/src/components/WorkspacePanels.js');
// NEW (i18n, M2/M3, D-7): what an adjusted size changes from its chart.
const { chartShape, sizeChanges } = await import('../.test-build/src/project/bodySizes.js');
const { BODY_CONTROL_RANGES, DEFAULT_BODY_SETTINGS } = await import('../.test-build/src/types/mannequin.js');
const { sizeLabel } = await import('../.test-build/src/data/sizeChart.js');
const { DEFAULT_APPEARANCE, IRIS_PRESETS, eyeOpeningLabel } = await import('../.test-build/src/appearance/appearance.js');
const { HAIR_STYLE_LABELS, HAIR_STYLE_OPTIONS } = await import('../.test-build/src/appearance/hair/guides.js');
const { HAIR_COLORS } = await import('../.test-build/src/appearance/hair/look.js');
const { FABRIC_PRESETS } = await import('../.test-build/src/data/templates.js');
const { MOTIF_LAYOUTS, MOTIF_SHAPES, PRINT_KINDS, TARTAN_SETTS, defaultPrint, kindInfo } = await import('../.test-build/src/fabric/prints.js');
const { BOOT_MESSAGES, bootText } = await import('../.test-build/src/boot/messages.js');
const { hoursAgo } = await import('../.test-build/src/boot/closedPage.js');
const { indicatorText, groupText, megabytes } = await import('../.test-build/src/limits/LimitsBanners.js');
const { DownloadDeclined } = await import('../.test-build/src/limits/downloads.js');
const { viewOf, shownReason } = await import('../.test-build/src/boot/allowance.js');
const { parseSnapshot, loadSnapshot } = await import('../.test-build/src/boot/snapshot.js');
const catalogs = Object.fromEntries(await Promise.all(LOCALES.map(async ({ code }) => [code, (await import(`../.test-build/src/i18n/messages/${code}.js`)).default])));

const NOW = Date.parse('2026-12-15T12:00:00Z');
const SNAPSHOT = { v: 1, state: 'normal', updatedAt: '2026-12-15T11:20:00Z', updatedMs: NOW, metrics: [{ id: 'transfer', usedPct: 41 }, { id: 'requests', usedPct: 18 }, { id: 'other', usedPct: 2 }] };
const placeholders = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();
const categories = (htmlLang) => [...new Intl.PluralRules(htmlLang).resolvedOptions().pluralCategories].sort();
/** Runs `run` on a page whose <html lang> is `lang` (no document at all for undefined), then puts the global back. */
async function onPage(lang, run) {
  const had = Object.hasOwn(globalThis, 'document'), previous = globalThis.document;
  if (lang === undefined) delete globalThis.document; else globalThis.document = { documentElement: { lang } };
  try { return await run(); } finally { if (had) globalThis.document = previous; else delete globalThis.document; }
}

/** Each language's table against the English one: its keys, a text where English has a text, exactly the plural forms
 *  its language's rules name, and in every form the placeholders of the English message. */
function checkCatalogs(name, tables) {
  assert.deepEqual(Object.keys(tables).sort(), LOCALES.map(({ code }) => code).sort(), `${name}: one table per language`);
  const source = tables.en;
  for (const { code, htmlLang } of LOCALES) {
    const table = tables[code];
    assert.deepEqual(Object.keys(table).sort(), Object.keys(source).sort(), `${name} ${code}: the English keys, no more`);
    for (const [key, english] of Object.entries(source)) {
      const message = table[key], expected = placeholders(typeof english === 'string' ? english : english.other);
      assert.equal(typeof message, typeof english, `${name} ${code} ${key}: a text where English has a text`);
      if (typeof message !== 'string') assert.deepEqual(Object.keys(message).sort(), categories(htmlLang), `${name} ${code} ${key}: the plural forms ${htmlLang} needs`);
      for (const form of typeof message === 'string' ? [message] : Object.values(message)) {
        assert.ok(form.trim().length > 0, `${name} ${code} ${key}: not empty`);
        assert.deepEqual(placeholders(form), expected, `${name} ${code} ${key}: the placeholders of the English message`);
      }
    }
  }
}

test('every catalog has the English keys, the same placeholders in every message and the plural forms its language needs', () => {
  checkCatalogs('messages', catalogs);
});

test('the start-up strings exist in all 11 languages, with the same placeholders and plural forms', () => {
  checkCatalogs('boot', BOOT_MESSAGES);
});

test('the plural forms per language: Polish and Russian need one, few, many and other; Korean, Japanese and Chinese only other', () => {
  for (const lang of ['pl', 'ru']) assert.deepEqual(categories(lang), ['few', 'many', 'one', 'other']);
  for (const lang of ['ko', 'ja', 'zh-Hans']) assert.deepEqual(categories(lang), ['other']);
  for (const lang of ['en', 'de', 'fi']) assert.deepEqual(categories(lang), ['one', 'other']);
  assert.deepEqual(Object.keys(catalogs.pl['limits.rateWait']).sort(), ['few', 'many', 'one', 'other']);
  assert.deepEqual(Object.keys(catalogs.ja['limits.rateWait']), ['other']);
});

test('the language is the page\'s <html lang>; an unknown one, none or no page at all is English', async () => {
  assert.equal(await onPage(undefined, () => currentLocale().code), 'en', 'no document (Node, a worker)');
  assert.equal(await onPage(undefined, () => t('switcher.label')), 'Language', 'English works without loadMessages()');
  for (const lang of ['', 'xx', 'zh', 'ES', 'es-ES', '../es']) assert.equal(await onPage(lang, () => currentLocale().code), 'en', `lang="${lang}"`);
  assert.equal(await onPage('en', () => currentLocale().path), '/');
  assert.deepEqual(await onPage('es', () => [currentLocale().code, currentLocale().path]), ['es', '/es/']);
  assert.deepEqual(await onPage('zh-Hans', () => [currentLocale().code, currentLocale().path]), ['zh', '/zh/']);
  const pageWithoutRoot = { activeElement: null };
  const previous = globalThis.document; globalThis.document = pageWithoutRoot;
  try { assert.equal(currentLocale().code, 'en', 'a document without documentElement (the App tests\' stand-in)'); } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

test('the language never comes from the address, the hash or anything stored', async () => {
  const saved = { location: globalThis.location, localStorage: globalThis.localStorage };
  globalThis.location = { href: 'https://dresser.test/es/?lang=de#lang=ru', pathname: '/es/', search: '?lang=de', hash: '#lang=ru' };
  globalThis.localStorage = { getItem: () => 'ru', setItem: () => {} };
  try {
    assert.equal(await onPage('en', () => currentLocale().code), 'en');
    assert.equal(await onPage('fi', () => currentLocale().code), 'fi');
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
});

test('t() replaces each {name} with its parameter as text and picks the plural form by count', async () => {
  assert.equal(t('limits.groupPartly', { saved: 1, files: 3 }), '1 of 3 saved');
  assert.deepEqual([0, 1, 2].map((count) => t('limits.rateWait', { count })), [
    'Too many downloads from your network. Trying again in 0 seconds.',
    'Too many downloads from your network. Trying again in 1 second.',
    'Too many downloads from your network. Trying again in 2 seconds.',
  ]);
  assert.throws(() => t('limits.rateWait'), /needs a count/);
  assert.throws(() => t('limits.groupPartly', { saved: 1 }), /needs \{files\}/);
  await onPage('pl', async () => {
    await loadMessages();
    assert.deepEqual([1, 2, 5, 12, 22, 25].map((count) => t('limits.rateWait', { count }).replace('Zbyt wiele pobrań z Twojej sieci. Ponowna próba za ', '')),
      ['1 sekundę.', '2 sekundy.', '5 sekund.', '12 sekund.', '22 sekundy.', '25 sekund.']);
  });
});

test('a parameter holding markup stays literal text, and a placeholder inside it is not replaced again', () => {
  assert.equal(t('limits.figuresUnavailable', { reason: '<b>bold</b> & {pct} $& "x"' }), 'The figures are unavailable: <b>bold</b> & {pct} $& "x". The app works as usual.');
  assert.equal(t('downloads.declined', { label: '<img src=x onerror=alert(1)>' }), 'Not downloaded: <img src=x onerror=alert(1)> waits for your word while the site saves its monthly allowance.');
});

test('another language\'s catalog is used only once loaded, and loading is nothing for English', async () => {
  await onPage('fi', async () => {
    assert.throws(() => t('switcher.label'), /The fi messages are not loaded/);
    await loadMessages();
    assert.equal(t('switcher.label'), 'Kieli');
  });
  await onPage('en', async () => { await loadMessages(); assert.equal(t('switcher.label'), 'Language'); });
});

test('loadMessages(code) loads the language it is given, whatever the page\'s language (the language list\'s switch)', async () => {
  await onPage('ja', () => assert.throws(() => t('switcher.label'), /The ja messages are not loaded/));
  await onPage('en', () => loadMessages('ja'));
  assert.equal(await onPage('ja', () => t('switcher.label')), catalogs.ja['switcher.label']);
  assert.equal(await onPage('en', () => t('switcher.label')), 'Language', 'the page\'s own language is unchanged');
});

test('formatNumber writes a number the page\'s way', async () => {
  assert.equal(await onPage(undefined, () => formatNumber(12345.6)), '12,345.6');
  assert.equal(await onPage('es', () => formatNumber(12345.6)), '12.345,6');
  assert.equal(await onPage('de', () => formatNumber(0.8)), '0,8');
});

test('the start-up pages\' words follow the page: English as before, Spanish on /es/', async () => {
  assert.deepEqual(await onPage(undefined, () => [hoursAgo(NOW - 59 * 60_000, NOW), hoursAgo(NOW - 61 * 60_000, NOW), hoursAgo(NOW - 3 * 3600_000, NOW), bootText('retryIn', { count: 1 }), bootText('brand')]),
    ['less than an hour ago', '1 hour ago', '3 hours ago', 'Trying again in 1 second.', 'Dresser Studio']);
  assert.deepEqual(await onPage('es', () => [hoursAgo(NOW - 59 * 60_000, NOW), hoursAgo(NOW - 61 * 60_000, NOW), hoursAgo(NOW - 3 * 3600_000, NOW), bootText('closedTitle'), bootText('privacy')]),
    ['hace menos de una hora', 'hace 1 hora', 'hace 3 horas', 'Dresser no admite nuevos visitantes por ahora', 'Privacidad']);
  assert.equal(await onPage('ru', () => hoursAgo(NOW - 5 * 3600_000, NOW)), '5 часов назад', 'no catalog to load: the start-up strings are built in');
});

test('the limits speak Spanish on /es/: the indicator, the saved groups, the sizes and the refused download', async () => {
  await onPage('es', async () => {
    await loadMessages();
    assert.equal(indicatorText({ state: 'normal', snapshot: SNAPSHOT, reason: null, checkedAtMs: NOW }), 'Alojamiento gratuito: 41 % usado');
    assert.equal(indicatorText({ state: 'unavailable', snapshot: null, reason: 'x', checkedAtMs: NOW }), 'Alojamiento gratuito: cifras no disponibles');
    assert.equal(indicatorText({ state: 'unchecked', snapshot: null, reason: null, checkedAtMs: null }), 'Alojamiento gratuito');
    assert.deepEqual([groupText({ saved: true, bytes: 1, files: 3, savedFiles: 3 }), groupText({ saved: false, bytes: 71_110, files: 3, savedFiles: 1 }), groupText({ saved: false, bytes: 781_301, files: 2, savedFiles: 0 })],
      ['guardado', '1 de 3 guardados', 'aún no · 0,8 MB']);
    assert.deepEqual([megabytes(1_380_434), megabytes(71_110), megabytes(12_400_000)], ['1,4 MB', '0,1 MB', '12 MB']);
    assert.equal(new DownloadDeclined('fitting').message, 'Sin descargar: el probador (el simulador de telas). Hace falta tu confirmación mientras el sitio ahorra su cuota mensual.');
  });
  assert.equal(await onPage(undefined, () => indicatorText({ state: 'normal', snapshot: SNAPSHOT, reason: null, checkedAtMs: NOW })), 'Free hosting: 41% used', 'the root page is English again');
});

test('a counted shell message takes the Polish form for 1, 2 and 5', async () => {
  await onPage('pl', async () => {
    await loadMessages();
    assert.deepEqual([1, 2, 5].map((count) => t('shell.pieceCount', { count })), ['1 element', '2 elementy', '5 elementów']);
  });
  assert.deepEqual(await onPage('en', () => [1, 2].map((count) => t('shell.pieceCount', { count }))), ['1 piece', '2 pieces']);
});

test('why the usage figures are unavailable is said in the page\'s language, and in English as before', async () => {
  assert.deepEqual(await onPage('es', () => [viewOf(null, null, NOW).reason, parseSnapshot('{', NOW).reason]),
    ['este sitio aún no publica ningún archivo de uso', 'el archivo de uso no es un JSON válido']);
  assert.deepEqual(await onPage(undefined, () => [viewOf(null, null, NOW).reason, parseSnapshot('{', NOW).reason]),
    ['no usage file is published for this site yet', 'the usage file is not valid JSON']);
});

// NEW (i18n, M2/M3, AC-5): each control's catalog label, and the messages that tell the visitor to press or open it.
// The fitting room's dock button reads shell.simulate or shell.resume, and the Fabric step reads shell.stepFabric.
const QUOTED_LABELS = [
  ['shell.simulate', ['shell.nextReadyWhere', 'shell.multiSewn', 'shell.edgesConnected', 'viewport.walkNeedsDrape']],
  ['shell.resume', ['shell.nextPaused']],
  ['shell.stepFabric', ['editor.toolPrintNeedsPrint', 'editor.showPrintNeedsPrint', 'viewport.printImageMissing']],
  // NEW (i18n, M2/M3): the Avatar and Fabric tabs: the Custom chip, Drape sizes…, the Skin finish, the motif designer's
  // Outline and Tossed, and My prints.
  ['shell.custom', ['body.intro', 'body.customNote']],
  ['body.drapeSizes', ['body.drapeSizesNote']],
  ['look.finishSkin', ['look.skinNote']],
  ['prints.layoutTossed', ['prints.motifNote']],
  ['prints.outline', ['prints.motifNote']],
  ['prints.myPrints', ['prints.storeRefused', 'prints.saved', 'prints.save', 'viewport.printsTitle']],
  // NEW (i18n, M2/M3): the Pattern, Sewing, Drape and Guide panels. The shell's trouser notes and the Sewing panel's own
  // notes quote Sew trousers and the Sewing step; the multi-sewing note quotes Follow the opening; the Drape and Guide
  // notes name the fitting room's and the pattern table's controls as they read; each Guide step is titled as its step.
  ['seams.sewTrousers', ['shell.trousersNotSewnYet', 'shell.trousersNotSewn', 'shell.trousersIfNotSewn', 'seams.trousersProblems', 'seams.crotchGathered']],
  ['shell.stepSeams', ['shell.trousersNotSewnYet', 'shell.trousersNotSewn', 'shell.trousersIfNotSewn', 'help.sewingTitle']],
  ['seams.followOpening', ['seams.multiNext']],
  ['shell.simulate', ['drape.readyNote', 'help.drapeText', 'help.keySpaceNote']],
  ['viewport.toolGrab', ['help.drapeText']],
  ['viewport.toolPin', ['help.drapeText', 'pieces.upperSupportNote']],
  ['viewport.reset', ['help.drapeText']],
  ['viewport.align', ['help.patternText']],
  ['editor.toolPrint', ['pieces.grainNote']],
  ['editor.toolPan', ['help.keyPan']],
  ['viewport.toolPan', ['help.keyPan']],
  ['drape.quality', ['drape.engineNote']],
  ['shell.poseT', ['help.exampleAutomaticNote']],
  ['shell.stepAvatar', ['help.avatarTitle']],
  ['shell.stepPieces', ['help.patternTitle']],
  ['shell.stepFabric', ['help.fabricTitle']],
  ['shell.stepDrape', ['help.drapeTitle']],
  ['shell.stepExport', ['help.exportTitle']],
  // NEW (i18n, M2/M3): the dialogs and the piece placement controls. The shell's hand-placed note quotes Align garment to
  // body (as the fitting room's Align button is labelled too) and the Pattern step; the Guide names Find in 3D, Shoulders,
  // Waist and Hips as the placement controls read; the dialogs' notes quote their own and the shell's buttons.
  ['placement.alignGarment', ['shell.handPlaced', 'viewport.alignLabel']],
  ['shell.stepPieces', ['shell.handPlaced']],
  ['placement.find', ['help.sewingText']],
  ['placement.anchorShoulders', ['help.patternText']],
  ['placement.anchorWaist', ['help.patternText']],
  ['placement.anchorHips', ['help.patternText']],
  ['shell.poseA', ['placement.legsNote']],
  ['shell.poseT', ['placement.legsNote']],
  ['importer.finishTrace', ['importer.traceHint']],
  ['shell.stepSeams', ['importer.keepNested']],
  ['shell.open', ['importer.unsupported']],
  ['viewport.follow', ['download.videoNote']],
  ['fit.title', ['batch.patternsIntro']],
];
/** Every language, quoting message and plural form whose text lacks its control's label, as "code key form". */
function missingLabels(tables) {
  const missing = [];
  for (const { code } of LOCALES) {
    for (const [labelKey, quotingKeys] of QUOTED_LABELS) {
      const label = tables[code][labelKey];
      for (const key of quotingKeys) {
        const message = tables[code][key];
        for (const [form, text] of typeof message === 'string' ? [['text', message]] : Object.entries(message)) {
          if (!text.includes(label)) missing.push(`${code} ${key} ${form}`);
        }
      }
    }
  }
  return missing;
}

test('every message that quotes a button or a step names it as its catalog label reads, in every language and plural form', () => {
  assert.deepEqual(missingLabels(catalogs), []);
  const stale = { ...catalogs, es: { ...catalogs.es, 'shell.nextReadyWhere': 'Pulsa «Simulate» debajo del avatar.' } };
  assert.deepEqual(missingLabels(stale), ['es shell.nextReadyWhere text'], 'a Spanish note that still quotes the English label is caught');
  const plural = { ...catalogs, pl: { ...catalogs.pl, 'shell.multiSewn': { ...catalogs.pl['shell.multiSewn'], few: 'Zszyto jako jedną grupę.' } } };
  assert.deepEqual(missingLabels(plural), ['pl shell.multiSewn few'], 'one plural form without the label is caught');
  // NEW (i18n, M2/M3): a shell trouser note that still quotes the English Sew trousers is caught.
  const english = { ...catalogs, de: { ...catalogs.de, 'shell.trousersIfNotSewn': catalogs.de['shell.trousersIfNotSewn'].replace(catalogs.de['seams.sewTrousers'], 'Sew trousers') } };
  assert.deepEqual(missingLabels(english), ['de shell.trousersIfNotSewn text'], 'a German note that quotes the English button is caught');
  // NEW (i18n, M2/M3): the hand-placed note as it read before, quoting the English Align garment to body, is caught.
  const handPlaced = { ...catalogs, fi: { ...catalogs.fi, 'shell.handPlaced': { ...catalogs.fi['shell.handPlaced'], other: catalogs.fi['shell.handPlaced'].other.replace(catalogs.fi['placement.alignGarment'], 'Align garment to body') } } };
  assert.deepEqual(missingLabels(handPlaced), ['fi shell.handPlaced other'], 'a Finnish note that quotes the English button is caught');
});

test('a component\'s message held as a Text reads Spanish once es is loaded, and English on /', async () => {
  const notices = [];
  const editor = componentCallbacks(PatternEditor2D, {
    pieces: [], selectedPieceId: null, seamLinks: [], selectedEdges: [], selectedSeamId: null, onSelectPiece: () => {}, onUpdatePiecePoints: () => {},
    onUpdatePieceLayout: () => {}, onCreatePiece: () => false, keyboardEnabled: true, patternFilter: 'ALL', onEdgeSelect: () => {}, onSeamSelect: () => {},
    tool: 'pen', onToolChange: () => {}, onNotify: (message) => notices.push(message), allowanceEdge: null, onAllowanceEdgeSelect: () => {}, onMirrorPiece: () => {},
  });
  const close = await onPage(undefined, () => findElements(editor.render(), (element) => element.type === 'button' && element.props.title === 'Close outline')[0]);
  assert.ok(close, 'the Close outline button of the drawing tool');
  close.props.onClick();
  assert.equal(notices.length, 1);
  assert.equal(typeof notices[0], 'function', 'the notice is kept as a Text, not as the words of the moment');
  await onPage('es', () => loadMessages());
  assert.equal(await onPage('es', () => textOf(notices[0])), catalogs.es['editor.tooFewPoints']);
  assert.notEqual(catalogs.es['editor.tooFewPoints'], catalogs.en['editor.tooFewPoints']);
  assert.equal(await onPage(undefined, () => textOf(notices[0])), 'Choose at least three points for the outline.');
  assert.equal(await onPage('es', () => textOf('as written')), 'as written', 'a plain string stays as written in any language');
});

// NEW (i18n, M2/M3, AC-2): one entry of each display table the Avatar and Fabric tabs label, read from the rendered
// panels as [the label shown, the value the control stores]. Nested panels (sizes, hair, prints, motif, My prints) are
// rendered through their own callbacks.
const one = (tree, predicate, what) => { const [element] = findElements(tree, predicate); assert.ok(element, what); return element; };
const nested = (tree, name) => { const element = one(tree, (el) => typeof el.type === 'function' && el.type.name === name, name); return componentCallbacks(element.type, element.props); };
const printControls = (kind) => nested(componentCallbacks(FabricPanel, {
  fabric: { ...FABRIC_PRESETS[0], print: defaultPrint(kind, FABRIC_PRESETS[0].baseColor) }, onFabricChange: () => {}, onChoosePrintImage: () => {},
}).render(), 'PrintControls');
function tableLabels() {
  const picked = {};
  const appearance = { ...DEFAULT_APPEARANCE, eyes: { ...DEFAULT_APPEARANCE.eyes, style: 'realistic', openness: 0.3 }, hair: { ...DEFAULT_APPEARANCE.hair, style: 'long-waves' } };
  const avatar = componentCallbacks(BodyPanel, {
    body: structuredClone(DEFAULT_BODY_SETTINGS), appearance, visible: true, sizeMemory: {}, onChange: () => {}, onImportMeasurements: () => {}, onVisibility: () => {},
    onResetSize: () => {}, onResetSizes: () => {}, onDrapeSizes: () => {}, onChooseSize: (size) => { picked.size = size; }, onAppearanceChange: (next) => { picked.appearance = next; },
  }).render();
  const height = one(avatar, (el) => el.type === NumberControl && el.key === 'heightCm', 'the Height control');
  const chip = one(nested(avatar, 'SizeChooser').render(), (el) => el.type === 'button' && el.key === '36', 'the size 36 chip');
  chip.props.onClick();
  const iris = one(avatar, (el) => el.type === 'button' && el.key === IRIS_PRESETS[0].color, 'the first iris swatch');
  iris.props.onClick();
  const irisColour = picked.appearance.eyes.iris;
  const opening = one(avatar, (el) => el.type === 'label' && findElements(el.props.children, (child) => child.type === 'output' && typeof child.props.children === 'string').length > 0, 'the Eye opening control');
  const hair = nested(avatar, 'HairControls').render();
  const style = one(hair, (el) => el.type === 'option' && el.props.value === 'long-waves', 'the Long waves option');
  const length = one(hair, (el) => el.type === 'input' && el.props.type === 'range', 'the hair length slider');
  const hairSwatch = one(hair, (el) => el.type === 'button' && el.key === HAIR_COLORS[0].color, 'the first hair swatch');
  hairSwatch.props.onClick();
  const stripes = printControls('stripes').render();
  const kind = one(stripes, (el) => el.type === 'option' && el.props.value === 'stripes', 'the Stripes option');
  const ground = one(stripes, (el) => el.type === 'label' && el.props.className === 'print-colour', 'the first print colour');
  const groundInput = one(ground, (el) => el.type === 'input', 'its colour input'), groundName = one(ground, (el) => el.type === 'small', 'its name');
  const sett = one(printControls('tartan').render(), (el) => el.type === 'option' && el.props.value === 1, 'the second tartan sett');
  const [shapes, layouts] = findElements(nested(printControls('motif').render(), 'MotifControls').render(), (el) => el.type === 'select');
  const shape = findElements(shapes, (el) => el.type === 'option')[3], layout = findElements(layouts, (el) => el.type === 'option')[2];
  return {
    measurement: [height.props.label, [height.key, height.props.value]],
    size: [chip.props.title, picked.size],
    iris: [iris.props.title, irisColour],
    opening: [one(opening, (el) => el.type === 'output', 'its output').props.children, one(opening, (el) => el.type === 'input', 'its slider').props.value],
    hairStyle: [style.props.children, style.props.value],
    hairLength: [length.props['aria-label'], length.props.value],
    hairColour: [hairSwatch.props.title, picked.appearance.hair.color],
    printKind: [kind.props.children, kind.props.value],
    colourName: [groundName.props.children, groundInput.props.value],
    colourLabel: [groundInput.props['aria-label'], groundInput.props.value],
    sett: [sett.props.children, sett.props.value],
    motifShape: [shape.props.children, shape.props.value],
    motifLayout: [layout.props.children, layout.props.value],
  };
}
const column = (table, index) => Object.fromEntries(Object.entries(table).map(([name, pair]) => [name, pair[index]]));

test('the Avatar and Fabric tabs show their tables\' labels in the page\'s language; every stored value stays the same', async () => {
  await onPage('es', () => loadMessages());
  const english = await onPage(undefined, tableLabels), spanish = await onPage('es', tableLabels), es = catalogs.es;
  const ground = kindInfo('stripes').colorNames[0];
  assert.deepEqual(column(english, 0), {
    measurement: BODY_CONTROL_RANGES.heightCm.label, size: `Size ${sizeLabel('36')}`, iris: IRIS_PRESETS[0].name, opening: eyeOpeningLabel(0.3),
    hairStyle: HAIR_STYLE_LABELS['long-waves'], hairLength: HAIR_STYLE_OPTIONS['long-waves'].length, hairColour: HAIR_COLORS[0].name, printKind: PRINT_KINDS[0].label,
    colourName: ground, colourLabel: `Print ${ground.toLowerCase()}`, sett: TARTAN_SETTS[1].name, motifShape: MOTIF_SHAPES[3], motifLayout: MOTIF_LAYOUTS[2],
  }, 'English as the tables read');
  assert.deepEqual(column(spanish, 0), {
    measurement: es['body.height'], size: es['shell.sizeUpper'].replace('{size}', sizeLabel('36')), iris: es['look.irisDarkBrown'], opening: es['look.eyeHalfClosed'],
    hairStyle: es['look.hairLongWaves'], hairLength: es['look.length'], hairColour: es['look.hairBlack'], printKind: es['prints.kindStripes'],
    colourName: es['prints.colourGround'], colourLabel: es['prints.colourGroundLabel'], sett: es['prints.settBuffalo'], motifShape: es['prints.shapeStar'], motifLayout: es['prints.layoutTossed'],
  }, 'Spanish from the catalog');
  for (const [name, label] of Object.entries(column(spanish, 0))) assert.notEqual(label, english[name][0], `${name}: the Spanish label is not the English one`);
  assert.deepEqual(column(english, 1), {
    measurement: ['heightCm', DEFAULT_BODY_SETTINGS.measurements.heightCm], size: '36', iris: IRIS_PRESETS[0].color, opening: 0.3, hairStyle: 'long-waves',
    hairLength: DEFAULT_APPEARANCE.hair.length, hairColour: HAIR_COLORS[0].color, printKind: 'stripes', colourName: defaultPrint('stripes', FABRIC_PRESETS[0].baseColor).colors[0],
    colourLabel: defaultPrint('stripes', FABRIC_PRESETS[0].baseColor).colors[0], sett: 1, motifShape: 3, motifLayout: 2,
  });
  assert.deepEqual(column(spanish, 1), column(english, 1), 'the stored values are the same on both pages');
});

test('My prints\' message, written before a language switch, reads in the new language; the saved name stays as stored', async () => {
  await onPage('es', () => loadMessages());
  const saveAndRead = async (storage) => {
    const saved = globalThis.localStorage;
    globalThis.localStorage = storage;
    try {
      const library = await onPage(undefined, () => nested(printControls('stripes').render(), 'PrintLibrary'));
      const message = () => one(library.render(), (el) => el.type === 'p' && el.props.role === 'status', 'the library message').props.children;
      const save = await onPage(undefined, () => one(library.render(), (el) => el.type === 'button' && el.props.className === 'button secondary compact', 'Save to My prints'));
      save.props.onClick();
      return [await onPage(undefined, message), await onPage('es', message)];
    } finally { if (saved === undefined) delete globalThis.localStorage; else globalThis.localStorage = saved; }
  };
  const store = new Map();
  assert.deepEqual(await saveAndRead({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); } }),
    ['Saved "Stripes" to My prints.', catalogs.es['prints.saved'].replace('{name}', 'Stripes')]);
  assert.equal(store.size, 1, 'the print was stored');
  assert.deepEqual(await saveAndRead({ getItem: () => null, setItem: () => { throw new Error('storage full'); } }),
    ['This browser refused to store My prints (storage full or blocked).', catalogs.es['prints.storeRefused']], 'a refused store is said in the language of the moment too');
});

test('a reason written at start-up is said again in a language chosen later; one written without a message stays as written', async () => {
  const url = 'https://usage.invalid/usage.json';
  const views = await onPage(undefined, async () => [viewOf(null, null, NOW), viewOf(parseSnapshot('{', NOW), url, NOW),
    viewOf(await loadSnapshot(url, { nowMs: () => NOW, fetchImpl: async () => new Response('missing', { status: 503 }) }), url, NOW),
    viewOf({ ok: false, reason: 'as written' }, url, NOW)]);
  assert.deepEqual(views.map((view) => view.reason), ['no usage file is published for this site yet', 'the usage file is not valid JSON', 'the usage file answered HTTP 503', 'as written']);
  assert.deepEqual(await onPage('es', () => views.map(shownReason)),
    ['este sitio aún no publica ningún archivo de uso', 'el archivo de uso no es un JSON válido', 'el archivo de uso respondió HTTP 503', 'as written']);
});

// NEW (i18n, M2/M3, AC-4): the Sewing panel's multi-sewing summary counts notches and stretches as plural messages, with
// the numbers the panel passes.
test('a notch or stretch count takes the Polish form for 1, 2 and 5, and reads as before in English for 1 and 2', async () => {
  const summary = (count) => t('seams.planSummary', { from: '120.0', to: '115.0', ease: '+5.0', notches: t('seams.planNotches', { count }), count });
  await onPage('pl', async () => {
    await loadMessages();
    assert.deepEqual([1, 2, 5].map((count) => t('seams.planNotches', { count })), [' · 1 nacięcie dopasowane', ' · 2 nacięcia dopasowane', ' · 5 nacięć dopasowanych']);
    assert.deepEqual([1, 2, 5].map(summary), [
      '120.0 mm zszyte z 115.0 mm: +5.0 mm wdania · 1 nacięcie dopasowane · 1 odcinek',
      '120.0 mm zszyte z 115.0 mm: +5.0 mm wdania · 2 nacięcia dopasowane · 2 odcinki',
      '120.0 mm zszyte z 115.0 mm: +5.0 mm wdania · 5 nacięć dopasowanych · 5 odcinków',
    ]);
  });
  assert.deepEqual(await onPage('en', () => [1, 2].map(summary)), [
    '120.0 mm sewn to 115.0 mm: +5.0 mm ease · 1 notch matched · 1 stretch',
    '120.0 mm sewn to 115.0 mm: +5.0 mm ease · 2 notches matched · 2 stretches',
  ], 'English as the panel wrote it');
});

// NEW (i18n, M2/M3, D-7): an adjusted size's changes are display text in the page's language; its numbers stay as written.
test('an adjusted size\'s changes are said in Spanish from the catalog, with the same numbers as in English', async () => {
  const chart = chartShape('38'), shape = { measurements: { ...chart.measurements, bustCm: 90 }, breasts: { ...chart.breasts, lift: 0.3 } }, es = catalogs.es;
  await onPage('es', () => loadMessages());
  const english = await onPage(undefined, () => sizeChanges('38', shape)), spanish = await onPage('es', () => sizeChanges('38', shape));
  assert.deepEqual(english, ['bust 90 (chart 88)', 'breast shape'], 'English as before');
  assert.deepEqual(spanish, [es['body.sizeChange'].replace('{label}', es['body.changeBust']).replace('{value}', '90').replace('{chart}', '88'), es['body.breastShapeChanged']]);
  assert.notDeepEqual(spanish, english, 'the Spanish words are not the English ones');
  const numbers = (changes) => changes.map((text) => text.match(/\d+(\.\d+)?/g));
  assert.deepEqual(numbers(spanish), numbers(english), 'the same numbers');
});

// NEW (i18n, M2/M3, AC-6): the Sewing panel's connection line is one catalog message, plain or reversed, with the edge
// names as its parameters. No pieces: the edges are named E1 and E3 and no length mismatch is shown.
test('a reversed connection reads as before in English and from the catalog\'s whole message in Spanish', async () => {
  const line = (reverse) => {
    const seam = { id: 'seam', fromPieceId: 'a', toPieceId: 'b', fromEdge: 0, toEdge: 2, reverse };
    const panel = componentCallbacks(SeamsPanel, { pieces: [], seams: [seam], selectedEdges: [], selectedSeamId: null, selectionRequest: 0, onSelectSeam: () => {},
      onStart: () => {}, onCreate: () => {}, onDelete: () => {}, onReverse: () => {}, onCloseDart: () => {}, onPreviewDart: () => {}, onCloseAllDarts: () => {} });
    const row = one(panel.render(), (el) => el.props['data-seam-id'] === 'seam', 'the connection row');
    return [one(row, (el) => el.type === 'small', 'its line').props.children].flat().join('');
  };
  await onPage('es', () => loadMessages());
  assert.deepEqual(await onPage(undefined, () => [line(true), line(false)]), ['E1 → E3 · reversed', 'E1 → E3'], 'English as the panel wrote it');
  assert.deepEqual(await onPage('es', () => [line(true), line(false)]), [
    catalogs.es['seams.connectionReversed'].replace('{from}', 'E1').replace('{to}', 'E3'),
    catalogs.es['seams.connection'].replace('{from}', 'E1').replace('{to}', 'E3'),
  ]);
  assert.equal(await onPage('es', () => line(true)), 'E1 → E3 · invertida');
});

// NEW (i18n, M2/M3, AC-1): no English text reaches the page from the tabs, the fitting room and the four dialogs. Each
// component is parsed with the vendored TypeScript compiler, and a string or template literal holding a word is flagged
// when it reaches the page: as a JSX child, as a text attribute (title, aria-label, placeholder, alt, label, or a prop
// named like hint, drapeLabel, emptyNote), as the text of fillText, setAttribute, onNotify, notify, confirm or alert, or
// as an object's label, title, hint, text, note, message or description. Conditional, ||, ?? and + branches, template
// parts, local variables and the returns of local functions are followed; a catalog key given to t() is not text, its
// parameters are.
const ts = createRequire(import.meta.url)('../scripts/vendor/typescript.cjs');
const TEXT_ATTRIBUTES = new Set(['title', 'aria-label', 'placeholder', 'alt', 'label']);
const TEXT_PROPS = /^(hint|text|note|message|description)$|[a-z](Label|Note|Text|Title|Message|Hint)$/;
const TEXT_SINKS = { fillText: 0, setAttribute: 1, onNotify: 0, notify: 0, confirm: 0, alert: 0 };
const TEXT_PROPERTIES = new Set(['label', 'title', 'hint', 'text', 'note', 'message', 'description']);
const RECEIVER_TEXT = new Set(['join', 'concat', 'trim', 'trimStart', 'trimEnd', 'replace', 'replaceAll', 'slice', 'substring', 'padStart', 'padEnd', 'toUpperCase', 'toLowerCase', 'toString', 'at', 'filter', 'flat', 'reverse', 'sort', 'repeat']);
/** The literals of `source` that reach the page as text and hold a word, as { line, text }, skipping the catalog's keys. */
function pageTexts(fileName, source, keys) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const host = ts.createCompilerHost({});
  Object.assign(host, { getSourceFile: (name) => (name === fileName ? file : undefined), fileExists: (name) => name === fileName, readFile: (name) => (name === fileName ? source : undefined) });
  const checker = ts.createProgram({ rootNames: [fileName], options: { noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve }, host }).getTypeChecker();
  const found = new Map(), seen = new Set();
  const flag = (node, text) => {
    const shown = text.replace(/\s+/g, ' ').trim();
    if (/\p{L}{2,}/u.test(shown) && !keys.has(text)) found.set(node.pos, { line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text: shown });
  };
  const returns = (body) => {
    if (!ts.isBlock(body)) return reach(body);
    const visit = (node) => { if (ts.isReturnStatement(node)) reach(node.expression); else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit); };
    ts.forEachChild(body, visit);
  };
  const follow = (symbol) => {
    for (const declaration of symbol?.declarations ?? []) {
      if (seen.has(declaration)) continue;
      seen.add(declaration);
      if (ts.isVariableDeclaration(declaration)) reach(declaration.initializer);
      else if (ts.isBindingElement(declaration)) { reach(declaration.initializer); let root = declaration.parent; while (root && !ts.isVariableDeclaration(root)) root = root.parent; if (root) reach(root.initializer); }
      else if (ts.isFunctionDeclaration(declaration) && declaration.body) returns(declaration.body);
    }
  };
  function reach(node) {
    if (!node) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return flag(node, node.text);
    if (ts.isTemplateExpression(node)) { flag(node.head, node.head.text); for (const span of node.templateSpans) { flag(span.literal, span.literal.text); reach(span.expression); } return; }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return reach(node.expression);
    if (ts.isConditionalExpression(node)) { reach(node.whenTrue); reach(node.whenFalse); return; }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind, kinds = ts.SyntaxKind;
      if (operator === kinds.AmpersandAmpersandToken || operator === kinds.CommaToken) reach(node.right);
      else if (operator === kinds.BarBarToken || operator === kinds.QuestionQuestionToken || operator === kinds.PlusToken) { reach(node.left); reach(node.right); }
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression, [first, second] = node.arguments;
      if (ts.isIdentifier(callee)) {
        if (callee.text === 't') {
          if (second && ts.isObjectLiteralExpression(second)) for (const property of second.properties) {
            if (ts.isPropertyAssignment(property)) reach(property.initializer);
            else if (ts.isShorthandPropertyAssignment(property)) follow(checker.getShorthandAssignmentValueSymbol(property));
          }
          return;
        }
        if (callee.text === 'String' || callee.text === 'textOf') return reach(first);
        return follow(checker.getSymbolAtLocation(callee));
      }
      if (!ts.isPropertyAccessExpression(callee)) return;
      const method = callee.name.text;
      if (method === 'map' || method === 'flatMap') return reach(first);
      if (RECEIVER_TEXT.has(method)) reach(callee.expression);
      if (method === 'join' || method === 'concat' || method === 'padStart' || method === 'padEnd') node.arguments.forEach(reach);
      if (method === 'replace' || method === 'replaceAll') reach(second);
      return;
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return returns(node.body);
    if (ts.isArrayLiteralExpression(node)) return node.elements.forEach(reach);
    if (ts.isIdentifier(node)) return follow(checker.getSymbolAtLocation(node));
  }
  const visit = (node) => {
    if (ts.isJsxText(node)) flag(node, node.text);
    else if (ts.isJsxExpression(node) && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) reach(node.expression);
    else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(file);
      if (TEXT_ATTRIBUTES.has(name) || TEXT_PROPS.test(name)) {
        if (node.initializer && ts.isStringLiteral(node.initializer)) flag(node.initializer, node.initializer.text);
        else if (node.initializer && ts.isJsxExpression(node.initializer)) reach(node.initializer.expression);
      }
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression, name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
      if (name !== undefined && Object.hasOwn(TEXT_SINKS, name)) reach(node.arguments[TEXT_SINKS[name]]);
    } else if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && TEXT_PROPERTIES.has(node.name.text)) reach(node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...found.values()].sort((a, b) => a.line - b.line);
}
const SCANNED = ['WorkspacePanels', 'PatternTabs', 'FitPatterns', 'AvatarChoiceDialog', 'ModelInspectorPanel', 'PatternEditor2D', 'Viewport3D',
  'PatternImportModal', 'PiecePlacementControls', 'DownloadModelModal', 'DrapeBatchDialog'];
/** The texts that stay as written on purpose, as [component, text, why]. */
const ENGLISH_ON_PURPOSE = [
  ['WorkspacePanels', 'cm', 'a unit symbol after a number'],
  ['WorkspacePanels', 'mm', 'a unit symbol after a number'],
  ['WorkspacePanels', '−5 mm', 'a signed length: a number and its unit'],
  ['WorkspacePanels', '+5 mm', 'a signed length: a number and its unit'],
  ['PatternEditor2D', 'mm', 'the unit of the pattern table\'s scale bar'],
  ['Viewport3D', 'cm', 'the unit of an ease value'],
  ['PatternImportModal', 'PDF · SVG · VAL · SM2D · VIT · SMIS · VST · SMMS', 'the file formats the importer reads'],
  ['PatternImportModal', 'mm', 'a unit symbol after a length field'],
  ['PatternImportModal', 'cm', 'the unit column of the measurement table'],
  ...['dresser', 'current', 'subdiv-1', 'subdiv-2', 'motion', '.glb', '.mp4', '_static_'].map((text) => ['DownloadModelModal', text, 'part of the export file name, which stays English']),
  ...['512 px', '1024 px', '2048 px'].map((text) => ['DownloadModelModal', text, 'a texture size in pixels']),
];

// NEW (i18n, M2/M3, AC-2): a drawn piece's default name is stored (the project, its autosave and SVG), so it stays English
// on every page. App's own expression for it is evaluated with Spanish loaded.
test('a drawn piece\'s stored default name stays English on /es/', async () => {
  const fileName = 'src/App.tsx', file = ts.createSourceFile(fileName, readFileSync(new URL(`../${fileName}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'validatePiece' && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
      for (const item of node.arguments[0].properties) if (ts.isPropertyAssignment(item) && item.name.getText(file) === 'name' && item.initializer.getText(file).includes('project.pieces.length')) names.push(item.initializer.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.equal(names.length, 1, 'App numbers one new piece by the pattern\'s piece count: the drawn one');
  await onPage('es', () => loadMessages());
  assert.equal(await onPage('es', () => new Function('project', 't', `return ${names[0]};`)({ pieces: [{}, {}] }, t)), 'Drafted piece 3');
  assert.ok(!readFileSync(new URL('../src/i18n/messages/en.ts', import.meta.url), 'utf8').includes("'shell.draftedPiece'"), 'no catalog message names a drawn piece');
});

test('the completeness scan flags a word in a JSX child, a text attribute, a canvas text and a label property, not a catalog key', () => {
  const fixture = `export function Fixture({ a, n, ctx }) {
  const tools = [{ label: 'Orbit' }];
  ctx.fillText(\`\${n} closed\`, 0, 0);
  return <div><button title="Undo">{a ? 'Pause' : 'Resume'}</button><span>{t('viewport.pause')}</span><span>{tools.length} mm</span></div>;
}`;
  const keys = new Set(Object.keys(catalogs.en));
  assert.deepEqual(pageTexts('fixture.tsx', fixture, keys).map(({ text }) => text).sort(), ['Orbit', 'Pause', 'Resume', 'Undo', 'closed', 'mm']);
  assert.deepEqual(pageTexts('key.tsx', 'export const Key = () => <span>{t(\'viewport.pause\')}</span>;', keys), [], 'a key given to t() is not text');
});

test('no English text reaches the page from the tabs, the fitting room and the dialogs, except the texts listed on purpose', () => {
  const keys = new Set(Object.keys(catalogs.en)), used = new Set(), flagged = [];
  for (const name of SCANNED) {
    const fileName = `src/components/${name}.tsx`;
    for (const { line, text } of pageTexts(fileName, readFileSync(new URL(`../${fileName}`, import.meta.url), 'utf8'), keys)) {
      const entry = ENGLISH_ON_PURPOSE.find(([component, allowed]) => component === name && allowed === text);
      if (entry) used.add(entry); else flagged.push(`${name}:${line} ${JSON.stringify(text)}`);
    }
  }
  assert.deepEqual(flagged, [], 'every flagged text is a catalog message or listed on purpose');
  assert.deepEqual(ENGLISH_ON_PURPOSE.filter((entry) => !used.has(entry)).map(([component, text]) => `${component} ${text}`), [], 'every listed text is still in its component');
});
