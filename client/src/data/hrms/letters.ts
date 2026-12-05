// HR letters and forms, filled in from the employee record and printed on the Heatronics letterhead (founder, 5 Dec 2026).
// Pure: each letter is a full HTML page (A4) the Employees page opens in a print window. English for all; Hindi for the forms
// a factory worker signs. Rewritten from the old joining kit (Drive: HR › Document › Joining Kit): one notice period and one
// probation rule everywhere (from the employee record), no caste or religion questions, the company name on every page.
// Statutory forms (PF Form 11, PF Form 2, ESIC Form 1, Gratuity Form F) are government formats: print them blank from the kit;
// the "PF and ESI details" sheet gives Jitin & Co. every field they need.
import type { CashPlan } from './cash';
import {
  addDays, CODE_LABEL, docLabel, grossRate, NO_DUES, requiredDocs, rupeesInWords, serviceYears, DEFAULT_RULES,
  type Employee, type Fnf, type PayRules,
} from './model';

export type Lang = 'en' | 'hi';
export type LetterStage = 'joining' | 'confirm' | 'exit';
export interface LetterDef { id: string; title: string; stage: LetterStage; langs: Lang[]; for: Employee['type'][]; hint: string }

const STAFF: Employee['type'][] = ['onroll', 'offroll'];
export const LETTERS: LetterDef[] = [
  { id: 'checklist', title: 'Joining checklist', stage: 'joining', langs: ['en', 'hi'], for: ['onroll', 'offroll', 'contractor'], hint: 'Documents to collect, with tick boxes' },
  { id: 'application', title: 'Application for employment', stage: 'joining', langs: ['en', 'hi'], for: STAFF, hint: 'Filled in. The person checks and signs.' },
  { id: 'offer', title: 'Offer letter', stage: 'joining', langs: ['en', 'hi'], for: STAFF, hint: 'Post, salary, joining date' },
  { id: 'appointment', title: 'Appointment letter with salary annexure', stage: 'joining', langs: ['en'], for: ['onroll'], hint: 'Terms of employment and CTC table' },
  { id: 'joining-report', title: 'Joining report', stage: 'joining', langs: ['en', 'hi'], for: STAFF, hint: 'Signed on the first day' },
  { id: 'nomination', title: 'Nomination form (wages and leave)', stage: 'joining', langs: ['en', 'hi'], for: STAFF, hint: 'Nominee for unpaid wages' },
  { id: 'pf-esi', title: 'PF and ESI details for Jitin & Co.', stage: 'joining', langs: ['en'], for: ['onroll'], hint: 'Every field for UAN and ESIC registration' },
  { id: 'confirmation', title: 'Confirmation letter', stage: 'confirm', langs: ['en'], for: ['onroll'], hint: 'After the probation' },
  { id: 'probation-extension', title: 'Probation extension letter', stage: 'confirm', langs: ['en'], for: ['onroll'], hint: 'Probation extended by 3 months' },
  { id: 'resignation-acceptance', title: 'Resignation acceptance', stage: 'exit', langs: ['en'], for: STAFF, hint: 'Accepts the resignation, gives the last day' },
  { id: 'no-dues', title: 'No dues form', stage: 'exit', langs: ['en', 'hi'], for: STAFF, hint: 'Each department signs' },
  { id: 'fnf-statement', title: 'Full and final statement', stage: 'exit', langs: ['en'], for: STAFF, hint: 'What is paid and what is recovered' },
  { id: 'fnf-receipt', title: 'Full and final receipt', stage: 'exit', langs: ['en', 'hi'], for: STAFF, hint: 'The person signs on payment' },
  { id: 'relieving', title: 'Relieving letter', stage: 'exit', langs: ['en'], for: STAFF, hint: 'After the no dues and F&F' },
  { id: 'experience', title: 'Experience letter', stage: 'exit', langs: ['en'], for: STAFF, hint: 'Service period and post' },
];
export const lettersFor = (e: Pick<Employee, 'type'>, stage: LetterStage) => LETTERS.filter((l) => l.stage === stage && l.for.includes(e.type));

export interface LetterOpts {
  /** Letter date (YYYY-MM-DD). */
  date: string;
  signatory: string;
  signTitle: string;
  fnf?: Fnf | null;
  rules?: PayRules;
  /** Reference number shown under the date. */
  ref?: string;
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
export function dateWords(iso: string | undefined, lang: Lang = 'en'): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '____________';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${(lang === 'hi' ? MONTHS_HI : MONTHS_EN)[m - 1]} ${y}`;
}
const inr = (n: number) => `${n < 0 ? '- ' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
const blank = (v: string | undefined | null, w = 14) => (v && String(v).trim() ? esc(v) : `<span class="blank">${'&nbsp;'.repeat(w)}</span>`);
const salut = (e: Employee) => (e.gender === 'Female' ? (e.marital === 'Married' ? 'Mrs.' : 'Ms.') : e.gender === 'Male' ? 'Mr.' : '');
const salutHi = (e: Employee) => (e.gender === 'Female' ? 'श्रीमती/सुश्री' : 'श्री');
const relHi: Record<Employee['relation'], string> = { 'S/o': 'पुत्र', 'D/o': 'पुत्री', 'W/o': 'पत्नी' };
const fullName = (e: Employee) => `${salut(e)} ${e.name}`.trim();

export const COMPANY = {
  name: 'Heatronics Medical Devices Pvt. Ltd.',
  address: 'Plot No. 18, Sector 140A, Noida, Gautam Buddha Nagar, Uttar Pradesh 201301, India',
  cin: 'U31900UP2022PTC175309', gstin: '09AAGCH6109J1ZE', pan: 'AAGCH6109J',
  email: 'contact@heatronics.in', phone: '+91 99710 08734', web: 'heatronics.in', certs: 'ISO 13485 · CDSCO Class B · BIS IS 302',
  court: 'Gautam Buddha Nagar',
};

const CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'DM Sans', 'Noto Sans Devanagari', 'Nirmala UI', Arial, sans-serif; color: #1c1917; font-size: 10.5pt; line-height: 1.4; }
.page { width: 210mm; min-height: 297mm; padding: 12mm 16mm 20mm; position: relative; page-break-after: always; }
.page:last-child { page-break-after: auto; }
.lh { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #c2410c; padding-bottom: 8px; margin-bottom: 12px; }
.lh .brand { font-size: 22pt; font-weight: 800; letter-spacing: 0.04em; line-height: 1; }
.lh .brand small { display: block; font-size: 8pt; font-weight: 600; letter-spacing: 0.32em; margin-top: 4px; color: #57534e; }
.lh .addr { text-align: right; font-size: 8pt; color: #44403c; max-width: 95mm; line-height: 1.4; }
.foot { position: absolute; left: 16mm; right: 16mm; bottom: 8mm; border-top: 1px solid #d6d3d1; padding-top: 5px; font-size: 7.5pt; color: #57534e; display: flex; justify-content: space-between; }
h1 { font-size: 13pt; text-align: center; margin: 4px 0 10px; letter-spacing: 0.02em; }
h2 { font-size: 10.5pt; margin: 10px 0 4px; }
p { margin: 0 0 6px; }
ol, ul { margin: 0 0 8px; padding-left: 20px; }
li { margin-bottom: 2px; }
table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; font-size: 9.5pt; }
th, td { border: 1px solid #a8a29e; padding: 3px 6px; text-align: left; vertical-align: top; }
th { background: #f5f5f4; font-weight: 600; }
td.num, th.num { text-align: right; }
.kv td:first-child { width: 38%; color: #44403c; }
.meta { display: flex; justify-content: space-between; margin-bottom: 10px; }
.blank { border-bottom: 1px solid #44403c; display: inline-block; min-width: 30mm; }
.sign { display: flex; justify-content: space-between; margin-top: 18px; gap: 20px; break-inside: avoid; }
.sign div { min-width: 60mm; }
.sign .line { border-top: 1px solid #1c1917; padding-top: 4px; margin-top: 30px; }
.box { display: inline-block; width: 12px; height: 12px; border: 1px solid #1c1917; margin-right: 8px; vertical-align: middle; }
.note { font-size: 9pt; color: #57534e; }
.photo { float: right; width: 26mm; height: 32mm; border: 1px solid #a8a29e; font-size: 8pt; color: #78716c; display: flex; align-items: center; justify-content: center; margin: 0 0 8px 12px; }
@media screen { body { background: #e7e5e4; } .page { background: #fff; margin: 12px auto; box-shadow: 0 1px 4px rgba(0,0,0,.15); } }
`;

function letterhead(lang: Lang): string {
  return `<div class="lh"><div class="brand">HEATRONICS<small>MEDICAL DEVICES PVT. LTD.</small></div>
<div class="addr">${lang === 'hi' ? 'पंजीकृत कार्यालय एवं कारखाना' : 'Registered &amp; Works Office'}: ${esc(COMPANY.address)}<br>CIN: ${COMPANY.cin} · GSTIN: ${COMPANY.gstin} · PAN: ${COMPANY.pan}</div></div>`;
}
const footer = () => `<div class="foot"><span>${esc(COMPANY.certs)}</span><span>${COMPANY.email} · ${COMPANY.phone} · ${COMPANY.web}</span></div>`;
const page = (lang: Lang, body: string) => `<section class="page">${letterhead(lang)}${body}${footer()}</section>`;
const doc = (title: string, pages: string[]) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${pages.join('')}</body></html>`;

function metaLine(o: LetterOpts, lang: Lang, ref?: string) {
  return `<div class="meta"><span>${ref || o.ref ? `${lang === 'hi' ? 'संदर्भ' : 'Ref'}: ${esc(ref || o.ref)}` : ''}</span><span>${lang === 'hi' ? 'दिनांक' : 'Date'}: ${dateWords(o.date, lang)}</span></div>`;
}
function signBlock(o: LetterOpts, lang: Lang, employee?: Employee, empLabel?: string) {
  const co = `<div><p>${lang === 'hi' ? 'कृते' : 'For'} ${esc(COMPANY.name)}</p><div class="line">${esc(o.signatory)}<br>${esc(o.signTitle)}</div></div>`;
  const emp = employee ? `<div><p>&nbsp;</p><div class="line">${esc(employee.name)}<br>${esc(empLabel ?? (lang === 'hi' ? 'कर्मचारी के हस्ताक्षर / अंगूठा' : 'Signature / thumb impression of employee'))}</div></div>` : '';
  return `<div class="sign">${co}${emp}</div>`;
}
function addressBlock(e: Employee, lang: Lang) {
  return lang === 'hi'
    ? `<p>${salutHi(e)} ${esc(e.name)}<br>${relHi[e.relation]} ${blank(e.relative)}<br>${blank(e.presentAddress, 30)}</p>`
    : `<p>${esc(fullName(e))}<br>${esc(e.relation)} ${blank(e.relative)}<br>${blank(e.presentAddress, 30)}</p>`;
}
const pfRate = (o: LetterOpts) => (o.rules ?? DEFAULT_RULES).pfPct;
const esiRate = (o: LetterOpts) => (o.rules ?? DEFAULT_RULES).esiPct;

function ctcTable(e: Employee, o: LetterOpts) {
  const g = grossRate(e);
  const erPf = e.pfOn ? Math.round(e.basic * pfRate(o) / 100) : 0;
  const erEsi = e.esiOn ? Math.ceil(e.basic * 3.25 / 100) : 0;
  const eePf = e.pfOn ? Math.round(e.basic * pfRate(o) / 100) : 0;
  const eeEsi = e.esiOn ? Math.ceil(e.basic * esiRate(o) / 100) : 0;
  const row = (l: string, m: number, strong = false) => `<tr${strong ? ' style="font-weight:600"' : ''}><td>${l}</td><td class="num">${inr(m)}</td><td class="num">${inr(m * 12)}</td></tr>`;
  return `<table><tr><th>Particulars</th><th class="num">Monthly</th><th class="num">Annual</th></tr>
${row('Basic salary', e.basic)}${row('House rent allowance', e.hra)}${row('Conveyance', e.conv)}${row('Special allowance', e.other)}
${row('Fixed salary (gross)', g, true)}${row('Employer PF share', erPf)}${row('Employer ESI share', erEsi)}${row('Cost to company (CTC)', g + erPf + erEsi, true)}
${row('Less: employee PF', -eePf)}${row('Less: employee ESI', -eeEsi)}${row('Net pay (before TDS and advances)', g - eePf - eeEsi, true)}</table>
<p class="note">PF and ESI as they apply. Monthly pay is for the paid days of the month. Your salary is confidential.</p>`;
}

// ---------- Letters ----------
type Builder = (e: Employee, o: LetterOpts, lang: Lang) => string;

const checklist: Builder = (e, o, lang) => {
  const kinds = requiredDocs(e);
  const opt = ['education', 'prev-relieving', 'prev-payslips', 'resume'] as const;
  const hi: Record<string, string> = {
    photo: 'पासपोर्ट साइज फोटो (2)', aadhaar: 'आधार कार्ड (स्वयं प्रमाणित)', pan: 'पैन कार्ड (स्वयं प्रमाणित)', bank: 'कैंसल चेक या पासबुक का पहला पेज', address: 'पते का प्रमाण',
    application: 'नौकरी का आवेदन पत्र (हस्ताक्षर सहित)', 'appointment-signed': 'नियुक्ति पत्र की हस्ताक्षरित प्रति', 'joining-report': 'जॉइनिंग रिपोर्ट (हस्ताक्षर सहित)',
    nomination: 'नामांकन फॉर्म (हस्ताक्षर सहित)', 'pf-form-11': 'पीएफ फॉर्म 11', 'pf-form-2': 'पीएफ फॉर्म 2 (नामांकन)', 'esic-form-1': 'ईएसआईसी फॉर्म 1', 'gratuity-form-f': 'ग्रेच्युटी फॉर्म F',
    education: 'शैक्षिक प्रमाण पत्र', 'prev-relieving': 'पिछली नौकरी का रिलीविंग पत्र', 'prev-payslips': 'पिछली 3 सैलरी स्लिप', resume: 'बायोडाटा',
  };
  const li = (k: string, done: boolean) => `<li style="list-style:none;margin-left:-20px"><span class="box">${done ? '✓' : ''}</span>${lang === 'hi' ? hi[k] ?? docLabel(k as never) : esc(docLabel(k as never))}</li>`;
  const have = new Set(e.docs.map((d) => d.kind));
  return page(lang, `${metaLine(o, lang)}<h1>${lang === 'hi' ? 'जॉइनिंग चेकलिस्ट' : 'JOINING CHECKLIST'}</h1>
<table class="kv"><tr><td>${lang === 'hi' ? 'नाम' : 'Name'}</td><td>${esc(e.name)}</td></tr><tr><td>${lang === 'hi' ? 'कर्मचारी कोड' : 'Employee code'}</td><td>${esc(e.code)}</td></tr>
<tr><td>${lang === 'hi' ? 'पद' : 'Post'}</td><td>${blank(e.designation)}</td></tr><tr><td>${lang === 'hi' ? 'जॉइनिंग की तारीख' : 'Date of joining'}</td><td>${dateWords(e.doj, lang)}</td></tr></table>
<h2>${lang === 'hi' ? 'ज़रूरी दस्तावेज़' : 'Must have'}</h2><ul>${kinds.map((k) => li(k, have.has(k))).join('')}</ul>
<h2>${lang === 'hi' ? 'अगर हैं तो दें' : 'If the person has them'}</h2><ul>${opt.map((k) => li(k, have.has(k))).join('')}</ul>
<p class="note">${lang === 'hi' ? 'सभी फोटोकॉपी पर स्वयं हस्ताक्षर करें। जाँच के लिए मूल दस्तावेज़ साथ लाएँ।' : 'Sign every photocopy yourself. Bring the originals for checking.'}</p>
${signBlock({ ...o, signatory: lang === 'hi' ? 'एचआर' : 'HR', signTitle: lang === 'hi' ? 'जाँच की' : 'Checked by' }, lang, e)}`);
};

const application: Builder = (e, o, lang) => {
  const H = lang === 'hi';
  const t = (en: string, hi: string) => (H ? hi : en);
  const kv = (l: string, v: string) => `<tr><td>${l}</td><td>${v}</td></tr>`;
  const edu = e.education.length ? e.education.map((x) => `<tr><td>${esc(x.exam)}</td><td>${esc(x.board)}</td><td>${esc(x.year)}</td><td>${esc(x.marks)}</td></tr>`).join('') : '<tr><td>&nbsp;</td><td></td><td></td><td></td></tr>'.repeat(2);
  const jobs = e.prevJobs.length ? e.prevJobs.map((x) => `<tr><td>${esc(x.employer)}</td><td>${esc(x.post)}</td><td>${esc(x.from)} – ${esc(x.to)}</td><td>${esc(x.salary)}</td><td>${esc(x.reason)}</td></tr>`).join('') : '<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td></tr>'.repeat(2);
  const terms = H ? [
    `प्रोबेशन ${e.probationMonths} महीने का है। लिखित पुष्टि के बाद ही नौकरी स्थायी होगी।`,
    `नौकरी छोड़ने के लिए ${e.noticeDays} दिन का लिखित नोटिस दें, या उतने दिन का वेतन कटेगा। कंपनी भी उतना ही नोटिस देगी।`,
    'बिना अनुमति लगातार 8 दिन गैरहाज़िर रहने पर नाम हाज़िरी रजिस्टर से हटाया जा सकता है।',
    'कंपनी की जानकारी और राज़ किसी को न बताएँ।',
    'पता या मोबाइल नंबर बदलने पर एचआर को तुरंत बताएँ।',
    'कंपनी के नियम, छुट्टी नीति और आचार संहिता का पालन करें। सेवानिवृत्ति की आयु 58 वर्ष है।',
  ] : [
    `The first ${e.probationMonths} months are probation. The job is permanent only when confirmed in writing.`,
    `To leave, give ${e.noticeDays} days' notice in writing, or pay for the days not served. The company gives the same notice.`,
    'Absence for 8 days in a row without leave can remove the name from the attendance register.',
    'Do not share company information or secrets with anyone.',
    'Tell HR at once when your address or mobile number changes.',
    'Follow the company rules, the leave policy and the code of conduct. The retirement age is 58 years.',
  ];
  return [
  page(lang, `${metaLine(o, lang)}<div class="photo">${t('Photo', 'फोटो')}</div><h1>${t('APPLICATION FOR EMPLOYMENT', 'नौकरी के लिए आवेदन पत्र')}</h1>
<table class="kv">
${kv(t('Name (as on Aadhaar)', 'नाम (आधार के अनुसार)'), esc(e.name))}
${kv(t("Father's / husband's name", 'पिता / पति का नाम'), blank(e.relative))}
${kv(t('Date of birth', 'जन्म तिथि'), dateWords(e.dob, lang))}
${kv(t('Gender / marital status', 'लिंग / वैवाहिक स्थिति'), `${blank(e.gender, 6)} / ${blank(e.marital, 6)}`)}
${kv(t('Mobile / email', 'मोबाइल / ईमेल'), `${blank(e.phone)} / ${blank(e.email)}`)}
${kv(t('Present address', 'वर्तमान पता'), blank(e.presentAddress, 30))}
${kv(t('Permanent address', 'स्थायी पता'), blank(e.permanentAddress, 30))}
${kv(t('Aadhaar (last 4) / PAN', 'आधार (अंतिम 4) / पैन'), `${e.aadhaarLast4 ? `XXXX XXXX ${esc(e.aadhaarLast4)}` : blank('')} / ${blank(e.pan)}`)}
${kv(t('PF UAN / ESIC number (if any)', 'पीएफ यूएएन / ईएसआईसी नंबर (यदि हो)'), `${blank(e.uan)} / ${blank(e.esicNo)}`)}
${kv(t('Blood group / emergency contact', 'ब्लड ग्रुप / आपात संपर्क'), `${blank(e.bloodGroup, 4)} / ${blank(`${e.emergencyName} ${e.emergencyPhone}`.trim())}`)}
${kv(t('Post applied for', 'पद'), blank(e.designation))}
${kv(t('Languages known', 'भाषाएँ'), blank(e.languages))}
</table>
<h2>${t('Education', 'शिक्षा')}</h2><table><tr><th>${t('Exam', 'परीक्षा')}</th><th>${t('Board / university', 'बोर्ड / विश्वविद्यालय')}</th><th>${t('Year', 'वर्ष')}</th><th>${t('Marks / division', 'अंक / श्रेणी')}</th></tr>${edu}</table>
<h2>${t('Experience', 'अनुभव')}</h2><table><tr><th>${t('Employer', 'कंपनी')}</th><th>${t('Post', 'पद')}</th><th>${t('Period', 'अवधि')}</th><th>${t('Salary', 'वेतन')}</th><th>${t('Reason for leaving', 'छोड़ने का कारण')}</th></tr>${jobs}</table>
`),
    page(lang, `<p><b>${esc(e.name)}</b> · ${esc(e.code)}</p><h2>${t('Terms of employment', 'नौकरी की शर्तें')}</h2><ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
<h2>${t('Declaration', 'घोषणा')}</h2><p>${t('I declare that the details above are true. I have read the terms and I accept them. If any detail is false, the company can end my service without notice.', 'मैं घोषणा करता/करती हूँ कि ऊपर दी गई जानकारी सही है। मैंने शर्तें पढ़ ली हैं और मुझे स्वीकार हैं। कोई जानकारी गलत पाई गई तो कंपनी बिना नोटिस के मेरी सेवा समाप्त कर सकती है।')}</p>
${signBlock(o, lang, e)}`),
  ].join('');
};

const offer: Builder = (e, o, lang) => {
  const g = grossRate(e);
  if (lang === 'hi') return page(lang, `${metaLine(o, lang, `HMDPL/HR/OL/${e.code}`)}${addressBlock(e, lang)}
<p><b>विषय: ${blank(e.designation)} पद के लिए ऑफ़र पत्र</b></p>
<p>प्रिय ${esc(e.name)},</p>
<p>आपके आवेदन और इंटरव्यू के आधार पर हम आपको ${esc(COMPANY.name)} में <b>${blank(e.designation)}</b> के पद का ऑफ़र देते हैं।</p>
<ol><li>मासिक सकल वेतन: <b>${inr(g)}</b> (${esc(rupeesInWords(g))} रुपये)। वेतन का विवरण नियुक्ति पत्र में होगा।</li>
<li>जॉइनिंग की तारीख: <b>${dateWords(e.doj, lang)}</b>। कार्यस्थल: नोएडा कारखाना / कार्यालय।</li>
<li>प्रोबेशन: ${e.probationMonths} महीने। नोटिस अवधि: ${e.noticeDays} दिन (दोनों तरफ़ से)।</li>
<li>पीएफ, ईएसआई और टीडीएस नियम के अनुसार कटेंगे।</li>
<li>जॉइनिंग के दिन चेकलिस्ट के सभी दस्तावेज़ लाएँ।</li>
<li>दी गई कोई जानकारी गलत पाई गई तो यह ऑफ़र रद्द हो जाएगा।</li></ol>
<p>स्वीकृति के लिए इस पत्र की एक प्रति पर हस्ताक्षर करके वापस दें।</p>${signBlock(o, lang, e, 'स्वीकार: कर्मचारी के हस्ताक्षर')}`);
  return page(lang, `${metaLine(o, lang, `HMDPL/HR/OL/${e.code}`)}${addressBlock(e, lang)}
<p><b>Subject: Offer of employment as ${blank(e.designation)}</b></p>
<p>Dear ${esc(e.name)},</p>
<p>After your application and interview, we offer you the post of <b>${blank(e.designation)}</b> in the ${esc(e.department || 'Production')} department of ${esc(COMPANY.name)}.</p>
<ol><li>Monthly gross salary: <b>${inr(g)}</b> (Rupees ${esc(rupeesInWords(g))} only). The appointment letter gives the full salary table.</li>
<li>Date of joining: <b>${dateWords(e.doj)}</b>. Place of work: Noida ${e.site === 'office' ? 'office' : 'factory'}.</li>
<li>Probation: ${e.probationMonths} months. Notice period: ${e.noticeDays} days on each side.</li>
<li>PF, ESI and TDS are deducted as the law requires.</li>
<li>Bring every document on the joining checklist on the first day.</li>
<li>This offer ends if any detail or document you give is found false.</li></ol>
<p>Sign the copy of this letter and give it back to accept the offer.</p>${signBlock(o, lang, e, 'Accepted: signature of the candidate')}`);
};

const appointment: Builder = (e, o) => {
  const terms = [
    `Your monthly gross salary is ${inr(grossRate(e))} (Rupees ${rupeesInWords(grossRate(e))} only). The salary table is in Annexure I.`,
    `You are on probation for ${e.probationMonths} months from the date of joining. The company can extend it by 3 months. You are confirmed only in writing. During probation either side can end the employment with ${Math.min(e.noticeDays, 15)} days' notice.`,
    `After confirmation, either side can end the employment with ${e.noticeDays} days' notice in writing, or salary for the days not served.`,
    'Working hours are 9:30 am to 6:30 pm, Monday to Saturday, unless your shift says otherwise. Leave and holidays are as per the company leave policy.',
    'PF, ESI, professional tax and TDS are deducted as the law requires. Bonus is paid as per the Payment of Bonus Act, 1965.',
    'Do not share any company information, design, formula, price or customer detail with anyone, during or after your employment.',
    'Take care of company property given to you. Return it when you leave. The company can recover the value of property not returned.',
    'Do not take any other job or business while you work with us.',
    'The company can end your employment without notice for misconduct, a false statement, a criminal conviction, or absence for 8 days in a row without leave.',
    'The company can transfer you to any of its units or offices in India. Your salary stays the same.',
    'Tell HR in writing when your address or civil status changes.',
    'The retirement age is 58 years.',
    `Any dispute goes to the courts at ${COMPANY.court} only.`,
  ];
  return [
    page('en', `${metaLine(o, 'en', `HMDPL/HR/AL/${e.code}`)}${addressBlock(e, 'en')}
<p><b>Subject: Appointment as ${blank(e.designation)}</b></p>
<p>Dear ${esc(e.name)},</p>
<p>We are pleased to appoint you as <b>${blank(e.designation)}</b> (${esc(e.grade)}) in the ${esc(e.department || 'Production')} department from <b>${dateWords(e.doj)}</b>, employee code <b>${esc(e.code)}</b>, on these terms:</p>
<ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
<p>Sign the copy of this letter to accept these terms, and give your joining report.</p>
${signBlock(o, 'en', e, 'I accept these terms: signature of employee')}`),
    page('en', `<h1>ANNEXURE I: SALARY STRUCTURE</h1><table class="kv"><tr><td>Name</td><td>${esc(e.name)}</td></tr><tr><td>Employee code</td><td>${esc(e.code)}</td></tr>
<tr><td>Designation</td><td>${blank(e.designation)}</td></tr><tr><td>Date of joining</td><td>${dateWords(e.doj)}</td></tr></table>${ctcTable(e, o)}
${signBlock(o, 'en', e, 'I accept: signature of employee')}`),
  ].join('');
};

const joiningReport: Builder = (e, o, lang) => page(lang, lang === 'hi'
  ? `${metaLine(o, lang)}<h1>जॉइनिंग रिपोर्ट</h1><p>सेवा में,<br>प्रबंधक, ${esc(COMPANY.name)}<br>${esc(COMPANY.address)}</p>
<p>महोदय,</p><p>मेरे आवेदन और इंटरव्यू के संदर्भ में, मैं ${esc(e.name)} ${relHi[e.relation]} ${blank(e.relative)}, आज दिनांक ${dateWords(e.doj, lang)} को ${blank(e.designation)} के पद पर ${esc(e.department || 'उत्पादन')} विभाग में अपनी ड्यूटी जॉइन करता/करती हूँ।</p>
<p>कर्मचारी कोड: ${esc(e.code)}</p>${signBlock(o, lang, e)}`
  : `${metaLine(o, lang)}<h1>JOINING REPORT</h1><p>To<br>The Manager, ${esc(COMPANY.name)}<br>${esc(COMPANY.address)}</p>
<p>Dear Sir / Madam,</p><p>With reference to my application and interview, I, ${esc(e.name)}, ${esc(e.relation)} ${blank(e.relative)}, report for duty today, ${dateWords(e.doj)}, as ${blank(e.designation)} in the ${esc(e.department || 'Production')} department.</p>
<p>Employee code: ${esc(e.code)}</p>${signBlock(o, lang, e)}`);

const nomination: Builder = (e, o, lang) => {
  const H = lang === 'hi';
  const rows = (e.nominees.length ? e.nominees : [{ name: '', relation: '', dob: '', share: 100, address: '' }])
    .map((n) => `<tr><td>${blank(n.name)}</td><td>${blank(n.relation, 8)}</td><td>${n.dob ? dateWords(n.dob, lang) : blank('', 8)}</td><td class="num">${n.share || ''} %</td><td>${blank(n.address, 16)}</td></tr>`).join('');
  return page(lang, `${metaLine(o, lang)}<h1>${H ? 'नामांकन फॉर्म' : 'NOMINATION FORM'}</h1>
<p>${H ? `मैं, ${esc(e.name)} (कर्मचारी कोड ${esc(e.code)}), अनुरोध करता/करती हूँ कि मेरी मृत्यु होने पर मेरा बकाया वेतन और न ली गई छुट्टियों का वेतन नीचे दिए गए व्यक्ति(यों) को दिया जाए:` : `I, ${esc(e.name)} (employee code ${esc(e.code)}), ask that in the event of my death, my unpaid wages and pay for leave not taken be paid to:`}</p>
<table><tr><th>${H ? 'नामित व्यक्ति' : 'Nominee'}</th><th>${H ? 'संबंध' : 'Relation'}</th><th>${H ? 'जन्म तिथि' : 'Date of birth'}</th><th class="num">${H ? 'हिस्सा' : 'Share'}</th><th>${H ? 'पता' : 'Address'}</th></tr>${rows}</table>
<h2>${H ? 'गवाह' : 'Witnesses'}</h2><table><tr><th>${H ? 'नाम' : 'Name'}</th><th>${H ? 'हस्ताक्षर' : 'Signature'}</th></tr><tr><td>1.&nbsp;</td><td></td></tr><tr><td>2.&nbsp;</td><td></td></tr></table>
${signBlock(o, lang, e)}`);
};

const pfEsi: Builder = (e, o) => {
  const kv = (l: string, v: string) => `<tr><td>${l}</td><td>${v}</td></tr>`;
  return page('en', `${metaLine(o, 'en')}<h1>PF AND ESI DETAILS: NEW EMPLOYEE</h1><p>For Jitin &amp; Co. Register this employee for PF (UAN) and ESIC from the date of joining.</p>
<table class="kv">${kv('Employee code', esc(e.code))}${kv('Name (as on Aadhaar)', esc(e.name))}${kv("Father's / husband's name", blank(e.relative))}
${kv('Gender / date of birth', `${blank(e.gender, 6)} / ${dateWords(e.dob)}`)}${kv('Marital status', blank(e.marital, 8))}${kv('Mobile / email', `${blank(e.phone)} / ${blank(e.email)}`)}
${kv('Aadhaar', `XXXX XXXX ${blank(e.aadhaarLast4, 4)} (copy attached)`)}${kv('PAN', blank(e.pan))}${kv('Bank / account / IFSC', `${blank(e.bankName)} / ${blank(e.account)} / ${blank(e.ifsc)}`)}
${kv('Date of joining', dateWords(e.doj))}${kv('Designation / grade', `${blank(e.designation)} / ${esc(e.grade)}`)}${kv('Gross / basic per month', `${inr(grossRate(e))} / ${inr(e.basic)}`)}
${kv('PF', e.pfOn ? 'Yes' : 'No')}${kv('Old UAN (if any)', blank(e.uan))}${kv('ESI', e.esiOn ? 'Yes' : 'No')}${kv('Old ESIC number (if any)', blank(e.esicNo))}
${kv('Present address', blank(e.presentAddress, 30))}${kv('Permanent address', blank(e.permanentAddress, 30))}
${kv('Nominee(s)', e.nominees.length ? e.nominees.map((n) => `${esc(n.name)} (${esc(n.relation)}, ${n.share} %)`).join('; ') : blank(''))}</table>
<p class="note">Attached: Aadhaar, PAN, bank proof, photo, signed PF Form 11, PF Form 2 and ESIC Form 1 (print the blank forms from the joining kit).</p>
${signBlock({ ...o, signatory: 'HR', signTitle: 'Sent by' }, 'en')}`);
};

const confirmation: Builder = (e, o) => {
  const on = e.confirmedOn || addDays(e.doj, Math.round(e.probationMonths * 30.44));
  return page('en', `${metaLine(o, 'en', `HMDPL/HR/CF/${e.code}`)}${addressBlock(e, 'en')}<p><b>Subject: Confirmation of employment</b></p><p>Dear ${esc(e.name)},</p>
<p>You joined us on ${dateWords(e.doj)} as ${blank(e.designation)}. You have completed your probation. We confirm your employment from <b>${dateWords(on)}</b>.</p>
<p>All other terms of your appointment letter stay the same. Your notice period is now ${e.noticeDays} days.</p><p>We wish you success with us.</p>${signBlock(o, 'en', e, 'Received: signature of employee')}`);
};

const probationExt: Builder = (e, o) => {
  const end = addDays(e.doj, Math.round(e.probationMonths * 30.44));
  const newEnd = addDays(end, 91);
  return page('en', `${metaLine(o, 'en', `HMDPL/HR/PE/${e.code}`)}${addressBlock(e, 'en')}<p><b>Subject: Extension of probation</b></p><p>Dear ${esc(e.name)},</p>
<p>Your probation ends on ${dateWords(end)}. The company extends it by 3 months, to <b>${dateWords(newEnd)}</b>.</p>
<p>Your manager will review your work during this time. All other terms of your employment stay the same.</p>
<p>Sign both copies of this letter. Keep one and give one back to HR.</p>${signBlock(o, 'en', e, 'Received: signature of employee')}`);
};

const exitOf = (e: Employee) => e.exit ?? { reason: 'resigned' as const, noticeOn: '', lastDay: '', remarks: '', elBalance: 0, bonusDue: 0, otherDue: 0, otherNote: '' };

const acceptance: Builder = (e, o) => {
  const x = exitOf(e);
  return page('en', `${metaLine(o, 'en', `HMDPL/HR/RA/${e.code}`)}${addressBlock(e, 'en')}<p><b>Subject: Acceptance of resignation</b></p><p>Dear ${esc(e.name)},</p>
<p>We have your resignation dated ${dateWords(x.noticeOn)}. The company accepts it. Your last working day is <b>${dateWords(x.lastDay)}</b>.</p>
<ol><li>Hand over your work to your manager before the last day.</li><li>Return all company property and get the no dues form signed.</li><li>Your full and final settlement is paid after the no dues form is complete.</li></ol>
${signBlock(o, 'en', e, 'Received: signature of employee')}`);
};

const noDues: Builder = (e, o, lang) => {
  const x = exitOf(e);
  const H = lang === 'hi';
  const hiDept: Record<string, string> = { accounts: 'लेखा विभाग', stores: 'स्टोर और उत्पादन', it: 'आईटी', admin: 'प्रशासन', manager: 'रिपोर्टिंग मैनेजर', hr: 'एचआर' };
  return page(lang, `${metaLine(o, lang)}<h1>${H ? 'नो ड्यूज़ फॉर्म' : 'NO DUES FORM'}</h1>
<table class="kv"><tr><td>${H ? 'नाम / कोड' : 'Name / code'}</td><td>${esc(e.name)} / ${esc(e.code)}</td></tr><tr><td>${H ? 'पद / विभाग' : 'Post / department'}</td><td>${blank(e.designation)} / ${esc(e.department)}</td></tr>
<tr><td>${H ? 'नोटिस की तारीख / अंतिम दिन' : 'Notice date / last day'}</td><td>${dateWords(x.noticeOn, lang)} / ${dateWords(x.lastDay, lang)}</td></tr></table>
<table><tr><th>${H ? 'विभाग' : 'Department'}</th><th>${H ? 'जाँच' : 'Check'}</th><th>${H ? 'बकाया (यदि कोई)' : 'Dues, if any'}</th><th>${H ? 'हस्ताक्षर और तारीख' : 'Signature and date'}</th></tr>
${NO_DUES.map((d) => `<tr><td>${H ? hiDept[d.id] : esc(d.label)}</td><td>${esc(d.check)}${x.noDues?.[d.id] ? ' ✓' : ''}</td><td style="width:22%"></td><td style="width:24%"></td></tr>`).join('')}</table>
${signBlock({ ...o, signatory: 'HR', signTitle: H ? 'एचआर' : 'HR' }, lang, e)}`);
};

const fnfStatement: Builder = (e, o) => {
  const x = exitOf(e), f = o.fnf;
  const sy = serviceYears(e.doj, x.lastDay);
  const rows = (ls: { label: string; amount: number; note?: string }[]) => ls.map((l) => `<tr><td>${esc(l.label)}${l.note ? `<br><span class="note">${esc(l.note)}</span>` : ''}</td><td class="num">${inr(l.amount)}</td></tr>`).join('') || '<tr><td>None</td><td class="num">₹0</td></tr>';
  return page('en', `${metaLine(o, 'en', `HMDPL/HR/FNF/${e.code}`)}<h1>FULL AND FINAL SETTLEMENT STATEMENT</h1>
<table class="kv"><tr><td>Name / code</td><td>${esc(e.name)} / ${esc(e.code)}</td></tr><tr><td>Post</td><td>${blank(e.designation)}</td></tr>
<tr><td>Date of joining / last day</td><td>${dateWords(e.doj)} / ${dateWords(x.lastDay)}</td></tr><tr><td>Service</td><td>${sy.years} year(s) ${sy.months} month(s)</td></tr>
<tr><td>Reason</td><td>${esc(x.reason)}</td></tr><tr><td>Monthly gross / basic</td><td>${inr(grossRate(e))} / ${inr(e.basic)}</td></tr></table>
<h2>A. To pay</h2><table><tr><th>Item</th><th class="num">Amount</th></tr>${rows(f?.pay ?? [])}<tr style="font-weight:600"><td>Total A</td><td class="num">${inr(f?.totalPay ?? 0)}</td></tr></table>
<h2>B. To recover</h2><table><tr><th>Item</th><th class="num">Amount</th></tr>${rows(f?.recover ?? [])}<tr style="font-weight:600"><td>Total B</td><td class="num">${inr(f?.totalRecover ?? 0)}</td></tr></table>
<p><b>Net ${(f?.net ?? 0) >= 0 ? 'payable to the employee' : 'recoverable from the employee'}: ${inr(Math.abs(f?.net ?? 0))}</b> (Rupees ${esc(rupeesInWords(f?.net ?? 0))} only)</p>
${(f?.notes ?? []).length ? `<p class="note">${f!.notes.map(esc).join(' ')}</p>` : ''}
${signBlock(o, 'en', e, 'Checked and agreed: signature of employee')}`);
};

const fnfReceipt: Builder = (e, o, lang) => {
  const net = Math.max(0, o.fnf?.net ?? 0);
  return page(lang, lang === 'hi'
    ? `${metaLine(o, lang)}<h1>फुल एंड फाइनल रसीद</h1><p>मैं, ${esc(e.name)} (कर्मचारी कोड ${esc(e.code)}), ${esc(COMPANY.name)} से <b>${inr(net)}</b> (${esc(rupeesInWords(net))} रुपये) बैंक ट्रांसफ़र / चेक संख्या ${blank('', 12)} दिनांक ${blank('', 10)} से प्राप्त करता/करती हूँ।</p>
<p>यह मेरी नौकरी से जुड़ी सभी देय राशियों का पूरा और अंतिम भुगतान है। मैंने अपनी मर्ज़ी से नौकरी छोड़ी है। अब कंपनी पर मेरा कोई दावा बाकी नहीं है।</p>${signBlock(o, lang, e)}`
    : `${metaLine(o, lang)}<h1>FULL AND FINAL SETTLEMENT RECEIPT</h1><p>I, ${esc(e.name)} (employee code ${esc(e.code)}), have received <b>${inr(net)}</b> (Rupees ${esc(rupeesInWords(net))} only) from ${esc(COMPANY.name)} by bank transfer / cheque no. ${blank('', 12)} dated ${blank('', 10)}.</p>
<p>This is the full and final payment of all my dues for my employment, as in the full and final statement. I have no other claim on the company for wages, leave, bonus or anything else related to my employment.</p>${signBlock(o, lang, e)}`);
};

const relieving: Builder = (e, o) => {
  const x = exitOf(e);
  return page('en', `${metaLine(o, 'en', `HMDPL/HR/RL/${e.code}`)}${addressBlock(e, 'en')}<p><b>Subject: Relieving letter</b></p><p>Dear ${esc(e.name)},</p>
<p>This refers to your ${x.reason === 'resigned' ? `resignation dated ${dateWords(x.noticeOn)}` : 'separation from the company'}. You are relieved from your duties as ${blank(e.designation)} at the close of work on <b>${dateWords(x.lastDay)}</b>.</p>
<p>Your no dues are clear${x.settledOn ? ` and your full and final settlement was paid on ${dateWords(x.settledOn)}` : ''}. Your confidentiality duties under your appointment letter continue after you leave.</p>
<p>We thank you for your work and wish you success.</p>${signBlock(o, 'en')}`);
};

const experience: Builder = (e, o) => {
  const x = exitOf(e);
  const he = e.gender === 'Female' ? 'She' : e.gender === 'Male' ? 'He' : 'The employee';
  return page('en', `${metaLine(o, 'en', `HMDPL/HR/EX/${e.code}`)}<h1>TO WHOM IT MAY CONCERN</h1><h2 style="text-align:center">Experience certificate</h2>
<p>This is to certify that <b>${esc(fullName(e))}</b>, ${esc(e.relation)} ${blank(e.relative)}, worked with ${esc(COMPANY.name)} as <b>${blank(e.designation)}</b> in the ${esc(e.department || 'Production')} department from <b>${dateWords(e.doj)}</b> to <b>${dateWords(x.lastDay)}</b>.</p>
<p>${he} did the work given with care. We wish ${e.gender === 'Female' ? 'her' : e.gender === 'Male' ? 'him' : 'them'} success in the future.</p>${signBlock(o, 'en')}`);
};

const BUILDERS: Record<string, Builder> = {
  checklist, application, offer, appointment, 'joining-report': joiningReport, nomination, 'pf-esi': pfEsi, confirmation,
  'probation-extension': probationExt, 'resignation-acceptance': acceptance, 'no-dues': noDues, 'fnf-statement': fnfStatement, 'fnf-receipt': fnfReceipt,
  relieving, experience,
};

/** One letter as a full HTML page. */
export function letterHtml(id: string, lang: Lang, e: Employee, o: LetterOpts): string {
  const def = LETTERS.find((l) => l.id === id);
  const b = BUILDERS[id];
  if (!def || !b) throw new Error(`No letter ${id}.`);
  const l = def.langs.includes(lang) ? lang : 'en';
  return doc(`${def.title} · ${e.name}`, [b(e, o, l)]);
}

/** Several letters in one print job (the whole joining kit or exit pack). */
export function letterPack(ids: string[], lang: Lang, e: Employee, o: LetterOpts): string {
  const pages = ids.map((id) => {
    const def = LETTERS.find((l) => l.id === id);
    const b = BUILDERS[id];
    return def && b ? b(e, o, def.langs.includes(lang) ? lang : 'en') : '';
  }).filter(Boolean);
  return doc(`HR pack · ${e.name}`, pages);
}

/** Payslip for one month, on the letterhead. */
export function payslipHtml(e: Employee, r: import('./model').PayRow, month: string, o: LetterOpts): string {
  const [y, m] = month.split('-').map(Number);
  const row = (l: string, v: number) => `<tr><td>${l}</td><td class="num">${inr(v)}</td></tr>`;
  const body = `${metaLine(o, 'en')}<h1>PAYSLIP: ${MONTHS_EN[m - 1].toUpperCase()} ${y}</h1>
<table class="kv"><tr><td>Name / code</td><td>${esc(e.name)} / ${esc(e.code)}</td></tr><tr><td>Designation</td><td>${blank(e.designation)}</td></tr>
<tr><td>UAN / ESIC</td><td>${blank(e.uan)} / ${blank(e.esicNo)}</td></tr><tr><td>Bank account</td><td>${e.account ? `XXXX${esc(e.account.slice(-4))}` : blank('')}</td></tr>
<tr><td>Paid days</td><td>${r.att.pd} of ${r.days} (present ${r.att.wd}, weekly off ${r.att.wo}, holiday ${r.att.ho}, leave ${r.att.leave})</td></tr></table>
<div style="display:flex;gap:12px"><table><tr><th>Earnings</th><th class="num">₹</th></tr>${row('Basic', r.earned.basic)}${row('HRA', r.earned.hra)}${row('Conveyance', r.earned.conv)}${row('Other', r.earned.other)}${row('Overtime', r.inc)}${row('Arrear', r.arrear)}<tr style="font-weight:600"><td>Gross</td><td class="num">${inr(r.gross)}</td></tr></table>
<table><tr><th>Deductions</th><th class="num">₹</th></tr>${row('PF', r.pf)}${row('ESI', r.esi)}${row('Late coming', r.misc)}${row('Advance', r.advance)}${row('Other', r.otherDed)}<tr style="font-weight:600"><td>Total</td><td class="num">${inr(r.deductions)}</td></tr></table></div>
<p><b>Net pay: ${inr(r.net)}</b> (Rupees ${esc(rupeesInWords(r.net))} only)</p><p class="note">Codes used for attendance: ${Object.entries(CODE_LABEL).map(([k, v]) => `${k} = ${v}`).join(', ')}.</p>
<p class="note">This is a computer-made payslip. It needs no signature.</p>`;
  return doc(`Payslip ${month} · ${e.name}`, [page('en', body)]);
}

/** Off-roll cash pay sheet: one row a person (net, paid in cash, notes, signature / thumb), the withdrawal and the note count. */
export function cashSheetHtml(plan: CashPlan, monthLabel: string, o: LetterOpts & { withdrawnOn: string; bank: string }): string {
  const notesText = (n: Record<number, number>) => Object.entries(n).sort((a, b) => +b[0] - +a[0]).map(([d, k]) => `${k} × ₹${d}`).join(', ');
  const rows = plan.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.code)}</td><td>${esc(r.name)}</td><td class="num">${inr(r.net)}</td><td class="num"><b>${inr(r.pay)}</b></td><td style="font-size:8.5pt">${esc(notesText(r.notes))}</td><td style="width:28mm"></td></tr>`).join('');
  const body = `${metaLine(o, 'en')}<h1>OFF-ROLL WAGES PAID IN CASH: ${esc(monthLabel.toUpperCase())}</h1>
<p>Cash withdrawn from ${esc(o.bank || 'ICICI Bank')} on ${dateWords(o.withdrawnOn)}: <b>${inr(plan.total)}</b> (Rupees ${esc(rupeesInWords(plan.total))} only) for ${plan.people} people.</p>
<p class="note">Notes to take from the bank: ${esc(notesText(plan.notes))}. Pay is rounded to ₹10; the difference (${inr(plan.carry)} in all) is added to or taken from next month's pay.</p>
<table><tr><th>S.No.</th><th>EC</th><th>Name</th><th class="num">Net pay</th><th class="num">Paid</th><th>Notes</th><th>Signature / thumb</th></tr>${rows}
<tr style="font-weight:600"><td></td><td></td><td>Total</td><td class="num">${inr(plan.net)}</td><td class="num">${inr(plan.total)}</td><td></td><td></td></tr></table>
<div class="sign"><div><div class="line">Paid by (name and signature)</div></div><div><div class="line">Checked by ${esc(o.signatory)}</div></div></div>`;
  return doc(`Cash pay sheet ${monthLabel}`, [page('en', body)]);
}
