// core/regex-runner.js — the HTTP-process side of the regex-keyword worker (core/regex-worker.js).
//
// One long-lived worker, one job at a time; the others wait in a short queue (limits.maxQueue) and
// only a full queue answers `busy`. A job's deadline starts when it starts RUNNING, not when queued.
// Every call gets a hard deadline: when it passes, the worker is terminated — not asked to stop —
// because the thing it is stuck in (catastrophic regex backtracking) cannot be interrupted from
// inside. The next call spawns a fresh worker; terminate() itself takes ~5ms even mid-backtrack.
//
// Callers get a plain outcome object and never see a worker or a promise rejection:
//   { ok: true,  result }
//   { ok: false, badRequest: true, message }   → bad pattern, answer 400
//   { ok: false, timedOut: true }              → deadline passed, answer 503
//   { ok: false, unavailable: true, message }  → worker could not start/died, caller decides
'use strict';

const path = require('path');

// Mirrors configs/search/regex-limits.json — the file is the source of truth, these are only the
// fallback for a caller that forgot to configure() (tests, MCP without the server).
const DEFAULTS = {
    enabled: true,
    minLiteralChars: 3,
    maxPatternLength: 128,
    timeoutMs: 2000,
    maxQueue: 2,
    maxRows: 200000,
    prefilter: true,
};

// One runner = one worker with its own queue. The module itself is the regex runner (as before);
// create() makes more, for the plain-search pool in dg-fastify.js (same worker file, same code).
function createRunner() {
    let limits = { ...DEFAULTS };
    let dbPath = '';
    let dgOffline = '';
    let worker = null;
    let seq = 0;
    let inFlight = 0;
    const queue = []; // jobs waiting for the single worker

    function configure(opts) {
        limits = { ...DEFAULTS, ...((opts && opts.limits) || {}) };
        if (opts && opts.dbPath) dbPath = opts.dbPath;
        if (opts && opts.dgOffline) dgOffline = opts.dgOffline;
        // Limits are handed to the worker at spawn, so a live worker keeps the old ones.
        dropWorker();
        if (limits.warm && dbPath) try { spawn(); } catch (e) { worker = null; }
    }

    function getLimits() {
        return limits;
    }

    function isBusy() {
        return inFlight >= 1 && queue.length >= Math.max(0, Number(limits.maxQueue) || 0);
    }

    // limits.idleMs: an idle worker is ended, which hands its whole heap back to the system (a wide
    // search leaves hundreds of MB in a worker otherwise). The next job spawns a fresh one (~0.2 s).
    let idleTimer = null;
    function scheduleIdleDrop() {
        clearTimeout(idleTimer);
        // limits.warm: a fresh worker is started at once in its place, so the next search does not pay the spawn
        // and the worker's own warm-up (the title index, ~1 s) - the heap still goes back, a fresh one is small
        idleTimer = setTimeout(() => {
            if (inFlight || queue.length) return;
            dropWorker();
            if (limits.warm) try { spawn(); } catch (e) { worker = null; }
        }, limits.idleMs);
        if (idleTimer.unref) idleTimer.unref();
    }

    function dropWorker() {
        if (worker) { worker.terminate(); worker = null; }
    }

    function spawn() {
        if (!worker) {
            const { Worker } = require('worker_threads');
            // limits.maxHeapMb: a smaller heap makes the worker collect garbage sooner instead of growing;
            // a job that needs more ends the worker ("unavailable"), and the caller runs it in-process
            worker = new Worker(path.join(__dirname, 'regex-worker.js'), {
                workerData: { dbPath, dgOffline, limits },
                ...(limits.maxHeapMb ? { resourceLimits: { maxOldGenerationSizeMb: limits.maxHeapMb } } : {}),
            });
            // Also between jobs: a worker that died while idle must not be reused (its answer would
            // never come and the caller would wait out the whole deadline).
            const w = worker;
            w.once('exit', () => { if (worker === w) worker = null; });
            // An 'error' nobody listens to ends the whole server: outside a job (warm-up, idle) this is the only listener.
            w.on('error', err => { if (worker === w) worker = null; console.warn('[search worker] died:', err && err.message); });
        }
        return worker;
    }

    function runJob(kind, args) {
        if (!dbPath) return Promise.resolve({ ok: false, unavailable: true, message: 'regex runner is not configured' });
        if (inFlight === 0) return execute(kind, args);
        if (isBusy()) return Promise.resolve({ ok: false, busy: true });
        return new Promise(resolve => queue.push(() => execute(kind, args).then(resolve)));
    }

    function execute(kind, args) {

        let w;
        try {
            w = spawn();
        } catch (err) {
            worker = null;
            // the ones queued behind this job were waiting for a finish() that never comes
            const next = queue.shift();
            if (next) next();
            return Promise.resolve({ ok: false, unavailable: true, message: err.message });
        }

        const id = ++seq;
        inFlight++;
        return new Promise(resolve => {
            let settled = false;
            const finish = outcome => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                w.off('message', onMessage);
                w.off('exit', onExit);
                w.off('error', onError);
                inFlight--;
                resolve(outcome);
                const next = queue.shift();
                if (next) next();
                else if (limits.idleMs > 0) scheduleIdleDrop();
            };
            const onMessage = msg => {
                if (!msg || msg.id !== id) return;
                if (msg.ok) return finish({ ok: true, result: msg.result, json: msg.json, zero: msg.zero });
                finish({ ok: false, badRequest: !!msg.badRequest, unavailable: !msg.badRequest, message: msg.message });
            };
            const onExit = () => { if (worker === w) worker = null; finish({ ok: false, unavailable: true, message: 'worker exited' }); };
            const onError = err => { if (worker === w) worker = null; finish({ ok: false, unavailable: true, message: err.message }); };
            const timer = setTimeout(() => {
                if (worker === w) worker = null;
                w.terminate();
                finish({ ok: false, timedOut: true });
            }, Math.max(200, Number(limits.timeoutMs) || DEFAULTS.timeoutMs));

            w.on('message', onMessage);
            w.on('exit', onExit);
            w.on('error', onError);
            w.postMessage({ id, kind, ...args });
        });
    }

    return { configure, getLimits, isBusy, runJob, shutdown: dropWorker, load: () => inFlight + queue.length };
}

module.exports = Object.assign(createRunner(), { create: createRunner, DEFAULTS });
