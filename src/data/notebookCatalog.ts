import type { ArchiveModeConfig, CustomInstructionsConfig, Notebook, Source } from '../types/notebook';

export type NotebookCategory = 'MRI' | 'CT' | 'US' | 'X-Ray' | 'Other';

export interface BuiltinNotebookMeta {
  id: string;
  title: string;
  category: NotebookCategory;
  summary: string;
  suggestedQuestions: string[];
  sourceCount: number;
  reportCount: number;
  charCount: number;
  defaultArchiveMode: ArchiveModeConfig;
  defaultCustomInstructions: CustomInstructionsConfig;
}

export const LOCKED_CUSTOM_INSTRUCTIONS: CustomInstructionsConfig = {
  goalPreset: 'default',
  customText: '',
  responseLength: 'longer',
};

export const BUILTIN_NOTEBOOK_CATALOG: BuiltinNotebookMeta[] = [
  {
    "id": "nb-mri-knee",
    "title": "MRI Knee Joint",
    "category": "MRI",
    "summary": "All 4,780 MRI Knee reports from archive.db (menisci, ACL/PCL/collaterals, patellofemoral cartilage, Baker cyst, marrow injuries).",
    "suggestedQuestions": [
      "right knee - ACL complete tear with medial meniscus posterior horn bucket-handle tear"
    ],
    "sourceCount": 1,
    "reportCount": 4780,
    "charCount": 9091805,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-knee\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-ankle",
    "title": "MRI Ankle Joint",
    "category": "MRI",
    "summary": "All 722 MRI Ankle reports from archive.db (plantar bursitis/fasciitis, ATFL/CFL tears, tibialis posterior & Achilles, sinus tarsi, osteochondral lesions).",
    "suggestedQuestions": [
      "mri right ankle - plantar bursitis"
    ],
    "sourceCount": 1,
    "reportCount": 722,
    "charCount": 1253621,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-ankle\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-foot",
    "title": "MRI Foot",
    "category": "MRI",
    "summary": "All 1,055 MRI Foot reports from archive.db (diabetic foot/osteomyelitis, Charcot, Lisfranc, Morton neuroma, plantar fascia, stress fractures).",
    "suggestedQuestions": [
      "mri left foot - diabetic neuropathic changes with talonavicular subluxation and marrow edema"
    ],
    "sourceCount": 1,
    "reportCount": 1055,
    "charCount": 2049994,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-foot\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-shoulder",
    "title": "MRI Shoulder Joint",
    "category": "MRI",
    "summary": "All 2,572 MRI Shoulder reports from archive.db (rotator cuff, subscapularis, LHBT, labrum/Bankart/Hill-Sachs, AC joint, adhesive capsulitis).",
    "suggestedQuestions": [
      "Electric shock today morning, increased signal changes in PD involving posterior and posterolateral aspect of subscapularis muscle"
    ],
    "sourceCount": 1,
    "reportCount": 2572,
    "charCount": 4682434,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-shoulder\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-hip-si",
    "title": "MRI Hip & Sacroiliac Joints",
    "category": "MRI",
    "summary": "All 422 MRI Hip & Sacroiliac Joint reports from archive.db (AVN femoral heads, sacroiliitis, labral tears, FAI, Perthes, effusion).",
    "suggestedQuestions": [
      "mri both hips - bilateral stage II AVN femoral heads with mild joint effusion"
    ],
    "sourceCount": 1,
    "reportCount": 422,
    "charCount": 654386,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-hip-si\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-wrist",
    "title": "MRI Wrist & Hand",
    "category": "MRI",
    "summary": "All 309 MRI Wrist & Hand reports from archive.db (TFCC tears, scaphoid AVN/non-union, carpal tunnel, De Quervain, ganglion cysts, tendon injuries).",
    "suggestedQuestions": [
      "mri right wrist - central TFCC tear with ECU tenosynovitis and small volar ganglion"
    ],
    "sourceCount": 1,
    "reportCount": 309,
    "charCount": 502311,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-wrist\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-elbow",
    "title": "MRI Elbow & Extremities",
    "category": "MRI",
    "summary": "All 2,112 MRI Elbow & Extremity reports from archive.db (epicondylitis, UCL/RCL, distal biceps/triceps, ulnar neuropathy, marrow/soft tissue lesions).",
    "suggestedQuestions": [
      "mri right elbow - common extensor origin partial tear with lateral epicondylitis"
    ],
    "sourceCount": 1,
    "reportCount": 2112,
    "charCount": 3548042,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-elbow\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-c-spine",
    "title": "MRI Cervical Spine",
    "category": "MRI",
    "summary": "All 15,639 MRI Cervical Spine reports from archive.db (disc prolapse/extrusion, OPLL, myelomalacia, cord compression, foraminal stenosis, trauma).",
    "suggestedQuestions": [
      "mri cervical spine - C5-C6 disc extrusion causing severe canal stenosis and focal cord myelomalacia"
    ],
    "sourceCount": 1,
    "reportCount": 15639,
    "charCount": 30504129,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-c-spine\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-dl-spine",
    "title": "MRI Dorsal & Lumbar Spine",
    "category": "MRI",
    "summary": "All 27,585 MRI Dorsal & Lumbar Spine reports from archive.db (disc extrusion, nerve root compromise, spondylolisthesis, Modic changes, Pott spine).",
    "suggestedQuestions": [
      "mri ls spine - L4-L5 left paracentral disc extrusion compressing traversing left L5 root"
    ],
    "sourceCount": 1,
    "reportCount": 27585,
    "charCount": 56693161,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-dl-spine\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-orbit-pituitary-pns",
    "title": "MRI Pituitary, Orbit & PNS",
    "category": "MRI",
    "summary": "All 13,003 MRI Pituitary, Orbit & PNS reports from archive.db (pituitary adenomas, optic neuritis, Aravind eye orbital protocols, fungal sinusitis).",
    "suggestedQuestions": [
      "mri pituitary - 6 mm right paramedian microadenoma with leftward stalk deviation"
    ],
    "sourceCount": 1,
    "reportCount": 13003,
    "charCount": 23514727,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-orbit-pituitary-pns\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-neck",
    "title": "MRI Neck Soft Tissue",
    "category": "MRI",
    "summary": "All 1,853 MRI Neck Soft Tissue reports from archive.db (oral/oropharyngeal/laryngeal CA, salivary neoplasms, deep neck abscesses, nodal levels).",
    "suggestedQuestions": [
      "mri neck - right lateral tongue lesion crossing midline with ipsilateral necrotic level II node"
    ],
    "sourceCount": 1,
    "reportCount": 1853,
    "charCount": 3170950,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-neck\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-mrcp-abdomen",
    "title": "MRI MRCP, Liver & Abdomen",
    "category": "MRI",
    "summary": "All 5,763 MRI MRCP, Liver & Abdomen reports from archive.db (choledocholithiasis, strictures, cholangiocarcinoma, HCC/LI-RADS, hemangioma, pancreatitis).",
    "suggestedQuestions": [
      "mri mrcp - distal CBD obstructing calculus with upstream IHBR dilatation"
    ],
    "sourceCount": 1,
    "reportCount": 5763,
    "charCount": 9370092,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-mrcp-abdomen\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-pelvis",
    "title": "MRI Pelvis, Gynae, Prostate & Fistula",
    "category": "MRI",
    "summary": "All 6,902 MRI Pelvis, Gynae, Prostate & Fistula reports from archive.db (perianal fistula, rectal staging, PI-RADS prostate, fibroids, adenomyosis, endometriosis).",
    "suggestedQuestions": [
      "mri pelvis fistulogram - 6 o'clock intersphincteric perianal fistula"
    ],
    "sourceCount": 1,
    "reportCount": 6902,
    "charCount": 10650862,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-pelvis\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-cardiac",
    "title": "MRI Cardiac",
    "category": "MRI",
    "summary": "All 2,589 MRI Cardiac reports from archive.db (LGE ischemic viability, myocarditis, HCM, DCM, pericarditis, thrombus/masses).",
    "suggestedQuestions": [
      "cardiac mri - lateral wall subepicardial LGE suggestive of acute myocarditis with preserved LVEF"
    ],
    "sourceCount": 1,
    "reportCount": 2589,
    "charCount": 3955394,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-cardiac\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-breast",
    "title": "MRI Breast",
    "category": "MRI",
    "summary": "All 1,403 MRI Breast reports from archive.db (DCE kinetics, BI-RADS masses, non-mass enhancement, implant integrity, axillary nodes).",
    "suggestedQuestions": [
      "mri breast - right UOQ irregular spiculated mass with type III washout kinetics"
    ],
    "sourceCount": 1,
    "reportCount": 1403,
    "charCount": 2846748,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-mri-breast\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-xray-chest-msk",
    "title": "X-Ray Chest, Spine & MSK",
    "category": "X-Ray",
    "summary": "All 60,169 X-Ray Chest, Spine & MSK reports from archive.db (CXR PA/AP/Bedside, pneumonia, pneumothorax, lines/tubes, bone fractures, arthritis).",
    "suggestedQuestions": [
      "cxr pa - right lower zone consolidation with blunted right costophrenic angle"
    ],
    "sourceCount": 1,
    "reportCount": 60169,
    "charCount": 22731301,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "auto",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-xray-chest-msk\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-xray-fluoro",
    "title": "X-Ray Fluoroscopy (HSG, MCU, RGU, IVU, Barium)",
    "category": "X-Ray",
    "summary": "All 8,748 X-Ray Fluoroscopy reports from archive.db (HSG tubal patency, MCU/RGU strictures/VUR, IVU, Barium/Gastrografin studies, fistulogram).",
    "suggestedQuestions": [
      "hsg - normal uterine cavity, free peritoneal spill on right, left distal hydrosalpinx"
    ],
    "sourceCount": 1,
    "reportCount": 8748,
    "charCount": 5371485,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "auto",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-xray-fluoro\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mri-brain",
    "title": "MRI Brain, Stroke & Neuro",
    "category": "MRI",
    "summary": "All 99,580 MRI Brain, Stroke & Neuro reports from archive.db (DWI/ADC infarct, hemorrhage/SWI, glioma/meningioma/mets, epilepsy, demyelination, MRA/MRV).",
    "suggestedQuestions": [
      "mri brain - acute left MCA territory infarct with M1 susceptibility vessel sign"
    ],
    "sourceCount": 1,
    "reportCount": 99580,
    "charCount": 162159513,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "MRI",
      "storeIds": [
        "k2_mri_brain_mammo"
      ],
      "metadataFilter": "notebook = \"nb-mri-brain\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-mammography",
    "title": "Mammography (Digital & Contrast)",
    "category": "Other",
    "summary": "All 41,877 Digital & Contrast Mammography reports from archive.db (ACR density A-D, pleomorphic microcalcifications, spiculated masses, BI-RADS).",
    "suggestedQuestions": [
      "mammogram - irregular high-density mass with pleomorphic microcalcifications in left UOQ"
    ],
    "sourceCount": 1,
    "reportCount": 41877,
    "charCount": 57063989,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "ALL",
      "storeIds": [
        "k2_mri_brain_mammo"
      ],
      "metadataFilter": "notebook = \"nb-mammography\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-brain",
    "title": "CT Brain, Trauma & Cerebral Angio",
    "category": "CT",
    "summary": "All 207,490 CT Brain, Trauma & Cerebral Angio reports from archive.db (EDH, SDH, SAH, contusion, stroke, cerebral aneurysms, AVM).",
    "suggestedQuestions": [
      "ncct brain trauma - right temporoparietal acute EDH with 6 mm midline shift and linear fracture"
    ],
    "sourceCount": 1,
    "reportCount": 207490,
    "charCount": 197110326,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k3_ct_neuro_spine"
      ],
      "metadataFilter": "notebook = \"nb-ct-brain\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-pns-temporal-orbit",
    "title": "CT PNS, Temporal Bone & Orbits",
    "category": "CT",
    "summary": "All 15,333 CT PNS, HRCT Temporal Bone & Orbit reports from archive.db (FESS anatomy Keros/Onodi/Haller, CSOM/cholesteatoma, facial/orbital fractures).",
    "suggestedQuestions": [
      "hrct temporal bone - right attic soft tissue eroding scutum and long process of incus"
    ],
    "sourceCount": 1,
    "reportCount": 15333,
    "charCount": 16601086,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k3_ct_neuro_spine"
      ],
      "metadataFilter": "notebook = \"nb-ct-pns-temporal-orbit\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-neck",
    "title": "CT Neck",
    "category": "CT",
    "summary": "All 5,712 CT Neck reports from archive.db (head/neck malignancy, nodal staging levels I-VI, deep neck abscesses, sialolithiasis, thyroid goiter).",
    "suggestedQuestions": [
      "cect neck - right submandibular duct calculus with obstructive sialadenitis"
    ],
    "sourceCount": 1,
    "reportCount": 5712,
    "charCount": 7454553,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k3_ct_neuro_spine"
      ],
      "metadataFilter": "notebook = \"nb-ct-neck\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-spine-trauma",
    "title": "CT Spine & Whole Body Trauma",
    "category": "CT",
    "summary": "All 7,045 CT Spine & Polytrauma reports from archive.db (odontoid/burst/Chance fractures, listhesis, retropulsion, whole-body trauma pan-scans).",
    "suggestedQuestions": [
      "ct cervical spine - type II odontoid fracture with mild posterior displacement"
    ],
    "sourceCount": 1,
    "reportCount": 7045,
    "charCount": 15804265,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k3_ct_neuro_spine"
      ],
      "metadataFilter": "notebook = \"nb-ct-spine-trauma\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-chest-hrct",
    "title": "CT Thorax & HRCT Chest",
    "category": "CT",
    "summary": "All 114,348 CT Thorax & HRCT Chest reports from archive.db (UIP/NSIP/ILD, TB/tree-in-bud/cavitation, pneumonia, lung CA, pneumothorax).",
    "suggestedQuestions": [
      "hrct thorax - bilateral subpleural basal reticulation with honeycombing and traction bronchiectasis"
    ],
    "sourceCount": 1,
    "reportCount": 114348,
    "charCount": 130569724,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k4_ct_chest_angio_kub"
      ],
      "metadataFilter": "notebook = \"nb-ct-chest-hrct\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-cardiac-pulm-angio",
    "title": "CT Coronary & Pulmonary Angio",
    "category": "CT",
    "summary": "All 14,425 CT Coronary, CTPA & Thoracic Aortogram reports from archive.db (CAD-RADS, calcium score, saddle/lobar PE, aortic dissection).",
    "suggestedQuestions": [
      "ctpa - bilateral main and lobar pulmonary artery emboli with RV strain"
    ],
    "sourceCount": 1,
    "reportCount": 14425,
    "charCount": 31357643,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k4_ct_chest_angio_kub"
      ],
      "metadataFilter": "notebook = \"nb-ct-cardiac-pulm-angio\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-kub-uro",
    "title": "CT KUB, Renal Angio & Urogram",
    "category": "CT",
    "summary": "All 33,615 CT KUB, Renal Angio & Urogram reports from archive.db (urolithiasis with HU, VUJ/PUJ obstruction, pyelonephritis, RCC, donor renal vessels).",
    "suggestedQuestions": [
      "ct kub - 6 mm right VUJ calculus (850 HU) with mild hydroureteronephrosis"
    ],
    "sourceCount": 1,
    "reportCount": 33615,
    "charCount": 34339298,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k4_ct_chest_angio_kub"
      ],
      "metadataFilter": "notebook = \"nb-ct-kub-uro\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-msk-joints",
    "title": "CT Extremities, Joints & Bony Pelvis",
    "category": "CT",
    "summary": "All 13,183 CT Extremity, Joint & Bony Pelvis reports from archive.db (tibial plateau, calcaneal, acetabular, pilon, scaphoid fractures, osteoid osteoma).",
    "suggestedQuestions": [
      "ct right calcaneus - intra-articular comminuted calcaneal fracture with depressed Bohler angle"
    ],
    "sourceCount": 1,
    "reportCount": 13183,
    "charCount": 7943055,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k4_ct_chest_angio_kub"
      ],
      "metadataFilter": "notebook = \"nb-ct-msk-joints\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-peripheral-angio",
    "title": "CT Peripheral & Aortic Angiography",
    "category": "CT",
    "summary": "All 7,113 CT Peripheral & Aortic Angiography reports from archive.db (PVD/Leriche, SFA/popliteal occlusion, tibial runoff, AAA, dissection).",
    "suggestedQuestions": [
      "ct peripheral angio - long-segment right SFA occlusion with collateral reformation of popliteal artery"
    ],
    "sourceCount": 1,
    "reportCount": 7113,
    "charCount": 12059262,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k4_ct_chest_angio_kub"
      ],
      "metadataFilter": "notebook = \"nb-ct-peripheral-angio\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-ct-abdomen",
    "title": "CT Abdomen & Pelvis",
    "category": "CT",
    "summary": "All 89,743 CT Abdomen & Pelvis reports from archive.db (appendicitis, CTSI pancreatitis, obstruction, perforation, cirrhosis/portal HTN, HCC/trauma).",
    "suggestedQuestions": [
      "cect abdomen - acute appendicitis with appendicolith and periappendiceal fat stranding"
    ],
    "sourceCount": 1,
    "reportCount": 89743,
    "charCount": 170026062,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "CT",
      "storeIds": [
        "k5_ct_abd_nm"
      ],
      "metadataFilter": "notebook = \"nb-ct-abdomen\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-nuclear-cathlab",
    "title": "Nuclear Medicine & Cathlab / DSA",
    "category": "Other",
    "summary": "All 31,764 Nuclear Medicine & Cathlab/DSA reports from archive.db (DTPA/EC/DMSA renal, bone scan, thyroid/MIBI, cardiac MPI, DSA/coiling).",
    "suggestedQuestions": [
      "dtpa renogram - right PUJ obstruction with delayed T1/2 > 20 min post lasix"
    ],
    "sourceCount": 1,
    "reportCount": 31764,
    "charCount": 43766663,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "ALL",
      "storeIds": [
        "k5_ct_abd_nm"
      ],
      "metadataFilter": "notebook = \"nb-nuclear-cathlab\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-pet-ct",
    "title": "PET-CT Oncology & Staging",
    "category": "Other",
    "summary": "All 44,996 PET-CT Oncology & Staging reports from archive.db (FDG whole body/brain, Deauville/PERCIST response, PSMA prostate, DOTANOC NET).",
    "suggestedQuestions": [
      "pet ct - hypermetabolic right upper lobe lung mass SUVmax 14 with ipsilateral mediastinal nodes"
    ],
    "sourceCount": 1,
    "reportCount": 44996,
    "charCount": 110171440,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "ALL",
      "storeIds": [
        "k6_pet_us_spec"
      ],
      "metadataFilter": "notebook = \"nb-pet-ct\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-doppler",
    "title": "USG Carotid & Peripheral Doppler",
    "category": "US",
    "summary": "All 105,185 Carotid & Peripheral Doppler reports from archive.db (carotid/vertebral PSV/IMT, DVT/varicose SFJ/GSV, arterial PVD, AV fistula).",
    "suggestedQuestions": [
      "left lower limb venous doppler - acute non-compressible thrombus in CFV, FV and popliteal vein"
    ],
    "sourceCount": 1,
    "reportCount": 105185,
    "charCount": 85148386,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k6_pet_us_spec"
      ],
      "metadataFilter": "notebook = \"nb-usg-doppler\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-kub-transplant",
    "title": "USG KUB & Transplant Kidney",
    "category": "US",
    "summary": "All 64,574 USG KUB & Transplant Kidney reports from archive.db (renal calculi, hydronephrosis, CMD, BPH/PVR, transplant graft RI/collections).",
    "suggestedQuestions": [
      "usg kub - bilateral grade I medical renal disease, 8 mm right renal calculus, prostatomegaly with PVR 90 cc"
    ],
    "sourceCount": 1,
    "reportCount": 64574,
    "charCount": 45210327,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k6_pet_us_spec"
      ],
      "metadataFilter": "notebook = \"nb-usg-kub-transplant\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-neck-thyroid",
    "title": "USG Neck, Thyroid & Parotid",
    "category": "US",
    "summary": "All 17,993 USG Neck, Thyroid & Parotid reports from archive.db (TI-RADS 1-5 thyroid nodules, thyroiditis, sialolithiasis, cervical lymph nodes).",
    "suggestedQuestions": [
      "usg thyroid - TI-RADS 4 hypoechoic taller-than-wide right lobe nodule with punctate echogenic foci"
    ],
    "sourceCount": 1,
    "reportCount": 17993,
    "charCount": 15307205,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k6_pet_us_spec"
      ],
      "metadataFilter": "notebook = \"nb-usg-neck-thyroid\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-breast",
    "title": "USG Breast & Axilla",
    "category": "US",
    "summary": "All 14,486 USG Breast & Axilla reports from archive.db (BI-RADS 1-5 lesions, fibroadenoma, simple/complicated cysts, abscess, axillary nodes).",
    "suggestedQuestions": [
      "usg breast - irregular hypoechoic lesion at 2 o'clock right breast with posterior shadowing"
    ],
    "sourceCount": 1,
    "reportCount": 14486,
    "charCount": 12637543,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k1_mri_msk_x"
      ],
      "metadataFilter": "notebook = \"nb-usg-breast\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-obs",
    "title": "USG Obstetrics (Early, NT, Anomaly, Growth)",
    "category": "US",
    "summary": "All 156,928 USG Obstetrics reports from archive.db (Early pregnancy, NT 11-14w, TIFFA anomaly 18-22w, Growth >22w, Twins, AFI, Doppler, Fetal Echo).",
    "suggestedQuestions": [
      "usg growth scan 32 weeks - asymmetric IUGR with oligohydramnios AFI 6 cm and raised UA PI"
    ],
    "sourceCount": 1,
    "reportCount": 156928,
    "charCount": 169292247,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k7_us_obs_pelvis"
      ],
      "metadataFilter": "notebook = \"nb-usg-obs\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-pelvis-gyn",
    "title": "USG Female Pelvis, TVS & Follicular",
    "category": "US",
    "summary": "All 46,633 USG Female Pelvis, TVS & Follicular reports from archive.db (fibroids, adenomyosis, PCOS, endometrioma, dermoid, follicle tracking).",
    "suggestedQuestions": [
      "usg pelvis tvs - bulky uterus with adenomyosis, posterior intramural fibroid, left ovarian endometrioma"
    ],
    "sourceCount": 1,
    "reportCount": 46633,
    "charCount": 27237204,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k7_us_obs_pelvis"
      ],
      "metadataFilter": "notebook = \"nb-usg-pelvis-gyn\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-scrotum",
    "title": "USG Scrotum",
    "category": "US",
    "summary": "All 9,688 USG Scrotum reports from archive.db (epididymo-orchitis, testicular torsion, hydrocele, varicocele, spermatocele, undescended testis).",
    "suggestedQuestions": [
      "usg scrotum - right acute epididymo-orchitis with reactive moderate hydrocele, preserved vascularity"
    ],
    "sourceCount": 1,
    "reportCount": 9688,
    "charCount": 6796254,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k7_us_obs_pelvis"
      ],
      "metadataFilter": "notebook = \"nb-usg-scrotum\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-msk-misc",
    "title": "USG MSK, Soft Tissue, Chest & Neonatal",
    "category": "US",
    "summary": "All 29,571 USG MSK, Soft Tissue, Chest & Neonatal reports from archive.db (lipoma, abscess, hernia, rotator cuff, neonatal cranial, pleural effusion, FNAC).",
    "suggestedQuestions": [
      "neonatal cranial usg - bilateral grade II germinal matrix hemorrhage without hydrocephalus"
    ],
    "sourceCount": 1,
    "reportCount": 29571,
    "charCount": 14442489,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k7_us_obs_pelvis"
      ],
      "metadataFilter": "notebook = \"nb-usg-msk-misc\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  },
  {
    "id": "nb-usg-abdomen",
    "title": "USG Abdomen & Pelvis (+ FibroScan)",
    "category": "US",
    "summary": "All 481,702 USG Abdomen, Pelvis & FibroScan reports from archive.db (fatty liver, CLD/cirrhosis, gallstones, pancreatitis, appendicitis, ascites, splenomegaly).",
    "suggestedQuestions": [
      "usg abdomen - grade II fatty liver, multiple mobile gallstones without cholecystitis, mild splenomegaly"
    ],
    "sourceCount": 4,
    "reportCount": 481702,
    "charCount": 560728852,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "US",
      "storeIds": [
        "k1_mri_msk_x",
        "k5_ct_abd_nm",
        "k8_us_abd_1",
        "k9_us_abd_2"
      ],
      "metadataFilter": "notebook = \"nb-usg-abdomen\""
    },
    "defaultCustomInstructions": {
      "goalPreset": "default",
      "customText": "",
      "responseLength": "longer"
    }
  }
];

export function instantiateCatalogNotebooks(): Notebook[] {
  const now = '2026-11-30T00:00:00.000Z';
  return BUILTIN_NOTEBOOK_CATALOG.map((meta) => ({
    id: meta.id,
    title: meta.title,
    category: meta.category,
    sourceCount: meta.sourceCount,
    reportCount: meta.reportCount,
    charCount: meta.charCount,
    summary: meta.summary,
    suggestedQuestions: meta.suggestedQuestions,
    sources: [],
    messages: [],
    customInstructions: { ...LOCKED_CUSTOM_INSTRUCTIONS },
    archiveMode: meta.defaultArchiveMode,
    createdAt: now,
    updatedAt: now,
  }));
}

export async function loadBuiltinNotebookSources(_notebookId: string): Promise<Source[]> {
  return [];
}

export interface CombinedArchiveRequestTarget {
  storeId: string;
  metadataFilter: string;
  notebookIds: string[];
  notebookTitles: string[];
}

export interface CombinedArchivePlan {
  combinedNotebooks: BuiltinNotebookMeta[];
  totalReports: number;
  combinedFilterDisplay: string;
  requests: CombinedArchiveRequestTarget[];
  allStoreIds: string[];
}

/**
 * Combines a primary specialty notebook with any user-selected extra notebooks
 * into an optimized parallel File Search retrieval plan across the 9 v2 stores.
 */
export function buildCombinedArchivePlan(
  primaryNotebookId: string,
  extraNotebookIds: string[] = []
): CombinedArchivePlan {
  const byId = new Map(BUILTIN_NOTEBOOK_CATALOG.map((m) => [m.id, m]));
  const seenIds = new Set<string>();
  const combinedNotebooks: BuiltinNotebookMeta[] = [];

  for (const id of [primaryNotebookId, ...extraNotebookIds]) {
    if (!id || seenIds.has(id)) continue;
    const meta = byId.get(id);
    if (meta) {
      seenIds.add(id);
      combinedNotebooks.push(meta);
    }
  }

  if (combinedNotebooks.length === 0 && BUILTIN_NOTEBOOK_CATALOG[0]) {
    combinedNotebooks.push(BUILTIN_NOTEBOOK_CATALOG[0]);
  }

  const totalReports = combinedNotebooks.reduce((sum, nb) => sum + nb.reportCount, 0);
  const combinedFilterDisplay = combinedNotebooks
    .map((nb) => nb.defaultArchiveMode.metadataFilter || `notebook = "${nb.id}"`)
    .join(' OR ');

  const allStoreSet = new Set<string>();
  const atomicRequests: CombinedArchiveRequestTarget[] = [];

  for (const nb of combinedNotebooks) {
    const stores = nb.defaultArchiveMode.storeIds ?? [];
    const filter = nb.defaultArchiveMode.metadataFilter || `notebook = "${nb.id}"`;
    for (const storeId of stores) {
      allStoreSet.add(storeId);
      atomicRequests.push({
        storeId,
        metadataFilter: filter,
        notebookIds: [nb.id],
        notebookTitles: [nb.title],
      });
    }
  }

  // Keep per-notebook requests separated when <= 12 so larger notebooks cannot crowd out smaller ones;
  // when combining many notebooks (>12 pairs), merge filters per store using OR (max 9 store requests).
  let requests = atomicRequests;
  if (atomicRequests.length > 12) {
    const byStore = new Map<string, { filters: Set<string>; ids: Set<string>; titles: Set<string> }>();
    for (const req of atomicRequests) {
      const bucket = byStore.get(req.storeId) ?? {
        filters: new Set<string>(),
        ids: new Set<string>(),
        titles: new Set<string>(),
      };
      bucket.filters.add(req.metadataFilter);
      req.notebookIds.forEach((id) => bucket.ids.add(id));
      req.notebookTitles.forEach((t) => bucket.titles.add(t));
      byStore.set(req.storeId, bucket);
    }
    requests = Array.from(byStore.entries()).map(([storeId, bucket]) => ({
      storeId,
      metadataFilter: Array.from(bucket.filters).join(' OR '),
      notebookIds: Array.from(bucket.ids),
      notebookTitles: Array.from(bucket.titles),
    }));
  }

  return {
    combinedNotebooks,
    totalReports,
    combinedFilterDisplay,
    requests,
    allStoreIds: Array.from(allStoreSet),
  };
}
