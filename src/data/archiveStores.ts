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

export const DEFAULT_ARCHIVE_NOTEBOOK_ID = 'nb-archive-db-default';

/**
 * Permanent Gemini File Search Stores backed by scrubbed archive.db shards.
 * Contains ONLY public store IDs and masked key hints (zero secret keys).
 * Keys are matched at runtime against the user's configured keys in ApiKeyModal.
 */
export const ARCHIVE_SHARD_STORES: ArchiveShardStore[] = [
  {
    id: 'k1_mri_msk_and_specialty',
    storeName: 'fileSearchStores/archivedbmrimskspecialty-uz1zhx3j4ocj',
    keyLabel: 'raddoc1996',
    keyMask: 'AQ.Ab8...2vlQ',
    modality: 'MRI',
    region: 'MRI MSK, Spine & Specialty (PET/NM/Cathlab/DSA)',
    reportCount: 126806,
    keywords: [
      'knee', 'shoulder', 'ankle', 'hip', 'wrist', 'elbow', 'foot', 'hand',
      'spine', 'cervical', 'lumbar', 'dorsal', 'thoracic', 'msk', 'labrum',
      'supraspinatus', 'infraspinatus', 'subscapularis', 'meniscus', 'acl',
      'pcl', 'bursitis', 'plantar', 'achilles', 'rotator', 'tendon', 'marrow',
      'acromion', 'biceps', 'lhbt', 'ighl', 'pet', 'nm', 'cathlab', 'dsa',
    ],
  },
  {
    id: 'k2_mri_neuro_body_xray',
    storeName: 'fileSearchStores/archivedbmrineuroxray-l58y4rzwrvgf',
    keyLabel: 'thamaraikkannanks',
    keyMask: 'AQ.Ab8...i-OQ',
    modality: 'MRI',
    region: 'MRI Brain, Neuro, Body, MRCP & X-Ray',
    reportCount: 194265,
    keywords: [
      'brain', 'neuro', 'stroke', 'infarct', 'flair', 'dwi', 'swi', 'mra',
      'pituitary', 'orbit', 'iac', 'pns', 'mrcp', 'biliary', 'liver',
      'pelvis', 'prostate', 'uterus', 'rectum', 'fistula', 'x-ray', 'xray',
      'chest x', 'cardiomegaly', 'hydrocephalus', 'ventricle', 'thalamus',
    ],
  },
  {
    id: 'k3_ct_neuro_spine',
    storeName: 'fileSearchStores/archivedbctneurospine-z2pdnajzcdu9',
    keyLabel: 'ksthamaraikkannan',
    keyMask: 'AQ.Ab8...wX3A',
    modality: 'CT',
    region: 'CT Brain, Trauma, Head, Neck & Spine',
    reportCount: 235262,
    keywords: [
      'ct brain', 'ncct', 'cect', 'rta', 'trauma', 'haemorrhage', 'hemorrhage',
      'subdural', 'extradural', 'sah', 'midline shift', 'pns', 'sinus',
      'temporal bone', 'neck', 'ct spine', 'cervical spine', 'orbit', 'fracture',
    ],
  },
  {
    id: 'k4_ct_chest_mammo',
    storeName: 'fileSearchStores/archivedbctchestmammo-ydi76umi5hap',
    keyLabel: 'gangaiyarasan96',
    keyMask: 'AQ.Ab8...irNg',
    modality: 'CT',
    region: 'CT Chest, HRCT & Mammography',
    reportCount: 176025,
    keywords: [
      'hrct', 'ct chest', 'ct thorax', 'lungs', 'pleura', 'bronchi',
      'ground glass', 'consolidation', 'atelectasis', 'emphysema', 'nodule',
      'mediastin', 'pulmonary', 'mammo', 'mammography', 'birads', 'breast',
    ],
  },
  {
    id: 'k5_ct_abd_1',
    storeName: 'fileSearchStores/archivedbctabd1-e97tbfg80qtl',
    keyLabel: '004',
    keyMask: 'AQ.Ab8...kbng',
    modality: 'CT',
    region: 'CT Abdomen, KUB & Angiography (Part 1)',
    reportCount: 139109,
    keywords: [
      'ct abdomen', 'ct abd', 'kub', 'calculus', 'hydronephrosis', 'appendix',
      'appendicitis', 'pancreas', 'pancreatitis', 'bowel', 'mesenteric',
      'aorta', 'ct angio', 'hepat', 'spleen', 'kidney', 'renal', 'ureter',
    ],
  },
  {
    id: 'k6_ct_abd_2_us_doppler',
    storeName: 'fileSearchStores/archivedbct2usdoppler-q61uerokdk6v',
    keyLabel: '006',
    keyMask: 'AQ.Ab8...--Cw',
    modality: 'US',
    region: 'US Doppler, Neck, Thyroid, Breast & CT Abd Part 2',
    reportCount: 265773,
    keywords: [
      'doppler', 'carotid', 'dvt', 'venous', 'arterial', 'thyroid', 'tirads',
      'parotid', 'submandibular', 'scrotum', 'testis', 'breast usg', 'neck node',
      'ct abd', 'small parts', 'varicocele', 'soft tissue',
    ],
  },
  {
    id: 'k7_us_pelvis_obs',
    storeName: 'fileSearchStores/archivedbuspelvisobs-i4vlhk0eptpr',
    keyLabel: '007',
    keyMask: 'AQ.Ab8...hhFA',
    modality: 'US',
    region: 'US Pelvis, Obstetrics & Gynaecology',
    reportCount: 285000,
    keywords: [
      'pelvis', 'tvs', 'uterus', 'ovary', 'ovarian', 'endometrium', 'emt',
      'obs', 'obstetric', 'pregnancy', 'fetal', 'foetal', 'tiffa', 'anomaly',
      'nt scan', 'placenta', 'gestational', 'fibroid', 'adenomyosis', 'pcos',
    ],
  },
  {
    id: 'k8_us_abd_1',
    storeName: 'fileSearchStores/archivedbusabd1-qxida5q3eksh',
    keyLabel: '008',
    keyMask: 'AQ.Ab8..._dqw',
    modality: 'US',
    region: 'US Abdomen & KUB (Part 1)',
    reportCount: 193205,
    keywords: [
      'usg abdomen', 'ultrasound abdomen', 'fatty liver', 'cholelithiasis',
      'gallbladder', 'cbd', 'kidney', 'renal', 'kub', 'prostate', 'ascites',
      'splenomegaly', 'hepatomegaly', 'echotexture',
    ],
  },
  {
    id: 'k9_us_abd_2',
    storeName: 'fileSearchStores/archivedbusabd2-1o8j556m14w3',
    keyLabel: '002',
    keyMask: 'AQ.Ab8...ssFA',
    modality: 'US',
    region: 'US Abdomen & KUB (Part 2)',
    reportCount: 193203,
    keywords: [
      'usg', 'ultrasound', 'abdomen', 'liver', 'kidney', 'bladder', 'kub',
      'gallbladder', 'spleen', 'pancreas', 'pelvis',
    ],
  },
];

/**
 * Selects the best Archive File Search stores for a query and modality filter.
 */
export function selectArchiveStoresForQuery(
  query: string,
  modalityFilter: ArchiveModalityFilter = 'auto',
  maxStores = 3
): ArchiveShardStore[] {
  const q = query.toLowerCase();

  let candidates: ArchiveShardStore[];
  if (modalityFilter === 'MRI') {
    candidates = ARCHIVE_SHARD_STORES.filter((s) => s.modality === 'MRI');
  } else if (modalityFilter === 'CT') {
    candidates = ARCHIVE_SHARD_STORES.filter(
      (s) => s.modality === 'CT' || s.id === 'k6_ct_abd_2_us_doppler'
    );
  } else if (modalityFilter === 'US') {
    candidates = ARCHIVE_SHARD_STORES.filter((s) => s.modality === 'US');
  } else {
    candidates = [...ARCHIVE_SHARD_STORES];
  }

  // Modality intent hints in Auto mode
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
