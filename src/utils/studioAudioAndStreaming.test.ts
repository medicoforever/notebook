import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildThinkingConfigForModel,
  callGeminiStream,
  callGeminiStreamWithStallFallback,
  extractResponseText,
  extractResponseThoughts,
  parseWavHeaderInfo,
  pcmBase64ToWavDataUrl,
  StreamStallError,
  wrapPcm16ToWavBytes,
} from '../services/geminiClient';

test('wrapPcm16ToWavBytes writes exact 44-byte RIFF WAV header for 24kHz mono 16-bit PCM', () => {
  // 48000 bytes = 1.0 second at 24000 Hz, mono, 16-bit
  const pcm = new Uint8Array(48000);
  pcm[0] = 0x12;
  pcm[1] = 0x34;

  const wav = wrapPcm16ToWavBytes(pcm, 24000, 1, 16);
  assert.equal(wav.byteLength, 44 + 48000);

  const info = parseWavHeaderInfo(wav);
  assert.equal(info.isValidWav, true);
  assert.equal(info.sampleRate, 24000);
  assert.equal(info.numChannels, 1);
  assert.equal(info.bitsPerSample, 16);
  assert.equal(info.dataByteLength, 48000);
  assert.equal(info.durationSec, 1);

  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(4, true), 36 + 48000);
  assert.equal(view.getUint32(28, true), 48000); // byteRate
  assert.equal(view.getUint16(32, true), 2); // blockAlign
  assert.equal(wav[44], 0x12);
  assert.equal(wav[45], 0x34);
});

test('pcmBase64ToWavDataUrl wraps audio/L16 PCM and passes through audio/wav', () => {
  const pcm = new Uint8Array(24000 * 2); // 1 second mono 16-bit
  const pcmB64 = Buffer.from(pcm).toString('base64');

  const wrapped = pcmBase64ToWavDataUrl(pcmB64, 'audio/L16;codec=pcm;rate=24000');
  assert.ok(wrapped.dataUrl.startsWith('data:audio/wav;base64,'));
  assert.equal(wrapped.durationSec, 1);

  const decodedWav = new Uint8Array(
    Buffer.from(wrapped.dataUrl.replace('data:audio/wav;base64,', ''), 'base64')
  );
  assert.equal(parseWavHeaderInfo(decodedWav).isValidWav, true);

  // Already-wrapped audio/wav should not be double-wrapped
  const passthroughB64 = Buffer.from(decodedWav).toString('base64');
  const passthrough = pcmBase64ToWavDataUrl(passthroughB64, 'audio/wav');
  assert.equal(passthrough.dataUrl, `data:audio/wav;base64,${passthroughB64}`);
  assert.equal(passthrough.durationSec, 1);
});

test('buildThinkingConfigForModel prevents MINIMAL on gemini-4-hydrogen and sets includeThoughts cleanly', () => {
  const hMinimal = buildThinkingConfigForModel('gemini-4-hydrogen', 'minimal');
  assert.deepEqual(hMinimal, { thinkingLevel: 'LOW', includeThoughts: true });

  const hMedium = buildThinkingConfigForModel('gemini-4-hydrogen', 'medium');
  assert.deepEqual(hMedium, { thinkingLevel: 'MEDIUM', includeThoughts: true });

  const fastFs = buildThinkingConfigForModel('gemini-2.5-flash', 'minimal', false);
  assert.deepEqual(fastFs, { thinkingBudget: 0, includeThoughts: false });

  const roboticsLow = buildThinkingConfigForModel('gemini-robotics-er-2-preview', 'low');
  assert.deepEqual(roboticsLow, { thinkingLevel: 'LOW', includeThoughts: true });
});

test('callGeminiStream separates part.thought === true deltas from visible answer text', async () => {
  const origFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  const sseLines = [
    `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ thought: true, text: 'Inspecting ACL ' }] } }],
    })}\n\n`,
    `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ thought: true, text: 'and meniscus.' }] } }],
    })}\n\n`,
    `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'Complete ' }] } }],
    })}\n\n`,
    `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'ACL tear.' }] } }],
    })}\n\n`,
    'data: [DONE]\n\n',
  ];

  globalThis.fetch = (async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of sseLines) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  }) as typeof fetch;

  try {
    const thoughtUpdates: string[] = [];
    const textUpdates: string[] = [];
    const res = await callGeminiStream(
      'AIzaFakeKeyForTest12345',
      'gemini-robotics-er-2-preview',
      { contents: [] },
      (t) => textUpdates.push(t),
      undefined,
      (th) => thoughtUpdates.push(th),
      5000
    );

    assert.deepEqual(thoughtUpdates, ['Inspecting ACL ', 'Inspecting ACL and meniscus.']);
    assert.deepEqual(textUpdates, ['Complete ', 'Complete ACL tear.']);
    assert.equal(extractResponseThoughts(res), 'Inspecting ACL and meniscus.');
    assert.equal(extractResponseText(res), 'Complete ACL tear.');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('callGeminiStreamWithStallFallback aborts stalled SSE stream and falls back once to :generateContent', async () => {
  const origFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requestedUrls.push(url);

    if (url.includes(':streamGenerateContent')) {
      // Stream that never emits any chunk (simulates hung SSE connection)
      const hangingStream = new ReadableStream<Uint8Array>({
        start() {
          // Intentionally never enqueue or close
        },
      });
      return new Response(hangingStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }

    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Fallback non-stream answer' }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const json = await callGeminiStreamWithStallFallback({
      apiKey: 'AIzaFakeKeyForTest12345',
      model: 'gemini-4-hydrogen',
      body: { contents: [] },
      stallTimeoutMs: 40,
    });

    assert.equal(requestedUrls.length, 2);
    assert.ok(requestedUrls[0].includes(':streamGenerateContent'));
    assert.ok(requestedUrls[1].includes(':generateContent'));
    assert.equal(extractResponseText(json), 'Fallback non-stream answer');

    // Also verify raw callGeminiStream throws StreamStallError directly on stall
    await assert.rejects(
      () =>
        callGeminiStream(
          'AIzaFakeKeyForTest12345',
          'gemini-4-hydrogen',
          { contents: [] },
          undefined,
          undefined,
          undefined,
          30
        ),
      (err: unknown) => err instanceof StreamStallError
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
