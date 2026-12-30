// core/regex-worker.js — the body of the worker thread that runs a regex-keyword search.
//
// Why this exists at all: a keyword containing a regex metacharacter used to be compiled and run
// inside the HTTP process, against every row of dg.db (1.31M rows, synchronous node:sqlite) — a
// single request blocked the event loop for everyone: measured 11s / ~1GB for "d.*" and no return
// at all for "(.+)+#" (catastrophic backtracking, which cannot be interrupted in-process). The
// worker is the only way to interrupt that: worker.terminate() stops a stuck V8 regex (verified:
// a worker stuck in (.+)+# is killed in ~5ms while the main thread keeps serving).
//
// It runs the SAME code as the main process (core/search-core.js), so there is no second
// implementation of search to drift: same database, same skeleton (rebuilt here from dg.db's
// `suttas` table with the same query dg-fastify.js uses), same builders. The parent only decides
// how long to wait.
//
// The process is long-lived: the database and the skeleton are prepared once at spawn, and every
// request after that is just a postMessage. On timeout the parent terminates it and spawns a fresh
// one on the next regex request (core/regex-runner.js).
'use strict';

const { parentPort, workerData } = require('worker_threads');
const { DatabaseSync } = require('node:sqlite');
const searchCore = require('./search-core.js');
const { censusOf } = require('./census.js');

// timeout: all the workers open the file at once at start, and with a -wal beside it the first one holds it for a moment
const db = new DatabaseSync(workerData.dbPath, { readOnly: true, timeout: 5000 });
db.exec('PRAGMA cache_size = -16000'); // same setting dg-fastify.js applies to its own handle

const skeleton = {};
for (const row of db.prepare('SELECT id, category, dir_path, title, mr FROM suttas').all()) {
    skeleton[row.id] = { category: row.category, dir_path: row.dir_path, title: row.title, mr: row.mr };
}

searchCore.init({ searchDb: db, DG_OFFLINE: workerData.dgOffline, limits: workerData.limits });
searchCore.setSkeleton(skeleton);
// The ?fast=1 workers: the title index every first answer reads, built before the first job, not inside it
if (workerData.limits && workerData.limits.warm) searchCore.suttaTitleIndex();

parentPort.on('message', async job => {
    try {
        let result = await searchCore.runRegexJob(job);
        if (job.census) result = censusOf(result, job.census, db); // the MCP search tool: only the suttas its answer lists
        // job.asJson: the answer goes back as its finished JSON text. Posting the object made the HTTP
        // process rebuild the whole graph (up to 10 MB per enrich chunk) only to serialize it again.
        if (job.asJson) {
            const m = result && result.metadata;
            parentPort.postMessage({ id: job.id, ok: true, json: JSON.stringify(result), zero: !!(m && !m.tooShort && m.totalFiles === 0) });
        } else {
            parentPort.postMessage({ id: job.id, ok: true, result });
        }
    } catch (err) {
        // A bad pattern is the caller's mistake, not a worker fault — the worker stays alive and
        // the parent turns this into the same 400 the main process would answer.
        parentPort.postMessage({ id: job.id, ok: false, badRequest: !!err.badRequest, message: err.message });
    }
});
