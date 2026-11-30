// WhatsApp follow-ups for Kiteo leads (sent by /api/admin/whatsapp, one lead at a time, only when the owner triggers it).
// Templates must be approved in WhatsApp Manager first (names below). params fill {{1}}, {{2}}, ... in the template body.
//   kiteo_report_sent   (en, ar): {{1}} name, {{2}} business, {{3}} email the report went to · button: Book a 15-min call (Calendly)
//   kiteo_details_request (en, ar): {{1}} name · button: Visit kiteoai.com
// Already messaged by Ibrahim on WhatsApp (29-30 Nov), so not listed: Maqra'a, Nousahdblb, Daniel, Sandeep, Nadeem, Jamil (no WhatsApp), Iqbal.
export const LEADS = {
  sinopec: { name: 'Parvez Miya', phone: '966535891240', lang: 'en', template: 'kiteo_report_sent', params: ['Parvez', 'Sinopec International (Middle East)', 'parvezbai123@gmail.com'] },
  kamal: { name: 'Kamal Uddin Kamal', phone: '966565369856', lang: 'en', template: 'kiteo_details_request', params: ['Kamal'] },
  gulmir: { name: 'Gul Mir Shah', phone: '971522037200', lang: 'en', template: 'kiteo_details_request', params: ['Gul Mir'] },
  samet: { name: 'Samet Amgto', phone: '966561606538', lang: 'en', template: 'kiteo_details_request', params: ['Samet'] },
  shamim: { name: 'Shamim', phone: '966577125639', lang: 'en', template: 'kiteo_details_request', params: ['Shamim'] },
  situm: { name: 'Situm', phone: '966563205709', lang: 'en', template: 'kiteo_details_request', params: ['Situm'] },
  arif: { name: 'Arif', phone: '8801829474754', lang: 'en', template: 'kiteo_details_request', params: ['Arif'] },
};
