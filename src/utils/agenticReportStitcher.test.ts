import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVirtualSourcesFromArchiveChunks,
  extractContinuationAnchors,
  splitArchiveChunksIntoReportSegments,
  stitchReportSegments,
} from './agenticReportStitcher';

test('splitArchiveChunksIntoReportSegments separates packed reports and detects cut boundaries', () => {
  const packedChunk = [
    'Small plantar calcaneal spur is seen.',
    'IMPRESSION:',
    '- Mild plantar fasciitis.',
    '',
    '=== ANKLE (R) (M.R.I. SCAN) ===',
    'Technique: Sagittal T1, T2 and coronal STIR.',
    'Anterior talofibular ligament shows complete tear with adjacent soft tissue edema.',
  ].join('\n');

  const segs = splitArchiveChunksIntoReportSegments([packedChunk]);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].hasHeader, false);
  assert.equal(segs[0].needsHeadContinuation, true);
  assert.equal(segs[0].hasImpression, true);

  assert.equal(segs[1].title, 'ANKLE (R) (M.R.I. SCAN)');
  assert.equal(segs[1].hasHeader, true);
  assert.equal(segs[1].hasImpression, false);
  assert.equal(segs[1].needsTailContinuation, true);
});

test('extractContinuationAnchors and stitchReportSegments reconstruct complete contiguous reports', () => {
  const cutChunk = [
    '=== ANKLE (R) (M.R.I. SCAN) ===',
    'Technique: Sagittal T1, T2 and coronal STIR imaging of the right ankle joint.',
    'Complete tear of the anterior talofibular ligament with fluid collection around lateral malleolus.',
    'Normal calcaneofibular and deltoid ligaments with preserved articular cartilage',
  ].join('\n');

  const baseSegs = splitArchiveChunksIntoReportSegments([cutChunk]);
  const anchors = extractContinuationAnchors(baseSegs, 'ATFL complete tear lateral malleolus', 3);
  assert.equal(anchors.length, 1);
  assert.ok(anchors[0].anchorPhrase.includes('ANKLE (R)'));

  const continuationChunk = [
    'Normal calcaneofibular and deltoid ligaments with preserved articular cartilage',
    'Mild tibiotalar joint effusion is noted.',
    'IMPRESSION:',
    '- Complete tear of the anterior talofibular ligament with mild joint effusion.',
  ].join('\n');

  const stitched = stitchReportSegments([cutChunk], [continuationChunk]);
  assert.equal(stitched.length, 1);
  assert.equal(stitched[0].hasHeader, true);
  assert.equal(stitched[0].hasImpression, true);
  assert.ok(stitched[0].fullText.includes('Technique: Sagittal T1, T2'));
  assert.ok(stitched[0].fullText.includes('IMPRESSION:'));
  assert.equal(
    stitched[0].fullText.match(/Normal calcaneofibular and deltoid ligaments/g)?.length,
    1
  );
});

test('buildVirtualSourcesFromArchiveChunks splits packed chunks into per-report Sources even without Agentic RAG', () => {
  const chunk1 = [
    '=== KNEE (R) MRI ===',
    'Complete tear of anterior cruciate ligament with pivot-shift marrow edema.',
    'IMPRESSION:',
    '- Complete ACL tear.',
    '',
    '=== KNEE (L) MRI ===',
    'Bucket-handle tear of medial meniscus with double PCL sign.',
    'IMPRESSION:',
    '- Medial meniscal bucket-handle tear.',
  ].join('\n');

  const duplicatePrefixChunk = [
    '=== KNEE (R) MRI ===',
    'Complete tear of anterior cruciate ligament with pivot-shift marrow edema.',
    'IMPRESSION:',
    '- Complete ACL tear.',
  ].join('\n');

  const sources = buildVirtualSourcesFromArchiveChunks({
    chunks: [chunk1, duplicatePrefixChunk],
    storeId: 'k1_mri_msk_x',
    notebookLabel: 'MRI Knee Joint',
    roundLabel: 'R1',
  });

  assert.equal(sources.length, 2);
  assert.equal(sources[0].id, 'k1_mri_msk_x_R1_rep_1');
  assert.equal(sources[0].title, 'Report: KNEE (R) MRI [MRI Knee Joint]');
  assert.ok(sources[0].content.includes('pivot-shift marrow edema'));
  assert.equal(sources[1].title, 'Report: KNEE (L) MRI [MRI Knee Joint]');

  const fallback = buildVirtualSourcesFromArchiveChunks({
    chunks: [],
    storeId: 'k1_mri_msk_x',
    notebookLabel: 'MRI Knee Joint',
    roundLabel: 'R1',
    fallbackSummaryText: 'Fallback archive summary excerpt.',
  });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].id, 'k1_mri_msk_x_R1_summary');
});

test('stitchReportSegments prepends missing header from continuation chunk and deduplicates identical reports', () => {
  const headlessBody = [
    'Complete tear of posterior horn of medial meniscus is seen.',
    'IMPRESSION:',
    '- Medial meniscal tear.',
  ].join('\n');

  const headChunk = [
    '=== KNEE (L) MRI ===',
    'Technique: Sagittal PD FS, axial T2.',
    'Complete tear of posterior horn of medial meniscus is seen.',
  ].join('\n');

  const stitched = stitchReportSegments([headlessBody], [headChunk]);
  assert.equal(stitched.length, 1);
  assert.equal(stitched[0].title, 'KNEE (L) MRI');
  assert.equal(stitched[0].hasHeader, true);
  assert.equal(stitched[0].hasImpression, true);
  assert.ok(stitched[0].fullText.includes('Technique: Sagittal PD FS'));
});
