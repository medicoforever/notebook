import type { ArchiveModeConfig, Notebook, Source } from '../types/notebook';
import { DEFAULT_ARCHIVE_NOTEBOOK_ID } from './archiveStores';

export type NotebookCategory = 'MRI' | 'CT' | 'US' | 'X-Ray' | 'Other' | 'Archive';

export interface BuiltinNotebookMeta {
  id: string;
  title: string;
  category: NotebookCategory;
  summary: string;
  suggestedQuestions: string[];
  sourceCount: number;
  reportCount: number;
  charCount: number;
  dataPath?: string;
  defaultArchiveMode?: ArchiveModeConfig;
}

export const BUILTIN_NOTEBOOK_CATALOG: BuiltinNotebookMeta[] = [
  {
    "id": "nb-mri-knee",
    "title": "MRI Knee Joint",
    "category": "MRI",
    "summary": "Curated MRI knee reports covering normal templates, meniscal tears, ACL/PCL/collateral injuries, chondromalacia, marrow edema, plica, and Baker cyst.",
    "suggestedQuestions": [
      "Draft a complete MRI right knee report for {ACL tear, medial meniscus posterior horn tear, mild joint effusion}.",
      "What pertinent negatives should an attending look for with a bucket-handle meniscal tear?",
      "Show the standard normal template and section phrasing used for MRI knee."
    ],
    "sourceCount": 5,
    "reportCount": 53,
    "charCount": 109195,
    "dataPath": "notebooks/nb-mri-knee.json"
  },
  {
    "id": "nb-mri-ankle-foot",
    "title": "MRI Ankle & Foot",
    "category": "MRI",
    "summary": "Curated MRI ankle and foot reports covering plantar bursitis/fasciitis, ATFL/CFL tears, tibialis posterior & Achilles tendons, osteochondral lesions, sinus tarsi, and Charcot/diabetic foot.",
    "suggestedQuestions": [
      "Draft a complete MRI right ankle report for {plantar bursitis} using exact attending terminology.",
      "Compare phrasing for tibialis posterior tenosynovitis vs ATFL tear and add pertinent negatives.",
      "Show normal MRI ankle and foot structure and impression phrasing."
    ],
    "sourceCount": 5,
    "reportCount": 51,
    "charCount": 95796,
    "dataPath": "notebooks/nb-mri-ankle-foot.json"
  },
  {
    "id": "nb-mri-shoulder",
    "title": "MRI Shoulder Joint",
    "category": "MRI",
    "summary": "Curated MRI shoulder reports covering rotator cuff (supraspinatus, infraspinatus, subscapularis), LHBT, glenoid labrum, Bankart/Hill-Sachs, AC joint, and bursitis.",
    "suggestedQuestions": [
      "Draft an MRI shoulder report for {Electric shock history, posterior subscapularis hyperintensity on PD} plus Attending Feedback.",
      "Show typical phrasing for Bankart lesion, Hill-Sachs defect, and anterior labral evaluation.",
      "How should type II/III acromion and AC joint arthropathy be phrased?"
    ],
    "sourceCount": 5,
    "reportCount": 53,
    "charCount": 99155,
    "dataPath": "notebooks/nb-mri-shoulder.json"
  },
  {
    "id": "nb-mri-hip-si",
    "title": "MRI Hip & Sacroiliac Joints",
    "category": "MRI",
    "summary": "Curated MRI hip & SI joint reports covering AVN femoral head, labral tears, sacroiliitis, slipped epiphysis, Perthes, and hip effusion/arthritis.",
    "suggestedQuestions": [
      "Draft an MRI both hips report for {bilateral stage II AVN femoral heads with mild joint effusion}.",
      "How are sacroiliitis marrow edema and structural erosions phrased in this center's template?"
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 78968,
    "dataPath": "notebooks/nb-mri-hip-si.json"
  },
  {
    "id": "nb-mri-wrist-elbow-hand",
    "title": "MRI Wrist, Elbow & Hand",
    "category": "MRI",
    "summary": "Curated MRI wrist, hand, finger, and elbow reports covering TFCC, scaphoid AVN/fracture, carpal tunnel, De Quervain, epicondylitis, UCL/RCL, and biceps/triceps tears.",
    "suggestedQuestions": [
      "Draft an MRI right wrist report for {TFCC central tear, extensor carpi ulnaris tenosynovitis, small ganglion cyst}.",
      "How are lateral epicondylitis and common extensor origin tears reported for MRI elbow?"
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 77200,
    "dataPath": "notebooks/nb-mri-wrist-elbow-hand.json"
  },
  {
    "id": "nb-mri-c-spine",
    "title": "MRI Cervical Spine",
    "category": "MRI",
    "summary": "Curated MRI C-spine reports covering disc prolapse/extrusion, myelomalacia, cord compression, OPLL, neural foraminal stenosis, and trauma.",
    "suggestedQuestions": [
      "Draft an MRI cervical spine report for {C5-C6 disc extrusion causing severe canal stenosis and focal cord myelomalacia}.",
      "What pertinent negatives should be checked when cord signal change is present in cervical spondylotic myelopathy?"
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 94951,
    "dataPath": "notebooks/nb-mri-c-spine.json"
  },
  {
    "id": "nb-mri-dl-spine",
    "title": "MRI Dorsal & Lumbar Spine",
    "category": "MRI",
    "summary": "Curated MRI dorsal and lumbosacral spine reports covering disc herniation, nerve root compression, spondylolisthesis, Modic changes, Pott spine, and cauda equina.",
    "suggestedQuestions": [
      "Draft an MRI LS spine report for {L4-L5 central/left paracentral extrusion compressing left L5 nerve root, L5-S1 Modic II changes}.",
      "How are lumbar nerve root level transitions and whole-spine screening phrases formatted?"
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 77050,
    "dataPath": "notebooks/nb-mri-dl-spine.json"
  },
  {
    "id": "nb-mri-brain",
    "title": "MRI Brain & Neurovascular",
    "category": "MRI",
    "summary": "Curated MRI brain reports covering acute infarct (DWI/ADC), hemorrhage, glioma/meningioma/mets, epilepsy, demyelination, venous thrombosis, and MR angiography.",
    "suggestedQuestions": [
      "Draft an MRI brain report for {acute left MCA territory cortical-subcortical infarct with blooming in M1 segment on SWI}.",
      "What vascular MRA and venous MRV pertinent negatives should be included in stroke vs ring-enhancing lesion reports?"
    ],
    "sourceCount": 5,
    "reportCount": 61,
    "charCount": 115549,
    "dataPath": "notebooks/nb-mri-brain.json"
  },
  {
    "id": "nb-mri-orbit-pituitary-pns",
    "title": "MRI Pituitary, Orbit & PNS",
    "category": "MRI",
    "summary": "Curated MRI reports for pituitary micro/macroadenoma, orbits/optic nerve (Aravind Eye Hospital protocol), CP angle/IAC, and paranasal sinuses.",
    "suggestedQuestions": [
      "Draft an MRI pituitary report for {6 mm right paramedian microadenoma with leftward stalk deviation, no chiasmal compression}.",
      "How are optic nerve sheath T2 hyperintensity and retrobulbar orbital lesions described in the eye hospital protocol?"
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 86475,
    "dataPath": "notebooks/nb-mri-orbit-pituitary-pns.json"
  },
  {
    "id": "nb-mri-neck",
    "title": "MRI Neck Soft Tissue",
    "category": "MRI",
    "summary": "Curated MRI neck reports covering oral/oropharyngeal/laryngeal CA, salivary gland tumors, deep neck abscesses, branchial cysts, and cervical nodes.",
    "suggestedQuestions": [
      "Draft an MRI neck contrast report for {ulceroproliferative lesion of right lateral border of tongue crossing midline with level II necrotic nodes}."
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 87785,
    "dataPath": "notebooks/nb-mri-neck.json"
  },
  {
    "id": "nb-mri-mrcp-abdomen",
    "title": "MRI MRCP, Liver & Abdomen",
    "category": "MRI",
    "summary": "Curated MRI abdomen, liver, and MRCP reports covering choledocholithiasis, biliary stricture/cholangiocarcinoma, HCC/hemangioma/FNH, pancreatitis, and renal/adrenal masses.",
    "suggestedQuestions": [
      "Draft an MRI + MRCP report for {distal CBD obstructing calculus with upstream IHBR dilatation and acute cholecystitis}.",
      "How are LI-RADS / arterial hyperenhancement & portal-delayed washout HCC features phrased?"
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 94533,
    "dataPath": "notebooks/nb-mri-mrcp-abdomen.json"
  },
  {
    "id": "nb-mri-pelvis",
    "title": "MRI Pelvis, Gynae, Prostate & Fistula",
    "category": "MRI",
    "summary": "Curated MRI pelvis reports covering perianal fistula (St. James), rectal staging, PI-RADS prostate, uterine fibroids/adenomyosis/ca cervix, and ovarian endometriosis.",
    "suggestedQuestions": [
      "Draft an MRI pelvis (fistulogram) report for {6 o'clock intersphincteric perianal fistula with small horseshoe extension}.",
      "Summarize key PI-RADS prostate zones and rectal cancer CRM/EMVI descriptors used here."
    ],
    "sourceCount": 5,
    "reportCount": 57,
    "charCount": 101902,
    "dataPath": "notebooks/nb-mri-pelvis.json"
  },
  {
    "id": "nb-mri-cardiac",
    "title": "MRI Cardiac",
    "category": "MRI",
    "summary": "Curated cardiac MRI reports covering LGE viability/ischemia, HCM, dilated cardiomyopathy, ARVD, myocarditis, pericarditis, and cardiac masses.",
    "suggestedQuestions": [
      "Draft a cardiac MRI report for {acute myocarditis with mid-wall/subepicardial lateral wall LGE and preserved LVEF}."
    ],
    "sourceCount": 4,
    "reportCount": 35,
    "charCount": 60276,
    "dataPath": "notebooks/nb-mri-cardiac.json"
  },
  {
    "id": "nb-mri-breast",
    "title": "MRI Breast",
    "category": "MRI",
    "summary": "Curated dynamic contrast-enhanced MRI breast & mammography reports covering BI-RADS kinetics, non-mass enhancement, implant integrity, and axillary nodes.",
    "suggestedQuestions": [
      "Draft an MRI breast contrast report for {irregular spiculated enhancing lesion in right UOQ with Type III washout kinetics, BI-RADS 5}."
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 89912,
    "dataPath": "notebooks/nb-mri-breast.json"
  },
  {
    "id": "nb-ct-brain",
    "title": "CT Brain, Trauma & Cerebral Angio",
    "category": "CT",
    "summary": "Curated NCCT/CECT brain, trauma, followup, and CT cerebral angiogram reports covering acute hemorrhage (EDH/SDH/SAH/IPH), infarct, herniation, fractures, and aneurysms.",
    "suggestedQuestions": [
      "Draft an NCCT brain trauma report for {right temporoparietal acute EDH causing 6 mm leftward midline shift and underlying linear fracture}."
    ],
    "sourceCount": 5,
    "reportCount": 61,
    "charCount": 66616,
    "dataPath": "notebooks/nb-ct-brain.json"
  },
  {
    "id": "nb-ct-pns-temporal-orbit",
    "title": "CT PNS, Temporal Bone & Orbits",
    "category": "CT",
    "summary": "Curated CT PNS, HRCT temporal bone, orbits, and facial bone reports covering FESS anatomy (Keros/Onodi/Haller), CSOM/cholesteatoma, ossicles, orbital blowout, and Le Fort fractures.",
    "suggestedQuestions": [
      "Draft a CT PNS report mentioning deviated nasal septum, bilateral concha bullosa, Keros depth, and maxillary sinusitis.",
      "How are scutum erosion, ossicular necrosis, and facial nerve canal dehiscence phrased in HRCT temporal bone?"
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 56580,
    "dataPath": "notebooks/nb-ct-pns-temporal-orbit.json"
  },
  {
    "id": "nb-ct-neck",
    "title": "CT Neck (Plain & Contrast)",
    "category": "CT",
    "summary": "Curated CECT/NCCT neck reports covering oral/laryngeal/hypopharyngeal malignancies, nodal levels I-VI, deep neck abscesses, sialolithiasis, and thyroid goiter.",
    "suggestedQuestions": [
      "Draft a CECT neck report for {right submandibular duct calculus with obstructive sialadenitis and reactive level IB node}."
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 83918,
    "dataPath": "notebooks/nb-ct-neck.json"
  },
  {
    "id": "nb-ct-chest-hrct",
    "title": "CT Thorax & HRCT Chest",
    "category": "CT",
    "summary": "Curated HRCT chest, low-dose screening, and CECT thorax reports covering ILD/UIP/NSIP, TB/cavitation, pneumonia, bronchiectasis, lung cancer, pleural effusion, and mediastinal nodes.",
    "suggestedQuestions": [
      "Draft an HRCT thorax report for {bilateral basal subpleural reticulation, honeycombing, and traction bronchiectasis suggesting UIP pattern}.",
      "How are mediastinal lymph node stations and tree-in-bud centrilobular nodules formatted?"
    ],
    "sourceCount": 4,
    "reportCount": 53,
    "charCount": 90344,
    "dataPath": "notebooks/nb-ct-chest-hrct.json"
  },
  {
    "id": "nb-ct-cardiac-pulm-angio",
    "title": "CT Coronary & Pulmonary Angio",
    "category": "CT",
    "summary": "Curated CT coronary angiogram (calcium score, LM/LAD/LCx/RCA, CAD-RADS), CT pulmonary angiogram (PE saddle/lobar/RV strain), and thoracic aortogram reports.",
    "suggestedQuestions": [
      "Draft a CTPA report for {bilateral main and lobar pulmonary artery emboli with RV/LV ratio > 1.1 and peripheral wedge infarct}.",
      "Show coronary calcium score & vessel-by-vessel (LM, LAD, LCx, RCA) table phrasing."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 93360,
    "dataPath": "notebooks/nb-ct-cardiac-pulm-angio.json"
  },
  {
    "id": "nb-ct-abdomen",
    "title": "CT Abdomen & Pelvis (CECT/Plain)",
    "category": "CT",
    "summary": "Curated CECT/NCCT abdomen and pelvis reports covering appendicitis, pancreatitis, bowel obstruction, GI perforation, cirrhosis/portal HTN, HCC/mets, trauma, and hernia.",
    "suggestedQuestions": [
      "Draft a CECT abdomen report for {acute appendicitis with appendicolith, periappendiceal fat stranding, and small pelvic free fluid}.",
      "How is modified CT severity index (CTSI) for acute pancreatitis formatted here?"
    ],
    "sourceCount": 5,
    "reportCount": 61,
    "charCount": 143429,
    "dataPath": "notebooks/nb-ct-abdomen.json"
  },
  {
    "id": "nb-ct-kub-uro",
    "title": "CT KUB, Renal Angio & Urogram",
    "category": "CT",
    "summary": "Curated CT KUB plain/contrast, CT renal angiogram, and CT urography reports covering urolithiasis, PUJ/VUJ calculi, hydronephrosis, pyelonephritis, RCC, and donor vascular anatomy.",
    "suggestedQuestions": [
      "Draft a CT KUB plain report for {6 mm right VUJ calculus (820 HU) with mild hydroureteronephrosis and perinephric stranding}."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 72024,
    "dataPath": "notebooks/nb-ct-kub-uro.json"
  },
  {
    "id": "nb-ct-spine-trauma",
    "title": "CT Spine & Whole Body Trauma",
    "category": "CT",
    "summary": "Curated CT cervical/dorsal/lumbar/whole spine and polytrauma pan-scan reports covering burst/Chance/odontoid fractures, listhesis, spinal canal retropulsion, and multi-organ polytrauma.",
    "suggestedQuestions": [
      "Draft a CT cervical spine trauma report for {Type II odontoid fracture with mild posterior displacement, intact C1-C2 facets}."
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 85101,
    "dataPath": "notebooks/nb-ct-spine-trauma.json"
  },
  {
    "id": "nb-ct-msk-joints",
    "title": "CT Extremities, Joints & Bony Pelvis",
    "category": "CT",
    "summary": "Curated CT extremity/joint and bony pelvis reports covering intra-articular fractures (tibial plateau, calcaneus, acetabulum, scaphoid), TT-TG, coalition, and osteoid osteoma.",
    "suggestedQuestions": [
      "Draft a CT right ankle/calcaneus report for {intra-articular comminuted calcaneal fracture with depressed Bohler angle and subtalar involvement}."
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 49699,
    "dataPath": "notebooks/nb-ct-msk-joints.json"
  },
  {
    "id": "nb-ct-peripheral-angio",
    "title": "CT Peripheral & Aortic Angiography",
    "category": "CT",
    "summary": "Curated CT peripheral angiogram (lower/upper limb) and CT aortogram neck-to-thigh reports covering PVD, iliac/SFA/popliteal stenosis, collaterals, dissection, and Leriche syndrome.",
    "suggestedQuestions": [
      "Draft a CT lower limb peripheral angiogram report for {right SFA long-segment occlusion with collateral reconstitution of popliteal artery and single-vessel tibial runoff}."
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 83654,
    "dataPath": "notebooks/nb-ct-peripheral-angio.json"
  },
  {
    "id": "nb-usg-abdomen",
    "title": "USG Abdomen & Pelvis (+ FibroScan)",
    "category": "US",
    "summary": "Curated USG Abdomen, Abdomen+Pelvis, Bedside Abdomen, and Shear-Wave Elastography reports covering fatty liver, CLD, cholelithiasis, pancreatitis, appendicitis, ascites, and splenomegaly.",
    "suggestedQuestions": [
      "Draft a complete USG abdomen report for {Grade II fatty liver, multiple mobile gallstones without cholecystitis, mild splenomegaly}."
    ],
    "sourceCount": 5,
    "reportCount": 61,
    "charCount": 75057,
    "dataPath": "notebooks/nb-usg-abdomen.json"
  },
  {
    "id": "nb-usg-kub-transplant",
    "title": "USG KUB & Transplant Kidney",
    "category": "US",
    "summary": "Curated USG KUB and Renal Transplant ultrasound + Doppler reports covering calculi, hydronephrosis, medical renal disease, PVR, cystitis, BPH, and graft RI/vascular complications.",
    "suggestedQuestions": [
      "Draft a USG KUB report for {bilateral grade I medical renal disease, 8 mm right mid-pole calculus without obstruction, prostatomegaly with significant PVR}."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 46394,
    "dataPath": "notebooks/nb-usg-kub-transplant.json"
  },
  {
    "id": "nb-usg-pelvis-gyn",
    "title": "USG Female Pelvis, TVS & Follicular",
    "category": "US",
    "summary": "Curated USG female pelvis, TVS, and follicular study reports covering fibroids (FIGO), adenomyosis, PCOS, endometrioma, ovarian cysts, PID, endometrial thickness, and follicle tracking.",
    "suggestedQuestions": [
      "Draft a USG pelvis (TVS) report for {bulky uterus with posterior wall adenomyosis, small intramural fibroid, and left ovarian endometrioma}."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 33908,
    "dataPath": "notebooks/nb-usg-pelvis-gyn.json"
  },
  {
    "id": "nb-usg-obs",
    "title": "USG Obstetrics (Early, NT, Anomaly, Growth)",
    "category": "US",
    "summary": "Curated obstetric ultrasound reports covering Early Pregnancy (<11w), NT Scan (11-14w), TIFFA/Anomaly (18-22w), Growth (>22w), Twins, AFI, Doppler, and Fetal Echo.",
    "suggestedQuestions": [
      "Draft a 2nd-trimester anomaly scan (TIFFA) report with normal CNS, cardiac outflow tracts, GI, GU, spine, and placenta phrasing.",
      "Draft a growth scan report with {asymmetric IUGR, oligohydramnios AFI 6 cm, and raised umbilical artery S/D ratio}."
    ],
    "sourceCount": 5,
    "reportCount": 61,
    "charCount": 127309,
    "dataPath": "notebooks/nb-usg-obs.json"
  },
  {
    "id": "nb-usg-doppler",
    "title": "USG Carotid & Peripheral Doppler",
    "category": "US",
    "summary": "Curated color/spectral Doppler reports covering Carotid/Vertebral, Lower/Upper Limb Venous (DVT, CVI/varicose veins), Arterial PVD, AV Fistula, and Renal/Liver Doppler.",
    "suggestedQuestions": [
      "Draft a lower limb venous Doppler report for {acute DVT involving left common femoral, femoral, and popliteal veins, competent SFJ absent}.",
      "Draft a carotid & vertebral Doppler report with IMT, PSV values, and <50% ICA calcified plaque phrasing."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 54676,
    "dataPath": "notebooks/nb-usg-doppler.json"
  },
  {
    "id": "nb-usg-neck-thyroid",
    "title": "USG Neck, Thyroid & Salivary",
    "category": "US",
    "summary": "Curated high-resolution neck, thyroid (TI-RADS), parathyroid, parotid/submandibular gland, and cervical lymph node ultrasound reports.",
    "suggestedQuestions": [
      "Draft a USG thyroid report for {TI-RADS 4 solid hypoechoic right lobe nodule with punctate echogenic foci + normal left lobe and no suspicious nodes}."
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 54331,
    "dataPath": "notebooks/nb-usg-neck-thyroid.json"
  },
  {
    "id": "nb-usg-breast",
    "title": "USG Breast & Axilla",
    "category": "US",
    "summary": "Curated breast & axilla ultrasound reports covering BI-RADS 1-5 masses, fibroadenoma, simple/complicated cysts, duct ectasia, mastitis/abscess, and axillary nodes.",
    "suggestedQuestions": [
      "Draft a USG breast report for {irregular taller-than-wide hypoechoic mass at 2 o'clock right breast with posterior shadowing and thick-cortex right axillary node, BI-RADS 5}."
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 41602,
    "dataPath": "notebooks/nb-usg-breast.json"
  },
  {
    "id": "nb-usg-scrotum",
    "title": "USG Scrotum & Inguinoscrotal",
    "category": "US",
    "summary": "Curated scrotal ultrasound & Doppler reports covering epididymo-orchitis, testicular torsion, hydrocele, varicocele, spermatocele, microlithiasis, and undescended testis.",
    "suggestedQuestions": [
      "Draft a USG scrotum Doppler report for {right acute epididymo-orchitis with reactive moderate hydrocele and scrotal wall edema, no torsion}."
    ],
    "sourceCount": 4,
    "reportCount": 44,
    "charCount": 46854,
    "dataPath": "notebooks/nb-usg-scrotum.json"
  },
  {
    "id": "nb-usg-msk-misc",
    "title": "USG MSK, Soft Tissue, Chest & Neonatal",
    "category": "US",
    "summary": "Curated ultrasound reports for MSK (shoulder, hip, soft tissue lipoma/abscess/hernia), neonatal cranial (germinal matrix bleed/hydrocephalus), chest/pleural effusion, orbit, and guided FNAC/drainage.",
    "suggestedQuestions": [
      "Draft a neonatal cranial ultrasound report for {bilateral Grade II germinal matrix hemorrhage without post-hemorrhagic ventricular dilatation}."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 33127,
    "dataPath": "notebooks/nb-usg-msk-misc.json"
  },
  {
    "id": "nb-mammography",
    "title": "Mammography (Digital & Contrast)",
    "category": "Other",
    "summary": "Curated bilateral, unilateral, and contrast-enhanced mammography reports with ACR breast composition A-D, calcifications, asymmetries, and BI-RADS assessment.",
    "suggestedQuestions": [
      "Draft a bilateral screening/diagnostic mammogram report for {ACR Type C breasts, irregular high-density mass with pleomorphic microcalcifications in left UOQ, BI-RADS 4C}."
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 60859,
    "dataPath": "notebooks/nb-mammography.json"
  },
  {
    "id": "nb-xray-chest-msk",
    "title": "X-Ray Chest, Spine & MSK",
    "category": "X-Ray",
    "summary": "Curated plain radiograph reports covering Chest PA/AP/Bedside, Spine, Pelvis, Knee, Wrist, Ankle, Foot, Abdomen Erect/Supine, and PNS.",
    "suggestedQuestions": [
      "Draft a Chest X-Ray PA report for {right lower zone patchy consolidation with blunted right costophrenic angle and mild cardiomegaly}."
    ],
    "sourceCount": 4,
    "reportCount": 53,
    "charCount": 26233,
    "dataPath": "notebooks/nb-xray-chest-msk.json"
  },
  {
    "id": "nb-xray-fluoro",
    "title": "X-Ray Fluoroscopy (HSG, MCU, RGU, IVU, Barium)",
    "category": "X-Ray",
    "summary": "Curated special contrast radiograph reports covering HSG (tubal patency/uterine cavity), MCU/RGU (stricture/PUV/VUR), IVU, Barium/Gastrografin swallow & enema, and Fistulogram.",
    "suggestedQuestions": [
      "Draft an HSG report for {normal triangular uterine cavity, free spill from right tube, and left distal hydrosalpinx without peritoneal spill}."
    ],
    "sourceCount": 4,
    "reportCount": 47,
    "charCount": 43472,
    "dataPath": "notebooks/nb-xray-fluoro.json"
  },
  {
    "id": "nb-pet-ct",
    "title": "PET-CT Oncology & Staging",
    "category": "Other",
    "summary": "Curated FDG, PSMA, DOTANOC, and Brain PET-CT reports covering Deauville/PERCIST response assessment, primary staging, nodal/skeletal/hepatic metastases, and SUVmax phrasing.",
    "suggestedQuestions": [
      "Draft a whole-body FDG PET-CT staging report for {hypermetabolic right upper lobe lung mass (SUVmax 14.2) with ipsilateral hilar/subcarinal nodes and solitary adrenal metastasis}."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 120671,
    "dataPath": "notebooks/nb-pet-ct.json"
  },
  {
    "id": "nb-nuclear-cathlab",
    "title": "Nuclear Medicine & Cathlab / DSA",
    "category": "Other",
    "summary": "Curated Nuclear Medicine (DTPA/EC diuretic renogram, DMSA, Bone Scan, Thyroid/Parathyroid Tc99m/MIBI, Cardiac MPI, I-131) and Neuro/Vascular Cathlab DSA/Intervention reports.",
    "suggestedQuestions": [
      "Draft a Tc-99m DTPA diuretic renogram report for {right PUJ obstruction with delayed T1/2 > 20 min post-furosemide and preserved 46% split function}."
    ],
    "sourceCount": 4,
    "reportCount": 50,
    "charCount": 92218,
    "dataPath": "notebooks/nb-nuclear-cathlab.json"
  },
  {
    "id": DEFAULT_ARCHIVE_NOTEBOOK_ID,
    "title": "Global archive.db Search (1.81M Cloud Reports)",
    "category": "Archive",
    "summary": "Optional full-archive Cloud File Search across all 9 sharded stores (~1.81M reports) for rare or cross-modality queries not covered in a single specialty notebook.",
    "suggestedQuestions": [
      "Search the full archive for rare bilateral congenital/metabolic patterns and sample report layout."
    ],
    "sourceCount": 9,
    "reportCount": 1808646,
    "charCount": 0,
    "defaultArchiveMode": {
      "enabled": true,
      "modalityFilter": "auto"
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
    dataPath: meta.dataPath,
    summary: meta.summary,
    suggestedQuestions: meta.suggestedQuestions,
    sources: [],
    messages: [],
    customInstructions: {
      goalPreset: 'default',
      customText: '',
      responseLength: 'default',
    },
    archiveMode: meta.defaultArchiveMode ?? {
      enabled: false,
      modalityFilter: 'auto',
    },
    createdAt: now,
    updatedAt: now,
  }));
}

const builtinSourceCache = new Map<string, Source[]>();
const builtinSourceInFlight = new Map<string, Promise<Source[]>>();

export function getCachedBuiltinSources(notebookId: string): Source[] | undefined {
  return builtinSourceCache.get(notebookId);
}

export async function loadBuiltinNotebookSources(notebookId: string): Promise<Source[]> {
  const cached = builtinSourceCache.get(notebookId);
  if (cached) return cached;

  const pending = builtinSourceInFlight.get(notebookId);
  if (pending) return pending;

  const meta = BUILTIN_NOTEBOOK_CATALOG.find((n) => n.id === notebookId);
  if (!meta?.dataPath) {
    return [];
  }

  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const url = `${normalizedBase}${meta.dataPath}`;

  const promise = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load sources for ${meta.title} (HTTP ${res.status})`);
      }
      const data = (await res.json()) as Source[];
      const normalized = Array.isArray(data)
        ? data.map((s) => ({ ...s, selected: s.selected !== false }))
        : [];
      builtinSourceCache.set(notebookId, normalized);
      return normalized;
    })
    .finally(() => {
      builtinSourceInFlight.delete(notebookId);
    });

  builtinSourceInFlight.set(notebookId, promise);
  return promise;
}
