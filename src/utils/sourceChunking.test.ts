import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords, findQuoteRange, segmentSourceText } from './sourceChunking';
import { validatePublicHttpUrl } from './urlValidation';

test('segmentSourceText splits blank-line separated paragraphs into P1..Pn', () => {
  const passages = segmentSourceText('First paragraph.\n\nSecond paragraph.\n\n\nThird paragraph.');
  assert.equal(passages.length, 3);
  assert.equal(passages[0].id, 'P1');
  assert.equal(passages[0].text, 'First paragraph.');
  assert.equal(passages[2].id, 'P3');
  assert.equal(passages[2].text, 'Third paragraph.');
});

test('segmentSourceText splits overly long paragraphs along sentence boundaries', () => {
  const longSentence = 'This is a detailed sentence about source grounding in notebooks. ';
  const bigParagraph = longSentence.repeat(25);
  const passages = segmentSourceText(bigParagraph);
  assert.ok(passages.length >= 2);
  for (const p of passages) {
    assert.ok(p.text.length <= 950);
  }
});

test('countWords handles empty and multi-space strings', () => {
  assert.equal(countWords('   '), 0);
  assert.equal(countWords('Exact   answers\nfrom\tsources.'), 4);
});

test('findQuoteRange matches exact, case-insensitive, and whitespace-normalized quotes', () => {
  const passage = 'The retention window is strictly   30 days for cold snapshots.';
  const exact = findQuoteRange(passage, '30 days');
  assert.deepEqual(exact, { start: 35, end: 42 });

  const caseInsensitive = findQuoteRange(passage, 'COLD SNAPSHOTS');
  assert.ok(caseInsensitive);
  assert.equal(passage.slice(caseInsensitive.start, caseInsensitive.end), 'cold snapshots');

  const normWhitespace = findQuoteRange(passage, 'strictly 30 days');
  assert.ok(normWhitespace);
  assert.equal(
    passage.slice(normWhitespace.start, normWhitespace.end),
    'strictly   30 days'
  );
});

test('validatePublicHttpUrl accepts public URLs and rejects private/SSRF targets', () => {
  const good = validatePublicHttpUrl('https://ai.google.dev/gemini-api/docs');
  assert.equal(good.ok, true);

  const bareDomain = validatePublicHttpUrl('example.com/guide');
  assert.equal(bareDomain.ok, true);

  assert.equal(validatePublicHttpUrl('http://localhost:3000').ok, false);
  assert.equal(validatePublicHttpUrl('http://127.0.0.1/admin').ok, false);
  assert.equal(validatePublicHttpUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validatePublicHttpUrl('ftp://example.com/file').ok, false);
});
