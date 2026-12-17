'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  berlinPeriodRanges,
  analyticsPeriodRange,
  featureForRequest,
  geminiTokenCounts,
  validateResult,
  validateMemoryCards,
  validateStudyList,
  validateExtractedMaterial,
  validatePodcastScript,
  mergeMaterialText,
  validateQuizResponse,
  validateQuizRoundResponse,
  validateQuizAttempt,
  mergeQuizStatistics,
  quizStatisticsAfterAttempt,
  validateClassLevel,
  validateSubject,
  validateReminderFrequency,
  validatePodcastDuration,
  validatePoll,
  buildYouTubeSearchQuery,
  buildYouTubeFallbackQuery,
  validateYouTubeSearchResults,
  learnerLevelGuidance,
  hasSimilarQuizQuestion,
  validateAssessmentResponse,
  validateAssessmentGrade,
  validateChatResponse,
  publicAssessment,
  publicSharedSet,
  verifyAssessmentSubmission,
  verifyImageSignature,
} = require('../learning-app');
const { FEATURES, STATS_FEATURES } = require('../learning-analytics');

test('Berlin daily and weekly quota boundaries follow daylight-saving time', () => {
  const ranges = berlinPeriodRanges(new Date('2026-03-29T12:00:00.000Z'));

  assert.equal(ranges.dayStart.toISOString(), '2026-03-28T23:00:00.000Z');
  assert.equal(ranges.nextDay.toISOString(), '2026-03-29T22:00:00.000Z');
  assert.equal(ranges.monday.toISOString(), '2026-03-22T23:00:00.000Z');
  assert.equal(ranges.nextWeek.toISOString(), '2026-03-29T22:00:00.000Z');
});

test('Lernapp statistics periods use Berlin calendar boundaries across daylight-saving time', () => {
  const week = analyticsPeriodRange('week', 0, new Date('2026-03-29T12:00:00.000Z'));
  assert.equal(week.startDate, '2026-03-23');
  assert.equal(week.endDate, '2026-03-29');
  assert.equal(week.startUtc, '2026-03-22 23:00:00');
  assert.equal(week.endUtc, '2026-03-29 22:00:00');

  const month = analyticsPeriodRange('month', 0, new Date('2026-03-29T12:00:00.000Z'));
  assert.equal(month.periodKey, '2026-03');
  assert.equal(month.startUtc, '2026-02-28 23:00:00');
  assert.equal(month.endUtc, '2026-03-31 22:00:00');
  const reportedWeek = analyticsPeriodRange('week', 0, new Date('2027-01-03T12:00:00.000Z'), '2026-03-23');
  assert.equal(reportedWeek.periodKey, '2026-03-23');
  assert.equal(reportedWeek.startUtc, '2026-03-22 23:00:00');
  assert.equal(reportedWeek.endUtc, '2026-03-29 22:00:00');
  const reportedMonth = analyticsPeriodRange('month', 0, new Date(), '2025-12');
  assert.equal(reportedMonth.periodKey, '2025-12');
  assert.equal(reportedMonth.startUtc, '2025-11-30 23:00:00');
  assert.equal(reportedMonth.endUtc, '2025-12-31 23:00:00');
  assert.throws(() => analyticsPeriodRange('year'), /Statistikzeitraum/);
  assert.throws(() => analyticsPeriodRange('week', 0, new Date(), '2026-03-24'), /Statistikzeitraum/);
  assert.throws(() => analyticsPeriodRange('month', 0, new Date(), '2026-13'), /Statistikzeitraum/);
});

test('Gemini usage metadata is normalized without inventing unknown token counts', () => {
  assert.deepEqual(geminiTokenCounts({
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 },
  }), { inputTokens: 120, outputTokens: 30, totalTokens: 150 });
  assert.deepEqual(geminiTokenCounts({
    usage: { input_tokens: 80, output_tokens: 20 },
  }), { inputTokens: 80, outputTokens: 20, totalTokens: 100 });
  assert.deepEqual(geminiTokenCounts({}), {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  });
});

test('Lernapp feature tracking ignores status polling and categorizes learning actions', () => {
  assert.equal(featureForRequest('POST', '/sets/42/quiz-attempt'), 'quiz');
  assert.equal(featureForRequest('POST', '/sets/42/assessment/submission'), 'assessment');
  assert.equal(featureForRequest('GET', '/sets/42/videos'), 'videos');
  assert.equal(featureForRequest('GET', '/sets/42/podcast'), null);
  assert.equal(featureForRequest('POST', '/sets'), 'sets');
  assert.equal(featureForRequest('GET', '/sets'), null);
});

test('basic features remain tracked but are excluded from the admin feature statistics', () => {
  assert.ok(FEATURES.some(({ key }) => key === 'sets'));
  assert.ok(FEATURES.some(({ key }) => key === 'memory'));
  assert.ok(STATS_FEATURES.every(({ key }) => !['sets', 'memory'].includes(key)));
});

test('class levels and subjects guide age-appropriate learning across school subjects', () => {
  assert.equal(validateClassLevel('8'), '8');
  assert.equal(validateClassLevel('unknown'), 'unknown');
  assert.throws(() => validateClassLevel('14'), /Klasse von 1 bis 13/);
  assert.equal(validateSubject('  Geschichte  '), 'Geschichte');
  assert.equal(validateSubject(''), '');
  assert.equal(validateSubject(undefined), '');
  assert.throws(() => validateSubject('a'.repeat(81)), /höchstens 80 Zeichen/);
  assert.throws(() => validateSubject('Mathe\nandere Anweisung'), /höchstens 80 Zeichen/);
  assert.equal(validateReminderFrequency(), 'none');
  assert.equal(validateReminderFrequency('daily'), 'daily');
  assert.equal(validateReminderFrequency('every_3_days'), 'every_3_days');
  assert.equal(validateReminderFrequency('weekly'), 'weekly');
  assert.throws(() => validateReminderFrequency('hourly'), /Häufigkeit für Lernerinnerungen/);
  const historyGuidance = learnerLevelGuidance('8', 'Geschichte');
  assert.match(historyGuidance, /8\. Klasse/);
  assert.match(historyGuidance, /Geschichte/);
  assert.match(historyGuidance, /Quellen- und Zusammenhangsanalyse/);
  assert.match(historyGuidance, /in jedem Fach/);
  const mathGuidance = learnerLevelGuidance('8', 'Mathematik');
  assert.match(mathGuidance, /Formeln umstellen/);
  assert.match(mathGuidance, /vorrangig das Rechnen und Anwenden/);
  assert.match(learnerLevelGuidance('unknown'), /Klassenstufe des Schülers ist nicht angegeben/);
});

test('poll questions and answer options are validated before launch', () => {
  assert.deepEqual(validatePoll('Was sollen wir üben?', ['Mathe', 'Englisch']), {
    question: 'Was sollen wir üben?',
    options: ['Mathe', 'Englisch'],
  });
  assert.throws(() => validatePoll('?', ['Ja', 'Nein']), /zwischen 3 und 240 Zeichen/);
  assert.throws(() => validatePoll('Welche Farbe?', ['Blau']), /2 bis 6 Antwortmöglichkeiten/);
  assert.throws(() => validatePoll('Welche Farbe?', ['Blau', 'blau']), /unterschiedlich/);
  assert.throws(() => validatePoll('Welche Farbe?', ['x'.repeat(101), 'Grün']), /höchstens 100 Zeichen/);
});

test('YouTube search terms come from the set summary, subject and learner level', () => {
  const query = buildYouTubeSearchQuery({
    title: 'Pflanzenzelle',
    subject: 'Biologie',
    result: {
      zusammenfassung: {
        titel: 'Aufbau der Pflanzenzelle',
        abschnitte: [{ titel: 'Chloroplasten' }],
        punkte: ['Fotosynthese und Lichtenergie'],
        begriffe: [{ begriff: 'Zellwand' }],
      },
    },
  }, '7');

  assert.match(query, /Biologie/);
  assert.match(query, /Chloroplasten/);
  assert.match(query, /Zellwand/);
  assert.match(query, /7\. Klasse/);
  assert.match(query, /Erklärvideo/);
  assert.ok(query.length <= 180);
  const longQuery = buildYouTubeSearchQuery({
    title: 'Thema',
    result: { zusammenfassung: { titel: 'x'.repeat(1000) } },
  }, '10');
  assert.match(longQuery, /10\. Klasse Erklärvideo$/);
  assert.ok(longQuery.length <= 180);

  const fallbackQuery = buildYouTubeFallbackQuery({
    title: 'Pflanzenzelle',
    subject: 'Biologie',
    result: { zusammenfassung: { titel: 'Aufbau der Pflanzenzelle' } },
  });
  assert.match(fallbackQuery, /Biologie Pflanzenzelle/);
  assert.ok(fallbackQuery.length <= 160);
});

test('YouTube search results only expose valid public video metadata', () => {
  const videos = validateYouTubeSearchResults({
    items: [{
      id: { videoId: 'abcdefghijk' },
      snippet: {
        title: 'Fotosynthese erklärt',
        channelTitle: 'Lernkanal',
        description: 'Ein Lernvideo.',
        publishedAt: '2026-01-01T00:00:00Z',
      },
    }, {
      id: { kind: 'youtube#channel', channelId: 'abcdefghijk' },
      snippet: { title: 'Kein Video', channelTitle: 'Kanal' },
    }],
  });

  assert.deepEqual(videos, [{
    id: 'abcdefghijk',
    title: 'Fotosynthese erklärt',
    channelTitle: 'Lernkanal',
    description: 'Ein Lernvideo.',
    publishedAt: '2026-01-01T00:00:00Z',
  }]);
  assert.throws(() => validateYouTubeSearchResults({}), /keine gültige Videosuche/);
});

test('quiz answer shuffling keeps the correct answer index aligned', () => {
  const result = validateResult({
    erkannter_text: 'Material',
    quiz: [{ frage: 'Frage?', antworten: ['A', 'B', 'C', 'D'], richtig: 1, erklaerung: 'Erklärung' }],
    karteikarten: [{ vorderseite: 'Vorn', rueckseite: 'Hinten' }],
    zusammenfassung: { titel: 'Titel', punkte: ['Punkt'] },
  });

  assert.equal(result.quiz[0].antworten[result.quiz[0].richtig], 'B');
  assert.deepEqual([...result.quiz[0].antworten].sort(), ['A', 'B', 'C', 'D']);
});

test('invalid quiz structures are rejected before being stored', () => {
  assert.throws(() => validateResult({
    erkannter_text: '',
    quiz: [{ frage: 'Frage?', antworten: ['A', 'B'], richtig: 0, erklaerung: '' }],
    karteikarten: [],
    zusammenfassung: { titel: 'Titel', punkte: [] },
  }), /Quizfrage ist unvollständig/);
});

test('memorization cards require complete question and answer pairs', () => {
  const cards = validateMemoryCards({
    cards: [
      { frage: 'Was ist Photosynthese?', antwort: 'Pflanzen wandeln Licht in chemische Energie um.' },
      { frage: 'Wo findet sie statt?', antwort: 'In den Chloroplasten.' },
      { frage: 'Was wird dabei aufgenommen?', antwort: 'Kohlenstoffdioxid und Wasser.' },
    ],
  });

  assert.equal(cards.length, 3);
  assert.equal(cards[0].frage, 'Was ist Photosynthese?');
  assert.throws(() => validateMemoryCards({ cards: [{ frage: 'Frage?', antwort: 'Antwort' }] }), /Anzahl Lernkarten/);
  assert.throws(() => validateMemoryCards({
    cards: [
      { frage: 'Frage 1?', antwort: 'Antwort 1' },
      { frage: 'Frage 2?', antwort: 'Antwort 2' },
      { frage: '', antwort: 'Antwort 3' },
    ],
  }), /gültige Frage und Antwort/);
});

test('study lists validate subject terms and formulas independently', () => {
  const list = validateStudyList({
    fachbegriffe: [{ begriff: 'Photosynthese', erklaerung: 'Umwandlung von Lichtenergie in chemische Energie.' }],
    formeln: [{ name: 'Kraft', formel: 'F = m · a', bedeutung: 'Kraft ist Masse mal Beschleunigung.' }],
  });

  assert.equal(list.fachbegriffe[0].begriff, 'Photosynthese');
  assert.equal(list.formeln[0].formel, 'F = m · a');
  assert.deepEqual(validateStudyList({ fachbegriffe: [], formeln: [] }), {
    fachbegriffe: [],
    formeln: [],
  });
  assert.throws(() => validateStudyList({
    fachbegriffe: [{ begriff: 'Begriff', erklaerung: 'Erklärung' }],
    formeln: [{ name: '', formel: 'F = m · a', bedeutung: 'Bedeutung' }],
  }), /Formel in der Lernliste/);
});

test('additional material is extracted completely and merged with existing study text', () => {
  const addedText = validateExtractedMaterial({
    materialtext: '  Neuer Abschnitt: Der Bundesrat wirkt an Gesetzen mit.  ',
  });

  assert.equal(addedText, 'Neuer Abschnitt: Der Bundesrat wirkt an Gesetzen mit.');
  assert.equal(
    mergeMaterialText('Bisheriger Stoff: Der Bundestag beschließt Gesetze.', addedText),
    'Bisheriger Stoff: Der Bundestag beschließt Gesetze.\n\nNeuer Abschnitt: Der Bundesrat wirkt an Gesetzen mit.'
  );
  assert.throws(() => validateExtractedMaterial({ materialtext: ' '.repeat(5) }), /keinen Lerntext/);
  assert.throws(() => validateExtractedMaterial({ materialtext: 'x'.repeat(200001) }), /200\.000 Zeichen/);
  assert.throws(() => mergeMaterialText('x'.repeat(199990), 'neuer Stoff'), /200\.000 Zeichen/);
});

test('podcast scripts require bounded German dialogue turns from the supported hosts', () => {
  const turns = Array.from({ length: 8 }, (_, index) => ({
    speaker: index % 2 === 0 ? 'Lernhost' : 'Co-Host',
    text: `Abschnitt ${index + 1}`,
  }));
  assert.equal(validatePodcastScript({ turns }).length, 8);
  assert.throws(() => validatePodcastScript({ turns: turns.slice(0, 7) }), /Podcast-Skript ist unvollständig/);
  assert.throws(() => validatePodcastScript({
    turns: turns.map((turn, index) => index === 0 ? { ...turn, speaker: 'unknown' } : turn),
  }), /Podcast-Abschnitt ist unvollständig/);
  assert.throws(() => validatePodcastScript({
    turns: turns.map((turn, index) => index === 3 ? { ...turn, speaker: 'Lernhost' } : turn),
  }), /Beiträge müssen abwechselnd gesprochen werden/);
  const longerTurns = turns.map((turn) => ({ ...turn, text: 'x'.repeat(800) }));
  assert.equal(validatePodcastScript({ turns: longerTurns }, 8000).length, 8);
  assert.throws(() => validatePodcastScript({ turns: longerTurns }, 6000), /Skript ist zu lang/);
  assert.equal(validatePodcastDuration('10'), 10);
  for (const invalidDuration of [0, 4, 20, '10.5']) {
    assert.throws(() => validatePodcastDuration(invalidDuration), /3, 5 oder 10 Minuten/);
  }
});

test('structured summary sections, process steps and terms are validated and retained', () => {
  const result = validateResult({
    erkannter_text: 'Material',
    quiz: [{ frage: 'Frage?', antworten: ['A', 'B', 'C', 'D'], richtig: 0, erklaerung: 'Erklärung' }],
    karteikarten: [{ vorderseite: 'Vorn', rueckseite: 'Hinten' }],
    auswendiglernen: {
      fachbegriffe: [{ begriff: 'Fraktion', erklaerung: 'Zusammenschluss von Abgeordneten.' }],
      formeln: [],
    },
    zusammenfassung: {
      titel: 'Politischer Entscheidungsprozess',
      untertitel: 'Vom Vorschlag zum Gesetz',
      einleitung: 'Überblick über die wichtigsten Stationen.',
      punkte: ['Der Bundestag beschließt Gesetze.'],
      abschnitte: [{ titel: 'Bundestag', text: 'Das Parlament berät Gesetze.', punkte: ['Kontrolliert die Regierung.'] }],
      ablauf: [{ titel: 'Beratung', beschreibung: 'Abgeordnete beraten den Entwurf.' }],
      begriffe: [{ begriff: 'Fraktion', erklaerung: 'Zusammenschluss von Abgeordneten.' }],
      merksatz: 'Der Bundestag beschließt Gesetze.',
      quellen: ['Grundgesetz, Artikel 77'],
    },
  });

  assert.equal(result.zusammenfassung.abschnitte[0].titel, 'Bundestag');
  assert.equal(result.zusammenfassung.ablauf[0].titel, 'Beratung');
  assert.equal(result.zusammenfassung.begriffe[0].begriff, 'Fraktion');
  assert.equal(result.zusammenfassung.merksatz, 'Der Bundestag beschließt Gesetze.');
  assert.deepEqual(result.zusammenfassung.quellen, ['Grundgesetz, Artikel 77']);
  assert.equal(result.auswendiglernen.fachbegriffe[0].begriff, 'Fraktion');
  assert.deepEqual(result.auswendiglernen.formeln, []);
  assert.throws(() => validateResult({
    erkannter_text: 'Material',
    quiz: [{ frage: 'Frage?', antworten: ['A', 'B', 'C', 'D'], richtig: 0, erklaerung: 'Erklärung' }],
    karteikarten: [],
    zusammenfassung: {
      titel: 'Titel',
      punkte: [],
      abschnitte: 'ungültig',
    },
  }), /strukturierte Zusammenfassung/);
  assert.throws(() => validateResult({
    erkannter_text: 'Material',
    quiz: [],
    karteikarten: [],
    zusammenfassung: { titel: 'Titel', punkte: [], quellen: [''] },
  }), /strukturierte Zusammenfassung/);
});

test('legacy summaries remain valid and receive empty structured sections', () => {
  const result = validateResult({
    erkannter_text: 'Material',
    quiz: [{ frage: 'Frage?', antworten: ['A', 'B', 'C', 'D'], richtig: 0, erklaerung: 'Erklärung' }],
    karteikarten: [],
    zusammenfassung: { titel: 'Alte Zusammenfassung', punkte: ['Ein Kernpunkt'] },
  });

  assert.deepEqual(result.zusammenfassung.abschnitte, []);
  assert.deepEqual(result.zusammenfassung.ablauf, []);
  assert.deepEqual(result.zusammenfassung.begriffe, []);
  assert.deepEqual(result.zusammenfassung.quellen, []);
  assert.deepEqual(result.auswendiglernen, { fachbegriffe: [], formeln: [] });
});

test('new quiz rounds require exactly eight complete questions', () => {
  const questions = Array.from({ length: 8 }, (_, index) => ({
    frage: `Frage ${index + 1}?`,
    antworten: ['A', 'B', 'C', 'D'],
    richtig: 0,
    erklaerung: 'Erklärung',
  }));

  assert.equal(validateQuizResponse({ quiz: questions }).length, 8);
  assert.throws(() => validateQuizResponse({ quiz: questions.slice(1) }), /erwartete Anzahl/);
  assert.throws(() => validateQuizResponse({ quiz: [...questions.slice(1), { ...questions[0], antworten: ['A'] }] }), /Quizfrage ist unvollständig/);
});

test('new quiz rounds exclude repeated questions and can signal that the material is exhausted', () => {
  const response = validateQuizRoundResponse({
    quiz: [
      { frage: 'Welche Aufgaben hat der Bundeskanzler?', antworten: ['A', 'B', 'C', 'D'], richtig: 0, erklaerung: 'Erklärung' },
      { frage: 'Nenne die Aufgaben des Bundeskanzlers.', antworten: ['A', 'B', 'C', 'D'], richtig: 0, erklaerung: 'Erklärung' },
      { frage: 'Wie lange dauert eine Legislaturperiode?', antworten: ['A', 'B', 'C', 'D'], richtig: 1, erklaerung: 'Erklärung' },
    ],
    fertig: false,
  }, ['Welche Aufgaben hat der Bundeskanzler?']);

  assert.deepEqual(response.quiz.map((question) => question.frage), ['Wie lange dauert eine Legislaturperiode?']);
  assert.equal(hasSimilarQuizQuestion(
    'Nenne die Aufgaben des Bundeskanzlers.',
    ['Welche Aufgaben hat der Bundeskanzler?']
  ), true);
  assert.deepEqual(validateQuizRoundResponse({ quiz: [], fertig: true }, ['Frage?']), {
    quiz: [],
    fertig: true,
  });
  assert.throws(() => validateQuizRoundResponse({ quiz: [], fertig: false }, []), /unvollständig/);
});

test('completed quiz rounds validate and accumulate preparation statistics', () => {
  const questions = Array.from({ length: 8 }, (_, index) => ({
    frage: `Frage ${index + 1}`,
    antworten: ['A', 'B', 'C', 'D'],
    richtig: index < 6 ? 1 : 0,
  }));
  const attempt = validateQuizAttempt({
    roundId: '4a023d60-ea3a-41c5-8924-3c36a161ea54',
    answers: [1, 1, 1, 1, 1, 1, 2, 3],
    questionTexts: questions.map((question) => question.frage),
  }, questions);

  assert.deepEqual(attempt, { correct: 6, total: 8 });
  assert.deepEqual(mergeQuizStatistics(undefined, attempt), {
    correct: 6,
    total: 8,
    rounds: 1,
  });

  test('retrying a saved quiz round does not count it twice', () => {
    const savedStatistics = { correct: 5, total: 8, rounds: 2 };
    const repeatedAttempt = { correct: 3, total: 4 };

    assert.deepEqual(quizStatisticsAfterAttempt(savedStatistics, repeatedAttempt, true), savedStatistics);
    assert.deepEqual(quizStatisticsAfterAttempt(savedStatistics, repeatedAttempt, false), {
      correct: 8,
      total: 12,
      rounds: 3,
    });
  });
  assert.deepEqual(mergeQuizStatistics(
    { correct: 6, total: 8, rounds: 1 },
    { correct: 3, total: 4 }
  ), { correct: 9, total: 12, rounds: 2 });
  assert.throws(() => validateQuizAttempt({
    roundId: '4a023d60-ea3a-41c5-8924-3c36a161ea54',
    answers: [0],
    questionTexts: ['Frage 1'],
  }, questions), /Quiz-Ergebnis ist ungültig/);
  assert.throws(() => validateQuizAttempt({
    roundId: '4a023d60-ea3a-41c5-8924-3c36a161ea54',
    answers: [4, 1, 1, 1, 1, 1, 2, 3],
    questionTexts: questions.map((question) => question.frage),
  }, questions), /Quiz-Ergebnis ist ungültig/);
  assert.throws(() => validateQuizAttempt({
    roundId: '4a023d60-ea3a-41c5-8924-3c36a161ea54',
    answers: [1, 1, 1, 1, 1, 1, 2, 3],
    questionTexts: ['Andere Frage', ...questions.slice(1).map((question) => question.frage)],
  }, questions), /Quiz-Ergebnis ist ungültig/);
  assert.throws(() => validateQuizAttempt({
    roundId: 'not-a-uuid',
    answers: [1, 1, 1, 1, 1, 1, 2, 3],
    questionTexts: questions.map((question) => question.frage),
  }, questions), /Quiz-Ergebnis ist ungültig/);
  assert.throws(() => mergeQuizStatistics({ correct: 2, total: 1, rounds: 1 }, attempt), /Quiz-Statistik ist ungültig/);
});

test('upload MIME types are checked against the actual image signature', () => {
  const jpeg = { mimetype: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]) };
  const fakePng = { mimetype: 'image/png', buffer: Buffer.from('not an image') };

  assert.equal(verifyImageSignature(jpeg), true);
  assert.equal(verifyImageSignature(fakePng), false);
});

test('assessment questions require bounded answer keys and grading criteria', () => {
  const assessment = validateAssessmentResponse({
    questions: Array.from({ length: 4 }, (_, index) => ({
      question: `Aufgabe ${index + 1}`,
      expected_answer: 'Musterlösung',
      rubric: 'Fachlich richtig',
    })),
  });

  assert.equal(assessment.questions.length, 4);
  assert.equal(assessment.questions[0].answer_area, 'lines');
  assert.equal(assessment.questions[0].answer_area_lines, 4);
  assert.throws(() => validateAssessmentResponse({ questions: assessment.questions.slice(0, 3) }), /gültige Klassenarbeit/);
  assert.throws(() => validateAssessmentResponse({
    questions: Array.from({ length: 4 }, () => ({
      question: 'Aufgabe', expected_answer: '', rubric: 'Kriterium',
    })),
  }), /unvollständig/);
  assert.throws(() => validateAssessmentResponse({
    questions: Array.from({ length: 4 }, () => ({
      question: 'Aufgabe', expected_answer: 'Lösung', rubric: 'Kriterium',
      answer_area: 'unknown', answer_area_lines: 8,
    })),
  }), /Antwortbereich.*ungültig/);
  assert.throws(() => validateAssessmentResponse({
    questions: Array.from({ length: 4 }, () => ({
      question: 'Aufgabe', expected_answer: 'Lösung', rubric: 'Kriterium',
      answer_area: 'calculation', answer_area_lines: 17,
    })),
  }), /Antwortbereich.*ungültig/);
  const mathAssessment = validateAssessmentResponse({
    questions: Array.from({ length: 4 }, (_, index) => ({
      question: `Rechne ${index + 1} × 2.`,
      expected_answer: '4',
      rubric: 'Rechenweg',
      answer_area: 'calculation',
      answer_area_lines: 8,
    })),
  });
  assert.equal(mathAssessment.questions[0].answer_area, 'calculation');
  assert.equal(mathAssessment.questions[0].answer_area_lines, 8);
});

test('student-facing assessment data never contains the answer key', () => {
  const response = publicAssessment({
    questions: [{
      question: 'Was ist die Photosynthese?',
      expected_answer: 'Umwandlung von Licht in chemische Energie.',
      rubric: 'Erklärt Licht und Energie.',
    }],
  });

  assert.deepEqual(response, {
    questions: [{
      question: 'Was ist die Photosynthese?',
      answer_area: 'lines',
      answer_area_lines: 4,
    }],
  });
  assert.equal(JSON.stringify(response).includes('expected_answer'), false);
});

test('assessment grading and chat responses reject malformed AI output', () => {
  assert.deepEqual(validateAssessmentGrade({
    score: 82.4,
    summary: 'Gut gemacht.',
    feedback: [{ question: 'Aufgabe', comment: 'Richtig', correct_answer: 'Lösung' }],
  }), {
    score: 82,
    summary: 'Gut gemacht.',
    feedback: [{ question: 'Aufgabe', comment: 'Richtig', correct_answer: 'Lösung' }],
  });
  assert.throws(() => validateAssessmentGrade({ score: 120, summary: 'Text', feedback: [] }), /unvollständig/);
  assert.deepEqual(validateChatResponse({ reply: 'Ein hilfreicher Hinweis.' }), { reply: 'Ein hilfreicher Hinweis.' });
  assert.throws(() => validateChatResponse({ reply: '' }), /unvollständig/);

  const currentResult = {
    erkannter_text: 'Material',
    quiz: [{ frage: 'Frage?', antworten: ['A', 'B', 'C', 'D'], richtig: 0, erklaerung: 'Erklärung' }],
    karteikarten: [],
    auswendiglernen: {
      fachbegriffe: [{ begriff: 'Masse', erklaerung: 'Menge an Materie.' }],
      formeln: [{ name: 'Kraft', formel: 'F=m*a', bedeutung: 'Masse mal Beschleunigung.' }],
    },
    zusammenfassung: {
      titel: 'Bisheriger Titel',
      punkte: ['Bisheriger Punkt'],
      quellen: ['Schulbuch, Kapitel 2'],
    },
  };
  const editedSummary = validateChatResponse({
    reply: 'Ich habe die Zusammenfassung gekürzt.',
    zusammenfassung: { titel: 'Neuer Titel', punkte: ['Kürzerer Punkt'] },
  }, currentResult).zusammenfassung;
  assert.equal(editedSummary.titel, 'Neuer Titel');
  assert.deepEqual(editedSummary.punkte, ['Kürzerer Punkt']);
  assert.deepEqual(editedSummary.quellen, ['Schulbuch, Kapitel 2']);
  const editedStudyList = validateChatResponse({
    reply: 'Ich habe die Formel wie gewünscht angepasst.',
    auswendiglernen: {
      fachbegriffe: [{ begriff: 'Masse', erklaerung: 'Menge an Materie.' }],
      formeln: [{ name: 'Kraft', formel: 'F = m · a', bedeutung: 'Masse mal Beschleunigung.' }],
    },
  }, currentResult).auswendiglernen;
  assert.equal(editedStudyList.formeln[0].formel, 'F = m · a');
  assert.equal(editedStudyList.fachbegriffe[0].begriff, 'Masse');
  assert.throws(() => validateChatResponse({
    reply: 'Geändert.',
    zusammenfassung: { titel: 'Neu', punkte: [], abschnitte: 'ungültig' },
  }, currentResult), /strukturierte Zusammenfassung/);
  assert.throws(() => validateChatResponse({
    reply: 'Geändert.',
    auswendiglernen: { fachbegriffe: [], formeln: [{ name: 'Kraft', formel: '', bedeutung: 'Fehlt' }] },
  }, currentResult), /Formel in der Lernliste ist unvollständig/);
  assert.throws(() => validateChatResponse({
    reply: 'Geändert.',
    zusammenfassung: { titel: 'Neu', punkte: [] },
  }), /unerwartete Zusammenfassungsänderung/);
});

test('private share payload excludes quiz answer keys and source material', () => {
  const payload = publicSharedSet('Biologie', null, {
    zusammenfassung: { titel: 'Zellen' },
    erkannter_text: 'Interner erkannter Quelltext',
    karteikarten: [{ vorderseite: 'Frage', rueckseite: 'Antwort' }],
    auswendiglernen: { fachbegriffe: [], formeln: [] },
    quiz: [{
      frage: 'Welche Aussage passt?',
      antworten: ['A', 'B'],
      richtig: 1,
      erklaerung: 'Interne Lösungserklärung',
    }],
  });

  assert.equal(payload.set.subject, '');
  assert.deepEqual(payload.set.quiz, [{ frage: 'Welche Aussage passt?', antworten: ['A', 'B'] }]);
  assert.equal(JSON.stringify(payload).includes('Interner erkannter Quelltext'), false);
  assert.equal(JSON.stringify(payload).includes('richtig'), false);
  assert.equal(JSON.stringify(payload).includes('Interne Lösungserklärung'), false);
});

test('assessment uploads verify PDF signatures and image signatures', () => {
  assert.equal(verifyAssessmentSubmission({
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
  }), true);
  assert.equal(verifyAssessmentSubmission({
    mimetype: 'application/pdf',
    buffer: Buffer.from('not a PDF'),
  }), false);
  assert.equal(verifyAssessmentSubmission({
    mimetype: 'image/png',
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  }), true);
  assert.equal(verifyAssessmentSubmission({
    mimetype: 'image/heic',
    buffer: Buffer.from('0000ftypheic'),
  }), true);
});
