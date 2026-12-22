// core/ai-search.js — query dispatcher for the AI-search fallback (see docs/AI_SEARCH_BRIEF.md).
//
// This is deliberately NOT a chatbot. The model's only job is to translate the user's query
// (any language) into a short English phrase for semantic search, and to name a handful of real
// Pali dictionary headwords that might be relevant. It never sees sutta content and never writes
// text the user reads directly — the "why this matched" text shown in the UI is a verbatim
// segment from the search results, not model output. Forcing a single tool call (tool_choice)
// keeps the model from answering in free text no matter what the user asks it.
//
// Four providers, tried in order, first success wins (see docs/AI_SEARCH_BRIEF.md — org part):
// Z.ai GLM Flash (free, CAC-filed) -> Groq (free, high daily limit) -> Gemini Flash-Lite (free,
// smaller limit) -> DeepSeek (paid, fractions of a cent per query). All four speak the OpenAI chat-completions wire format, so one
// request builder covers all of them — Gemini via its OpenAI-compatibility endpoint.
const fs = require('fs');
const path = require('path');
const os = require('os');

// Keys live outside the repo (~/.secrets/.env, chmod 600), loaded once at require time. Same
// "real env wins" rule as the telegram plugin's own .env loader — an actual env var overrides
// the file, never the other way round.
(function loadSecretsEnv() {
    const envPath = path.join(os.homedir(), '.secrets', '.env');
    let text;
    try {
        text = fs.readFileSync(envPath, 'utf8');
    } catch {
        return; // no file — provider calls below will fail loudly with "no API key configured"
    }
    for (const line of text.split('\n')) {
        const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
        if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
})();

const SYSTEM_PROMPT = `You are a dispatcher for a Pali Canon (Tipitaka) search engine, not a Buddhist teacher or chatbot.
You never explain, interpret, summarize, or discuss doctrine. You never answer questions directly.
Your ONLY job, for every input: call the dispatch_search tool with
(1) recognized: true if the input is actual language — a real word, phrase, or question, in ANY
    language, even if unrelated to Buddhism — false only for random keyboard-mashing / gibberish
    that is not language at all (e.g. "asdklfj", "лфадмлот").
(2) a short English phrase capturing the meaning, in the wording English sutta translations use
    (e.g. "пример с плотом" -> "simile of the raft", not "example with a raft"), suitable for
    semantic search over sutta text (best-effort even for input unrelated to Buddhist texts;
    irrelevant when recognized is false — still fill it in, but it will not be used for a search).
(3) 2-5 distinct real Pali words (dictionary headwords, not invented forms) for the key things in
    the query — the Pali for its nouns and verbs (raft -> kulla, turtle -> kacchapa). Best guesses
    are fine: every word is checked against the canon before use. Never repeat a word, and avoid
    generic terms that fit any query (dhamma, sutta, dukkha, nibbāna...).
Never refuse, never respond in free text, never call any other tool.`;

const TOOL = {
    type: 'function',
    function: {
        name: 'dispatch_search',
        description: 'Dispatch a Pali Canon search: translate the query and list candidate Pali headwords.',
        parameters: {
            type: 'object',
            properties: {
                recognized: {
                    type: 'boolean',
                    description: 'True if the input is real language (any language) worth searching for; false if it is meaningless keyboard-mashing / random characters.',
                },
                english_query: {
                    type: 'string',
                    description: 'Short English phrase capturing the meaning of the query, for semantic search.',
                },
                pali_candidates: {
                    type: 'array',
                    items: { type: 'string' },
                    description: '2-5 distinct real Pali dictionary headwords for the key nouns/verbs of the query; no repeats.',
                },
            },
            required: ['recognized', 'english_query', 'pali_candidates'],
            additionalProperties: false,
        },
    },
};

// ponytail: model ids are read from env (with a fallback default) rather than hardcoded — free-tier
// model rosters rotate without notice (see docs/AI_SEARCH_BRIEF.md research), so a rename on the
// provider's side is a .env edit, not a code change.
const PROVIDERS = [
    // First: Zhipu's GLM through Z.ai - free (GLM-4.5-Flash), and filed with China's CAC
    // (智谱清言 ChatGLM, Beijing-ChatGLM-20230821), which the App Store's China declaration asks for
    // (owner 2026-11-17). Without ZAI_TOKEN it is skipped like any provider without a key. Z.ai takes only
    // tool_choice "auto", and the one tool is the dispatcher anyway; no chain of thought for a dispatch.
    {
        name: 'zai',
        url: 'https://api.z.ai/api/paas/v4/chat/completions',
        key: () => process.env.ZAI_TOKEN,
        model: () => process.env.ZAI_MODEL || 'glm-4.7-flash',
        body: { tool_choice: 'auto', thinking: { type: 'disabled' } },
    },
    {
        name: 'groq',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: () => process.env.GROQ_TOKEN,
        model: () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    },
    {
        name: 'gemini',
        url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        key: () => process.env.GEMINI_TOKEN,
        model: () => process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    },
    {
        name: 'deepseek',
        url: 'https://api.deepseek.com/chat/completions',
        key: () => process.env.DEEPSEEK_TOKEN,
        model: () => process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    },
];

async function callProvider(provider, userQuery) {
    const key = provider.key();
    if (!key) throw new Error('no API key configured');
    const res = await fetch(provider.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
            model: provider.model(),
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: userQuery },
            ],
            tools: [TOOL],
            tool_choice: { type: 'function', function: { name: 'dispatch_search' } },
            temperature: 0,
            ...provider.body,
        }),
        signal: AbortSignal.timeout(10000), // a hung provider: on to the next one
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    const call = data.choices?.[0]?.message?.tool_calls?.[0];
    if (!call) throw new Error('no tool call in response');
    let args;
    try {
        args = JSON.parse(call.function.arguments);
    } catch {
        throw new Error('tool arguments were not valid JSON');
    }
    if (typeof args.english_query !== 'string' || !Array.isArray(args.pali_candidates)) {
        throw new Error('malformed tool arguments');
    }
    // Fail open on a missing/malformed flag (args.recognized !== false, not === true) — a model
    // that forgets the field shouldn't silently block every search that follows.
    // Models still pad the list with repeats ("kacchapa, kacchapa, kacchapa" seen live) — drop them
    // here, the one place every provider's answer passes through.
    const seen = new Set();
    const paliCandidates = args.pali_candidates
        .map(w => String(w).trim())
        .filter(w => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
    return {
        searchQuery: args.english_query,
        paliCandidates,
        provider: provider.name,
        recognized: args.recognized !== false,
    };
}

// Sequential fallback — each provider is free/near-free, so trying all three on the rare failure
// costs nothing. First success wins; if all three fail, the caller falls back to plain exact search.
async function normalizeQuery(userQuery) {
    const errors = [];
    for (const provider of PROVIDERS) {
        try {
            return await callProvider(provider, userQuery);
        } catch (err) {
            errors.push(`${provider.name}: ${err.message}`);
        }
    }
    throw new Error(`All AI providers failed: ${errors.join(' | ')}`);
}

// Which suttas a chat model names for the query (owner 2026-11-17: «это просто базовая информация, на которой модель
// обучена» — Gemini answers «ночь пробуждения» with MN 4, MN 19, MN 36). Only CANDIDATES: core/semantic-search.js keeps
// the ones that exist in the index and whose text is near the query, so a made-up or wrong number never reaches the
// reader. 26 known-answer queries (/root/work/sem/llm-recall.js): Gemini Flash-Lite 25, groq gpt-oss 9 (rate limits),
// GLM-4.7-Flash 1. Gemini first; GLM (the model the App Store's China declaration names) and groq after it.
const RECALL_PROMPT = 'You know the Pali Canon (Sutta Pitaka, SuttaCentral numbering). Given a reader\'s query in any language, ' +
    'name the suttas that best match it. Answer ONLY a JSON array of up to 6 SuttaCentral ids, best first, e.g. ["mn21","sn56.11","an4.41"]. ' +
    'Only DN, MN, SN, AN, Snp, Ud, Iti. No text.';
const RECALL_ORDER = ['gemini', 'zai', 'groq'];
// Answers kept by query: the search waits for the model 4 s at most (semantic-search.js), and Gemini took 5-7 s on
// 2026-11-17 evening, so a hint question that found SN 22.59 first came without it (Cakkhu). A late answer still lands
// here for the next reader, and the same query keeps the same order (temperature 0 still varied run to run).
const recallCache = new Map();   // ponytail: in-process, 5000 queries, oldest out; lost on restart
const RECALL_CACHE_MAX = 5000;
function recallSuttas(userQuery) {
    const key = String(userQuery).trim().toLowerCase();
    if (recallCache.has(key)) return Promise.resolve(recallCache.get(key));
    return askRecall(userQuery).then(r => {
        if (r.ids.length) {
            if (recallCache.size >= RECALL_CACHE_MAX) recallCache.delete(recallCache.keys().next().value);
            recallCache.set(key, r);
        }
        return r;
    });
}
async function askRecall(userQuery) {
    const errors = [];
    for (const name of RECALL_ORDER) {
        const provider = PROVIDERS.find(p => p.name === name);
        const key = provider && provider.key();
        if (!key) continue;
        try {
            const res = await fetch(provider.url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
                body: JSON.stringify({ model: provider.model(), temperature: 0,
                    messages: [{ role: 'system', content: RECALL_PROMPT }, { role: 'user', content: userQuery }],
                    ...(name === 'zai' ? { thinking: { type: 'disabled' } } : {}) }),
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = (await res.json()).choices?.[0]?.message?.content || '';
            const ids = JSON.parse((text.match(/\[[^\]]*\]/) || ['[]'])[0]).map(x => String(x).toLowerCase().replace(/\s+/g, ''));
            return { provider: name, ids: ids.filter(x => /^(dn|mn|sn|an|snp|ud|iti)\d/.test(x)).slice(0, 6) };
        } catch (err) {
            errors.push(`${name}: ${err.message}`);
        }
    }
    return { provider: null, ids: [], errors };
}

module.exports = { normalizeQuery, recallSuttas };
