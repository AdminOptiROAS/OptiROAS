// Small structured-extraction calls on top of the assistants' answers (Claude, no web search).
// Used to (1) list every brand/store an answer recommends, in order, and (2) check what an answer says about the client's brand.
const MODEL = () => process.env.ANALYSIS_MODEL || process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';

async function claudeJson(prompt, maxTokens = 900) {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, system: 'You extract structured data from text. Reply with one JSON object and nothing else.', messages: [{ role: 'user', content: prompt }] })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `analysis HTTP ${r.status}`);
  const t = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const m = t.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : null;
}

// Every brand, store or retailer an answer recommends or names as an option, in order of first appearance.
export async function extractBrands(question, answer) {
  if (!answer || answer.length < 20) return [];
  const j = await claudeJson(`A shopper asked an AI assistant: "${question}"
Below is the assistant's answer. List every brand, store or online retailer that the answer recommends or names as an option to buy, in the order they first appear.
Write each name as it appears in the answer (keep Arabic names in Arabic). Use the brand name, not a full product model, unless only a model is given. Do not list websites that are only cited as sources.
JSON: {"brands":[{"name":"...","type":"brand"|"store"}]}

Answer:
${String(answer).slice(0, 6000)}`, 700);
  return ((j && j.brands) || []).filter(b => b && b.name).slice(0, 25).map(b => ({ name: String(b.name).slice(0, 80), type: b.type === 'store' ? 'store' : 'brand' }));
}

// What the answer says about the brand: one-line summary, sentiment, and factual claims checked against the brand's own facts.
export async function checkClaims({ brand, website, aliases = [], competitors = [], category, facts, country, question, answer, lang }) {
  if (!answer) return null;
  const L = lang === 'ar' ? 'Arabic' : 'English';
  const j = await claudeJson(`The brand being checked:
- Name: ${brand}${aliases.length ? ` (also written: ${aliases.slice(0, 8).join(', ')})` : ''}
- Website: ${website || '(not given)'}
- What it sells / industry: ${category || '(not given; infer from the facts and website if you can)'}
- Market: ${country}
- Its competitors: ${competitors.length ? competitors.join(', ') : '(not given)'}
Official facts provided by the brand (may be empty): ${facts ? String(facts).slice(0, 2000) : '(none provided)'}

An AI assistant was asked: "${question}"
Other companies can share or nearly share this name (in other countries or industries). Only information about THIS brand counts.
Decide which company the answer is describing, using the website, industry, market, competitors and facts above:
- "entity": "match" if the answer is about this brand; "other" if it is mainly about a different company with a similar name (for example another country or another industry); "unsure" if you can't tell.
- "other": when "entity" is "other" (or the answer mixes in another company), that company in a few words, e.g. "Kiteo, an Austrian lighting maker". Otherwise "".
- "confidence": 0 to 1, how sure you are about "entity".
- "summary": one sentence in ${L} describing how the answer presents ${brand}. If it describes a different company, say so.
- "sentiment": "positive", "neutral", "negative" or "mixed", about THIS brand only.
- "known": false if the answer says it doesn't know ${brand}, has no information, or only describes a different company; otherwise true.
- "claims": up to 6 factual claims the answer makes (prices, products, where to buy, branches, delivery, warranty, quality, reputation), in ${L}. For each:
  "about": "brand" if it is about this brand, "other" if it is about a different company, "unsure" if you can't tell;
  "other": for "other", which company, in a few words;
  "status": "matches" if it agrees with the official facts, "wrong" if it contradicts them, "unverified" if the facts don't cover it (a claim about a different company is never "wrong", use "unverified");
  "fix": for "wrong", what is actually correct according to the facts.
JSON: {"entity":"match","other":"","confidence":0.9,"summary":"","sentiment":"","known":true,"claims":[{"claim":"","about":"brand","other":"","status":"","fix":""}]}

Answer:
${String(answer).slice(0, 6000)}`, 1400);
  if (!j) return null;
  const S = ['positive', 'neutral', 'negative', 'mixed'], E = ['match', 'other', 'unsure'];
  const entity = E.includes(j.entity) ? j.entity : 'match', conf = Math.max(0, Math.min(1, Number(j.confidence) || 0));
  return {
    entity: entity === 'match' && conf && conf < 0.5 ? 'unsure' : entity, confidence: conf, other: String(j.other || '').slice(0, 120),
    summary: String(j.summary || '').slice(0, 400), sentiment: S.includes(j.sentiment) ? j.sentiment : 'neutral', known: entity === 'other' ? false : j.known !== false,
    claims: (j.claims || []).filter(c => c && c.claim).slice(0, 6).map(c => ({ claim: String(c.claim).slice(0, 300), about: ['brand', 'other', 'unsure'].includes(c.about) ? c.about : 'brand', other: c.other ? String(c.other).slice(0, 120) : '',
      status: c.about === 'other' ? 'unverified' : ['matches', 'wrong', 'unverified'].includes(c.status) ? c.status : 'unverified', fix: c.about !== 'other' && c.fix ? String(c.fix).slice(0, 300) : '' }))
  };
}
