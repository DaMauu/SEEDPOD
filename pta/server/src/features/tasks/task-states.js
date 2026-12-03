/* 任务状态：run / crawl / publish 三类，允许的流转集中在这里。
   数据库只存当前状态和事件；流程图见 pta/docs/AUTO-PUBLISH-TASKS.md。 */

const TYPES = ['run', 'crawl', 'publish'];

const STATES = {
  run: ['created', 'running', 'waiting', 'done', 'partial_failed', 'failed', 'cancelled'],
  crawl: ['created', 'running', 'ingested', 'filtered', 'done', 'failed', 'cancelled'],
  publish: ['created', 'precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'deferred',
    'downloading', 'source_ready', 'publish_recheck', 'uploading', 'verifying', 'hr', 'done',
    'needs_review', 'skipped', 'failed', 'paused', 'cancelled']
};

const TRANSITIONS = {
  run: {
    created: ['running', 'cancelled'],
    running: ['waiting', 'done', 'partial_failed', 'failed', 'cancelled'],
    waiting: ['running', 'done', 'failed', 'cancelled'],
    partial_failed: ['done', 'failed', 'cancelled'],
    done: [],
    failed: ['running', 'cancelled'],
    cancelled: []
  },
  crawl: {
    created: ['running', 'cancelled'],
    running: ['ingested', 'failed', 'cancelled'],
    ingested: ['filtered', 'failed', 'cancelled'],
    filtered: ['done', 'failed', 'cancelled'],
    done: [],
    failed: ['running', 'cancelled'],
    cancelled: []
  },
  publish: {
    created: ['precheck', 'skipped', 'cancelled'],
    precheck: ['preparing_package', 'needs_review', 'skipped', 'failed', 'cancelled'],
    preparing_package: ['package_ready', 'needs_review', 'failed', 'cancelled'],
    package_ready: ['evaluate_download', 'skipped', 'cancelled'],
    evaluate_download: ['downloading', 'deferred', 'skipped', 'failed', 'cancelled'],
    deferred: ['evaluate_download', 'skipped', 'cancelled'],
    downloading: ['source_ready', 'failed', 'paused', 'cancelled'],
    source_ready: ['publish_recheck', 'failed', 'cancelled'],
    publish_recheck: ['uploading', 'needs_review', 'skipped', 'failed', 'cancelled'],
    uploading: ['verifying', 'skipped', 'failed', 'paused', 'cancelled'],
    verifying: ['hr', 'done', 'skipped', 'failed', 'cancelled'],
    hr: ['done', 'failed', 'cancelled'],
    done: [],
    needs_review: ['preparing_package', 'skipped', 'cancelled'],
    skipped: [],
    failed: ['precheck', 'evaluate_download', 'downloading', 'publish_recheck', 'uploading', 'verifying', 'cancelled'],
    paused: ['downloading', 'uploading', 'cancelled'],
    cancelled: []
  }
};

function IsType(type) { return TYPES.indexOf(String(type)) >= 0; }
function IsState(type, state) { return !!(STATES[type] && STATES[type].indexOf(String(state)) >= 0); }
function CanTransition(type, from, to) {
  if (!IsType(type) || !IsState(type, from) || !IsState(type, to)) return false;
  return (TRANSITIONS[type][from] || []).indexOf(String(to)) >= 0;
}
function NextOf(type, state) { return (TRANSITIONS[type] && TRANSITIONS[type][state]) || []; }
function IsActive(type, state) {
  if (type === 'publish') return ['created', 'precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'downloading', 'source_ready', 'publish_recheck', 'uploading', 'verifying', 'hr', 'deferred', 'paused'].indexOf(state) >= 0;
  if (type === 'run') return ['created', 'running', 'waiting'].indexOf(state) >= 0;
  return ['created', 'running', 'ingested'].indexOf(state) >= 0;
}

module.exports = { TYPES, STATES, TRANSITIONS, IsType, IsState, CanTransition, NextOf, IsActive };
