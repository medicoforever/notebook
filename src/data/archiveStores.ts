import type { ArchiveModalityFilter } from '../types/notebook';

export interface ArchiveShardStore {
  id: string;
  storeName: string;
  keyLabel: string;
  keyMask: string;
  modality: 'MRI' | 'CT' | 'US';
  region: string;
  reportCount: number;
  keywords: string[];
}

export const DEFAULT_ARCHIVE_NOTEBOOK_ID = 'nb-mri-knee';

/**
 * Permanent Gemini File Search Stores (v2 partitioned) backed by all 1,808,646 clean archive.db reports.
 * Contains ONLY public store IDs and masked key hints (zero secret keys).
 * Every shard document carries customMetadata { key: "notebook", stringValue: "<nb-id>" }
 * so each dedicated notebook retrieves strictly 100% of its own study type via metadataFilter.
 */
export const ARCHIVE_SHARD_STORES: ArchiveShardStore[] = [
  {
    id: 'k1_mri_msk_x',
    storeName: 'fileSearchStores/archivev2k1mrimskx-uk9ynxd1fnfn',
    keyLabel: 'raddoc1996',
    keyMask: 'AQ.Ab8...2vlQ',
    modality: 'MRI',
    region: 'MRI MSK, Spine, Specialty Body & X-Ray',
    reportCount: 250000,
    keywords: [
      'knee', 'ankle', 'foot', 'shoulder', 'hip', 'sacroiliac', 'wrist', 'elbow',
      'hand', 'finger', 'spine', 'cervical', 'lumbar', 'dorsal', 'pituitary',
      'orbit', 'pns', 'neck', 'mrcp', 'liver', 'pelvis', 'prostate', 'fistula',
      'cardiac', 'breast', 'x-ray', 'xray', 'xr', 'hsg', 'mcu', 'rgu', 'ivu',
    ],
  },
  {
    id: 'k2_mri_brain_mammo',
    storeName: 'fileSearchStores/archivev2k2mribrainmammo-yyhr5xyp7r6t',
    keyLabel: 'thamaraikkannanks',
    keyMask: 'AQ.Ab8...i-OQ',
    modality: 'MRI',
    region: 'MRI Brain, Stroke & Mammography',
    reportCount: 141457,
    keywords: [
      'mri brain', 'stroke', 'infarct', 'flair', 'dwi', 'swi', 'epilepsy',
      'mammogram', 'mammography', 'birads', 'breast',
    ],
  },
  {
    id: 'k3_ct_neuro_spine',
    storeName: 'fileSearchStores/archivev2k3ctneurospine-cte27u07qbia',
    keyLabel: 'ksthamaraikkannan',
    keyMask: 'AQ.Ab8...wX3A',
    modality: 'CT',
    region: 'CT Brain, PNS, Temporal Bone, Neck & Spine',
    reportCount: 235580,
    keywords: [
      'ct brain', 'ncct', 'trauma', 'pns', 'temporal bone', 'orbit', 'ct neck',
      'ct spine', 'cervical spine', 'polytrauma',
    ],
  },
  {
    id: 'k4_ct_chest_angio_kub',
    storeName: 'fileSearchStores/archivev2k4ctchestangiokub-x3if1b0h7y1p',
    keyLabel: 'gangaiyarasan96',
    keyMask: 'AQ.Ab8...irNg',
    modality: 'CT',
    region: 'CT Chest/HRCT, Coronary/Pulm/Peripheral Angio, KUB & Joints',
    reportCount: 182684,
    keywords: [
      'hrct', 'ct thorax', 'ct chest', 'coronary', 'pulmonary angio', 'ctpa',
      'ct kub', 'urogram', 'ct knee', 'extremities', 'peripheral angio', 'aortogram',
    ],
  },
  {
    id: 'k5_ct_abd_nm',
    storeName: 'fileSearchStores/archivev2k5ctabdnm-nvrwy4kfyya2',
    keyLabel: '004',
    keyMask: 'AQ.Ab8...kbng',
    modality: 'CT',
    region: 'CT Abdomen/Pelvis, Nuclear Medicine & Cathlab/DSA',
    reportCount: 155000,
    keywords: [
      'ct abdomen', 'cect abdomen', 'appendicitis', 'pancreatitis', 'dtpa',
      'dmsa', 'bone scan', 'thyroid scan', 'mpi', 'cathlab', 'dsa',
    ],
  },
  {
    id: 'k6_pet_us_spec',
    storeName: 'fileSearchStores/archivev2k6petusspec-z8eofimkrkvt',
    keyLabel: '006',
    keyMask: 'AQ.Ab8...--Cw',
    modality: 'US',
    region: 'PET-CT Oncology, USG Doppler, KUB/Transplant & Neck/Thyroid',
    reportCount: 187752,
    keywords: [
      'pet', 'fdg', 'psma', 'dotanoc', 'doppler', 'carotid', 'dvt',
      'usg kub', 'transplant kidney', 'thyroid', 'tirads', 'parotid',
    ],
  },
  {
    id: 'k7_us_obs_pelvis',
    storeName: 'fileSearchStores/archivev2k7usobspelvis-2a9e8wn5t49v',
    keyLabel: '007',
    keyMask: 'AQ.Ab8...hhFA',
    modality: 'US',
    region: 'USG Obstetrics, Female Pelvis, Scrotum & MSK/Neonatal',
    reportCount: 242820,
    keywords: [
      'obs', 'obstetric', 'nt scan', 'anomaly', 'tiffa', 'growth scan',
      'usg pelvis', 'tvs', 'follicular', 'scrotum', 'soft tissue', 'cranial',
    ],
  },
  {
    id: 'k8_us_abd_1',
    storeName: 'fileSearchStores/archivev2k8usabd1-884wndkei353',
    keyLabel: '008',
    keyMask: 'AQ.Ab8..._dqw',
    modality: 'US',
    region: 'USG Abdomen & Pelvis (Shard 1)',
    reportCount: 210000,
    keywords: ['usg abdomen', 'ultrasound abdomen', 'fatty liver', 'gallbladder'],
  },
  {
    id: 'k9_us_abd_2',
    storeName: 'fileSearchStores/archivev2k9usabd2-j7ff3no1gv2j',
    keyLabel: '002',
    keyMask: 'AQ.Ab8...ssFA',
    modality: 'US',
    region: 'USG Abdomen & Pelvis (Shard 2)',
    reportCount: 210000,
    keywords: ['usg abdomen', 'ultrasound abdomen', 'liver', 'spleen', 'pancreas'],
  },
];

/**
 * Selects the exact Archive File Search stores for a query or notebook.
 * When `explicitStoreIds` is provided (for our 40 dedicated notebooks), returns strictly those store(s).
 */
export function selectArchiveStoresForQuery(
  query: string,
  modalityFilter: ArchiveModalityFilter = 'auto',
  maxStores = 3,
  explicitStoreIds?: string[]
): ArchiveShardStore[] {
  if (explicitStoreIds && explicitStoreIds.length > 0) {
    const idSet = new Set(explicitStoreIds);
    const exact = ARCHIVE_SHARD_STORES.filter((s) => idSet.has(s.id));
    if (exact.length > 0) {
      return exact;
    }
  }

  const q = query.toLowerCase();

  let candidates: ArchiveShardStore[];
  if (modalityFilter === 'MRI') {
    candidates = ARCHIVE_SHARD_STORES.filter((s) => s.modality === 'MRI');
  } else if (modalityFilter === 'CT') {
    candidates = ARCHIVE_SHARD_STORES.filter((s) => s.modality === 'CT');
  } else if (modalityFilter === 'US') {
    candidates = ARCHIVE_SHARD_STORES.filter((s) => s.modality === 'US');
  } else {
    candidates = [...ARCHIVE_SHARD_STORES];
  }

  const wantsMri = /\b(mri|mr\b|flair|dwi|swi|pd\s*fs|t1\b|t2\b|stir|mrcp|labrum|meniscus|supraspinatus|rotator|bursitis|tendinosis)\b/i.test(q);
  const wantsCt = /\b(ct\b|hrct|ncct|cect|ct\s+scan|hounsfield|hemorrhage|haemorrhage|subdural|extradural|atelectasis)\b/i.test(q);
  const wantsUs = /\b(usg|ultrasound|sonogram|doppler|tvs|tiffa|anomaly|gestational|nt\s+scan|emt\b|echotexture|echoes)\b/i.test(q);

  if (modalityFilter === 'auto') {
    const activeMods: Array<'MRI' | 'CT' | 'US'> = [];
    if (wantsMri) activeMods.push('MRI');
    if (wantsCt) activeMods.push('CT');
    if (wantsUs) activeMods.push('US');
    if (activeMods.length > 0) {
      candidates = candidates.filter((s) => activeMods.includes(s.modality));
    }
  }

  const scored = candidates.map((store) => {
    let score = 0;
    for (const kw of store.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`\\b${escaped}`, 'i');
      if (rx.test(q)) {
        score += kw.length > 5 ? 4 : 2;
      }
    }
    if (modalityFilter === 'auto') {
      if (wantsMri && store.modality === 'MRI') score += 8;
      if (wantsCt && store.modality === 'CT') score += 8;
      if (wantsUs && store.modality === 'US') score += 8;
      if (!wantsMri && !wantsCt && !wantsUs && store.modality === 'MRI') {
        score += 1;
      }
    }
    return { store, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const positive = scored.filter((x) => x.score > 0);
  const pool = positive.length > 0 ? positive : scored.slice(0, 1);
  const limit = modalityFilter === 'ALL' ? Math.max(maxStores, 4) : maxStores;
  return pool.slice(0, limit).map((x) => x.store);
}
