// WhatsApp follow-ups for Kiteo leads (sent by /api/admin/whatsapp, one lead at a time, only when the owner triggers it).
// Templates must be approved in WhatsApp Manager first (names below). params fill {{1}}, {{2}}, ... in the template body.
//   kiteo_report_sent   (en, ar): {{1}} name, {{2}} business, {{3}} email the report went to · button: Book a 15-min call (Calendly)
//   kiteo_details_request (en, ar): {{1}} name · button: Visit kiteoai.com
export const LEADS = {
  'maqraa-kk': { name: 'علاء الخطيب', phone: '966560501483', lang: 'ar', template: 'kiteo_report_sent', params: ['الأستاذ علاء', 'مقرأة الملك خالد', 'alsomnbvvhjj@gmail.com'] },
  sinopec: { name: 'Parvez Miya', phone: '966535891240', lang: 'en', template: 'kiteo_report_sent', params: ['Parvez', 'Sinopec International (Middle East)', 'parvezbai123@gmail.com'] },
  nousahdblb: { name: 'Nousahdblb', phone: '918891264099', lang: 'en', template: 'kiteo_details_request', params: ['Nousahdblb'] },
  daniel: { name: 'Daniel kwasi Asiamah', phone: '966569331646', lang: 'en', template: 'kiteo_details_request', params: ['Daniel'] },
  sandeep: { name: 'Sandeep', phone: '966535270911', lang: 'en', template: 'kiteo_details_request', params: ['Sandeep'] },
  nadeem: { name: 'Nadeemkhan Khan', phone: '966559897490', lang: 'en', template: 'kiteo_details_request', params: ['Nadeem'] },
  jamil: { name: 'Jamil Ahamed Ahmed', phone: '966540812458', lang: 'en', template: 'kiteo_details_request', params: ['Jamil'] },
  iqbal: { name: 'Iqbal Khan', phone: '966598533963', lang: 'en', template: 'kiteo_details_request', params: ['Iqbal'] },
  kamal: { name: 'Kamal Uddin Kamal', phone: '966565369856', lang: 'en', template: 'kiteo_details_request', params: ['Kamal'] },
  gulmir: { name: 'Gul Mir Shah', phone: '971522037200', lang: 'en', template: 'kiteo_details_request', params: ['Gul Mir'] },
  samet: { name: 'Samet Amgto', phone: '966561606538', lang: 'en', template: 'kiteo_details_request', params: ['Samet'] },
  shamim: { name: 'Shamim', phone: '966577125639', lang: 'en', template: 'kiteo_details_request', params: ['Shamim'] },
  situm: { name: 'Situm', phone: '966563205709', lang: 'en', template: 'kiteo_details_request', params: ['Situm'] },
};
