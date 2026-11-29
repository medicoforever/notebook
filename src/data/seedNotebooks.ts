import type { Notebook, Source } from '../types/notebook';
import { countWords, segmentSourceText } from '../utils/sourceChunking';
import { DEFAULT_ARCHIVE_NOTEBOOK_ID } from './archiveStores';

export function createSourceRecord(params: {
  id?: string;
  title: string;
  type: Source['type'];
  content: string;
  url?: string;
  fileName?: string;
  customInstructions?: string;
  maxPassageChars?: number;
}): Source {
  const cleaned = params.content.trim();
  const passages = segmentSourceText(cleaned, params.maxPassageChars);
  return {
    id: params.id ?? `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: params.title.trim() || 'Untitled source',
    type: params.type,
    content: cleaned,
    passages,
    url: params.url,
    fileName: params.fileName,
    customInstructions: params.customInstructions?.trim() ?? '',
    selected: true,
    wordCount: countWords(cleaned),
    addedAt: new Date().toISOString(),
  };
}

export function createBlankNotebook(title = 'Untitled notebook'): Notebook {
  const now = new Date().toISOString();
  return {
    id: `nb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    summary: '',
    suggestedQuestions: [],
    sources: [],
    messages: [],
    customInstructions: {
      goalPreset: 'default',
      customText: '',
      responseLength: 'default',
    },
    archiveMode: {
      enabled: false,
      modalityFilter: 'auto',
    },
    createdAt: now,
    updatedAt: now,
  };
}

const SAMPLE_SOURCE_1_TEXT = `Apollo Retrieval Service — Production SLA & Cache Policy (Revision 4.2)

1. Latency Targets and Timeout Thresholds
The Apollo Retrieval Service guarantees a p95 end-to-end query latency of 140 milliseconds and a p99 latency of 260 milliseconds for single-region reads. Requests exceeding 1,500 milliseconds are terminated at the edge gateway with HTTP 504 and logged under the "gateway_timeout" bucket.

2. Cache Invalidation Rules
Source document chunks are cached in Regional Redis Clusters with a strict TTL of 18 minutes (1,080 seconds). Whenever an editor updates a source document or toggles its visibility flag, the ingest worker emits a "source.mutated" event on Kafka topic "apollo-invalidation-v2", which purges the corresponding document keys across all three availability zones within 450 milliseconds.

3. Grounding Verification Mode
Strict Grounding Mode is enabled by default for all enterprise workspaces. Under Strict Grounding Mode, any claim lacking a direct passage reference from an active source must be omitted, and if fewer than 1 active source matches the query scope, the responder must return an explicit "insufficient source evidence" statement rather than inferring from general pretraining knowledge.`;

const SAMPLE_SOURCE_2_TEXT = `Q3 Incident Postmortem — INC-2026-084 (Stale Citation Index)

Summary of Incident
On August 14, 2026, between 09:12 UTC and 09:47 UTC (total duration: 35 minutes), 6.4% of notebook queries in EU-West returned citations pointing to outdated passage offsets after bulk PDF re-indexing.

Root Cause
A deployment script inadvertently lowered the Kafka consumer batch flush interval on "apollo-invalidation-v2" while increasing the Redis TTL override in EU-West from 18 minutes to 4 hours. Because invalidation messages were queued behind a backlog of 42,000 re-index events, stale passage indices remained active for up to 24 minutes.

Remediation & Action Items
- Enforced a hard ceiling of 30 minutes on Redis TTL configuration via CI schema validation (Owner: Platform Reliability, completed August 18, 2026).
- Separated bulk re-index traffic into a dedicated Kafka topic "apollo-bulk-reindex-v2" so real-time source updates always purge within the 450ms SLA (Owner: Ingest Team, completed August 22, 2026).
- Added automated citation-offset drift assertions in canary checks before every production rollout.`;

export function createArchiveDefaultNotebook(): Notebook {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_ARCHIVE_NOTEBOOK_ID,
    title: 'Radiology Archive (archive.db)',
    summary:
      'Connected via Gemini File Search to ~1.89M de-identified clinical radiology reports from archive.db (MRI MSK/Spine/Neuro, CT, Ultrasound, X-Ray, Mammography, and Nuclear Medicine). You can also add extra PDFs or notes alongside it at any time.',
    suggestedQuestions: [
      'Draft an MRI right shoulder report with supraspinatus tear, LHBT tendinosis, AC joint arthropathy, and Attending Feedback & Teaching Points.',
      'Draft an MRI right ankle report for plantar bursitis using exact consultant terminology and phrasing.',
      'Show sample HRCT thorax phrasing and impression formatting for bilateral lower lobe ground-glass opacities.',
    ],
    sources: [],
    messages: [],
    customInstructions: {
      goalPreset: 'default',
      customText: '',
      responseLength: 'default',
    },
    archiveMode: {
      enabled: true,
      modalityFilter: 'auto',
    },
    createdAt: now,
    updatedAt: now,
  };
}

export function createSeedNotebooks(): Notebook[] {
  const now = new Date().toISOString();
  const source1 = createSourceRecord({
    id: 'src-apollo-sla',
    title: 'Apollo Retrieval Service — SLA & Cache Policy (Rev 4.2)',
    type: 'text',
    content: SAMPLE_SOURCE_1_TEXT,
    customInstructions:
      'Cite exact millisecond thresholds, TTL durations, and Kafka topic names verbatim.',
  });

  const source2 = createSourceRecord({
    id: 'src-inc-084',
    title: 'Q3 Incident Postmortem — INC-2026-084',
    type: 'text',
    content: SAMPLE_SOURCE_2_TEXT,
    customInstructions: '',
  });

  return [
    createArchiveDefaultNotebook(),
    {
      id: 'nb-sample-apollo',
      title: 'Apollo Retrieval Architecture & Postmortem',
      summary:
        'These two sources document the Apollo Retrieval Service latency SLAs, Redis cache invalidation architecture, Strict Grounding Mode rules, and the August 14, 2026 INC-2026-084 stale citation postmortem with its completed remediations.',
      suggestedQuestions: [
        'What are the exact p95, p99, and edge gateway timeout thresholds for Apollo Retrieval Service?',
        'What caused INC-2026-084 on August 14, 2026, and how long did the incident last?',
        'Which Kafka topics are used for real-time invalidation versus bulk re-indexing?',
      ],
      sources: [source1, source2],
      messages: [],
      customInstructions: {
        goalPreset: 'default',
        customText: '',
        responseLength: 'default',
      },
      createdAt: now,
      updatedAt: now,
    },
  ];
}
