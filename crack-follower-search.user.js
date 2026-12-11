// ==UserScript==
// @name         크랙 팔로워 닉네임 검색기
// @namespace    crack-follower-search
// @version      2.2.0
// @updateURL    https://raw.githubusercontent.com/voisei/crack-follower-search/main/crack-follower-search.user.js
// @downloadURL  https://raw.githubusercontent.com/voisei/crack-follower-search/main/crack-follower-search.user.js
// @description  팔로워 자동 수집 및 닉네임 검색
// @match        https://crack.wrtn.ai/profile/*/follow*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    if (new URLSearchParams(location.search).get('type') !== 'follower') return;
    const route = location.pathname;
    const samePage = () => location.pathname === route &&
        new URLSearchParams(location.search).get('type') === 'follower';

    // Observe only the follower-list GET request the site itself makes.
    // No credential is saved, displayed, or sent to any other destination.
    let endpoint = null;
    let auth = null;
    let credentialMode = 'same-origin';
    const nativeFetch = window.fetch.bind(window);
    const requestInfo = new WeakMap();

    function followerURL(value) {
        try {
            const u = new URL(value, location.href);
            if (u.origin !== 'https://crack-api.wrtn.ai' ||
                !/^\/crack-api\/profiles\/[a-zA-Z0-9_-]+\/followers\/?$/.test(u.pathname)) return null;
            return u;
        } catch { return null; }
    }

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalHeader = XMLHttpRequest.prototype.setRequestHeader;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        const result = originalOpen.call(this, method, url, ...rest);
        requestInfo.delete(this);
        const u = String(method).toUpperCase() === 'GET' && samePage() ? followerURL(url) : null;
        if (u) requestInfo.set(this, {url: u, authorization: null});
        return result;
    };

    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
        const result = originalHeader.call(this, name, value);
        const info = requestInfo.get(this);
        if (info && String(name).toLowerCase() === 'authorization') info.authorization = String(value);
        return result;
    };

    XMLHttpRequest.prototype.send = function (...args) {
        const info = requestInfo.get(this);
        if (info && samePage()) {
            this.addEventListener('load', () => {
                if (!samePage() || this.status < 200 || this.status >= 300) return;
                let body;
                try { body = this.responseType === 'json' ? this.response : JSON.parse(this.responseText); }
                catch { return; }
                if (body?.result !== 'SUCCESS' || !Array.isArray(body?.data?.followers)) return;
                if (endpoint && endpoint !== info.url.origin + info.url.pathname) return;
                endpoint = info.url.origin + info.url.pathname;
                auth = info.authorization;
                credentialMode = this.withCredentials ? 'include' : 'same-origin';
            }, {once: true});
        }
        return originalSend.apply(this, args);
    };

    function init() {
    if (!samePage() || document.getElementById('crack-search-panel')) return;

    // Separate API cache; v1 cache remains untouched as a backup.
    const KEY = 'crack-followers-v2:' + route;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
    const users = new Map(Object.entries(saved));
    let running = false;
    let stop = false;
    let total = 0;
    let controller = null;
    let cursor = null;
    let seen = new Map();
    let scanned = 0;
    let missing = 0;
    let canResume = false;
    let mode = 'full';
    let newCount = 0;
    let knownStreak = 0;
    let previousDate = Infinity;
    let newestFirst = true;
    let baseline = new Set();
    const BASE_KEY = KEY + ':complete-baseline';
    try {
        const ids = JSON.parse(localStorage.getItem(BASE_KEY) || '[]');
        if (Array.isArray(ids) && ids.every(id => users.has(id))) baseline = new Set(ids);
    } catch {}

    // A separate confirmed snapshot survives partial or failed collection.
    const HISTORY_KEY = KEY + ':changes-v1';
    let baselineReady = baseline.size > 0;
    let confirmed = new Map([...baseline].map(id => [id, users.get(id)]));
    let history = [];
    let lastCheck = null;
    let countStable = true;
    let observedTotal = null;
    try {
        const state = JSON.parse(localStorage.getItem(HISTORY_KEY) || 'null');
        if (state && Array.isArray(state.records) && Array.isArray(state.history)) {
            const snapshot = new Map(state.records);
            const valid = [...snapshot].every(([id, record]) =>
                users.has(id) && typeof record?.name === 'string');
            if (valid && snapshot.size === baseline.size &&
                [...snapshot.keys()].every(id => baseline.has(id))) {
                confirmed = snapshot;
                baselineReady = true;
            }
            history = state.history.filter(batch => batch &&
                Array.isArray(batch.added) && Array.isArray(batch.left) &&
                Array.isArray(batch.renamed)).slice(0, 10);
            lastCheck = state.lastCheck || null;
        }
    } catch {}

    // 검색창 생성
    const panel = document.createElement('div');
    panel.id = 'crack-search-panel';
    panel.innerHTML = `
        <div class="cfs-header">
            <b>🐾 팔로워 검색기 v2.2</b>
            <button id="cfs-fold">−</button>
        </div>
        <div id="cfs-body">
            <input id="cfs-query"
                placeholder="닉네임을 입력하세요"
                autocomplete="off">
            <section class="cfs-mode cfs-full">
                <div class="cfs-mode-title">전체 목록 수집</div>
                <div class="cfs-mode-desc">처음부터 모든 팔로워를 조회합니다.<br>최초 수집 · 언팔로우 · 닉네임 갱신</div>
                <button id="cfs-start">전체 목록 수집 시작</button>
            </section>
            <section class="cfs-mode cfs-new">
                <div class="cfs-mode-title">신규 팔로워 수집</div>
                <div class="cfs-mode-desc">기존 목록은 유지하고 새 팔로워만 추가합니다.</div>
                <div id="cfs-new-note"></div>
                <button id="cfs-new">신규 팔로워 수집 시작</button>
            </section>
            <button id="cfs-stop" disabled>수집 중지</button>
            <div id="cfs-status">저장된 목록 불러오는 중...</div>
            <div id="cfs-count"></div>
            <progress id="cfs-progress" max="1" value="0" style="width:100%;height:12px"></progress>
            <div id="cfs-results"></div>
            <section class="cfs-mode" id="cfs-changes">
                <div class="cfs-mode-title">📊 팔로워 변동 내역</div>
                <div id="cfs-change-note" class="cfs-mode-desc"></div>
                <div class="cfs-change-counts">
                    <button id="cfs-added">신규 +0</button>
                    <button id="cfs-left">이탈 −0</button>
                    <button id="cfs-renamed">닉네임 0</button>
                </div>
                <select id="cfs-history-select" aria-label="변동 기록 선택"></select>
                <div id="cfs-change-list" hidden></div>
            </section>
            <div class="cfs-footer">
                <button id="cfs-export">목록 내보내기</button>
                <button id="cfs-reset">저장 목록 삭제</button>
            </div>
        </div>
    `;

    const style = document.createElement('style');
    style.textContent = `
        #crack-search-panel {
            position: fixed;
            top: 90px;
            right: 20px;
            width: 310px;
            max-width: calc(100vw - 40px);
            z-index: 2147483647;
            background: #fff;
            color: #222;
            border: 1px solid #e5e5e5;
            border-radius: 16px;
            box-shadow: 0 6px 30px #0002;
            font: 14px Arial, sans-serif;
            overflow: hidden;
        }
        #crack-search-panel * {
            box-sizing: border-box;
        }
        #crack-search-panel .cfs-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            background: #f5f0ff;
            padding: 13px 16px;
            font-size: 16px;
        }
        #cfs-body {
            padding: 14px;
        }
        #crack-search-panel input {
            width: 100%;
            padding: 12px;
            background: white;
            color: #222;
            border: 1px solid #ddd;
            border-radius: 9px;
            outline: none;
            margin-bottom: 10px;
        }
        #crack-search-panel input:focus {
            border-color: #9b78e8;
        }
        #crack-search-panel button {
            border: 0;
            padding: 9px 12px;
            border-radius: 8px;
            cursor: pointer;
            font-size: 12px;
            font-weight: bold;
            background: #eee;
            color: #333;
        }
        #crack-search-panel button:disabled {
            opacity: .45;
            cursor: default;
        }
        #crack-search-panel .cfs-buttons,
        #crack-search-panel .cfs-footer {
            display: flex;
            gap: 6px;
        }
        #crack-search-panel .cfs-mode {
            border: 1px solid #dedee5;
            border-radius: 10px;
            padding: 10px;
            margin-bottom: 8px;
            background: #fafafa;
        }
        #crack-search-panel .cfs-mode.cfs-new {
            border-color: #c7b5f0;
            background: #f7f3ff;
        }
        #crack-search-panel .cfs-mode-title {
            font-size: 14px;
            font-weight: 700;
            line-height: 1.4;
        }
        #crack-search-panel .cfs-mode-desc,
        #cfs-new-note {
            color: #686875;
            font-size: 12px;
            line-height: 1.5;
            margin: 5px 0 8px;
        }
        #cfs-new-note:empty { display: none; }
        #crack-search-panel #cfs-start,
        #crack-search-panel #cfs-new,
        #crack-search-panel #cfs-stop {
            width: 100%;
        }
        #cfs-start {
            background: #353541 !important;
            color: #fff !important;
        }
        #cfs-new {
            background: #7955bc !important;
            color: #fff !important;
        }
        #cfs-stop {
            border: 1px solid #ddd !important;
            background: #fff !important;
        }
        #crack-search-panel {
            max-height: calc(100dvh - 110px);
            display: flex;
            flex-direction: column;
        }
        #crack-search-panel .cfs-header {
            flex-shrink: 0;
        }
        #cfs-body {
            overflow-y: auto;
            min-height: 0;
        }
        #crack-search-panel .cfs-change-counts {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 5px;
        }
        #crack-search-panel .cfs-change-counts button { padding: 9px 3px; }
        #cfs-added { color: #23754c !important; background: #e8f5ed !important; }
        #cfs-left { color: #a33b43 !important; background: #fcebec !important; }
        #cfs-renamed { color: #6743a0 !important; background: #eee7fa !important; }
        #crack-search-panel .cfs-change-counts button[aria-pressed="true"] {
            outline: 2px solid currentColor;
        }
        #cfs-history-select {
            width: 100%; margin-top: 8px; padding: 7px;
            border: 1px solid #ddd; border-radius: 7px;
            color: #333; background: #fff; font-size: 12px;
        }
        #cfs-change-list {
            max-height: 240px; overflow-y: auto; margin-top: 6px;
            font-size: 12px; line-height: 1.5;
        }
        #cfs-status {
            color: #777;
            font-size: 12px;
            margin-top: 12px;
        }
        #cfs-count {
            font-weight: bold;
            margin: 10px 0;
        }
        #cfs-results {
            max-height: 340px;
            overflow-y: auto;
        }
        .cfs-user {
            padding: 11px 7px;
            border-bottom: 1px solid #eee;
            overflow-wrap: anywhere;
        }
        .cfs-user a {
            color: #7651b9;
            text-decoration: none;
        }
        #crack-search-panel .cfs-footer {
            margin-top: 14px;
        }
        #cfs-reset {
            color: #b44 !important;
        }
    `;

    document.head.appendChild(style);
    document.body.appendChild(panel);

    const $ = id => document.getElementById(id);
    const query = $('cfs-query');
    const results = $('cfs-results');
    const status = $('cfs-status');

    let changeIndex = 0;
    let changeType = '';
    const changeLabels = {added: '신규', left: '이탈', renamed: '닉네임'};
    const changeButtons = {added: 'cfs-added', left: 'cfs-left', renamed: 'cfs-renamed'};

    function renderChanges() {
        const select = $('cfs-history-select');
        const list = $('cfs-change-list');
        const batch = history[changeIndex];
        $('cfs-change-note').textContent = lastCheck
            ? '마지막 정상 확인: ' + new Date(lastCheck.at).toLocaleString('ko-KR') +
              (lastCheck.mode === 'full' ? ' · 전체' : ' · 신규')
            : '정상 수집 완료 후 변동을 비교합니다.';
        select.replaceChildren();
        if (!history.length) {
            const option = document.createElement('option');
            option.textContent = '저장된 변동 기록 없음';
            select.appendChild(option);
        }
        history.forEach((entry, i) => {
            const option = document.createElement('option');
            option.value = String(i);
            option.textContent = new Date(entry.at).toLocaleString('ko-KR') +
                (entry.mode === 'full' ? ' · 전체 수집' : ' · 신규 수집');
            select.appendChild(option);
        });
        select.disabled = !history.length;
        if (batch) select.value = String(changeIndex);
        for (const type of Object.keys(changeButtons)) {
            const button = $(changeButtons[type]);
            const count = batch?.counts?.[type] ?? batch?.[type]?.length ?? 0;
            const unknown = type === 'left' && batch?.mode === 'new';
            button.textContent = changeLabels[type] + ' ' +
                (unknown ? '미확인' : (type === 'added' ? '+' : type === 'left' ? '−' : '') + count.toLocaleString());
            button.disabled = !batch || unknown;
            button.setAttribute('aria-pressed', String(changeType === type));
        }
        list.replaceChildren();
        list.hidden = !batch || !changeType;
        if (list.hidden) return;
        if (changeType === 'left' && batch.mode === 'new') {
            list.textContent = '이탈 여부는 전체 수집에서만 확인합니다.';
            return;
        }
        const rows = batch[changeType] || [];
        if (!rows.length) { list.textContent = '변동 없음'; return; }
        // Render in small chunks so a large change list remains responsive.
        let offset = 0;
        function appendChunk() {
            const oldMore = list.querySelector('.cfs-more');
            oldMore?.remove();
            for (const item of rows.slice(offset, offset + 100)) {
                const row = document.createElement('div');
                row.className = 'cfs-user';
                const label = changeType === 'renamed' ? item.before + ' → ' + item.name : item.name;
                if (item.url && item.url.startsWith(location.origin + '/profile/')) {
                    const link = document.createElement('a');
                    link.href = item.url;
                    link.target = '_blank';
                    link.rel = 'noopener noreferrer';
                    link.textContent = label;
                    row.appendChild(link);
                } else row.textContent = label;
                list.appendChild(row);
            }
            offset += 100;
            if (offset < rows.length) {
                const more = document.createElement('button');
                more.className = 'cfs-more';
                more.textContent = '100개 더 보기';
                more.onclick = appendChunk;
                list.appendChild(more);
            }
        }
        appendChunk();
        const count = batch.counts?.[changeType] ?? rows.length;
        if (count > rows.length) {
            const note = document.createElement('div');
            note.textContent = '저장 한도: ' + rows.length.toLocaleString() + '개만 기록됨 (총 ' + count.toLocaleString() + '개)';
            list.prepend(note);
        }
    }

    function recordChanges(nextSnapshot, currentMode) {
        const at = new Date().toISOString();
        const added = [], left = [], renamed = [];
        if (baselineReady) {
            for (const [id, record] of nextSnapshot) {
                const previous = confirmed.get(id);
                if (!previous) added.push({name: record.name, url: record.url});
                else if (previous.name !== record.name) renamed.push({
                    before: previous.name, name: record.name, url: record.url
                });
            }
            if (currentMode === 'full') {
                for (const [id, record] of confirmed) {
                    if (!nextSnapshot.has(id)) left.push({name: record.name, url: record.url});
                }
            }
        }
        // Keep recent non-empty change batches; initial baseline is not a new-follower event.
        let nextHistory = history;
        if (added.length || left.length || renamed.length) {
            nextHistory = [{
                at, mode: currentMode,
                counts: {added: added.length, left: left.length, renamed: renamed.length},
                added: added.slice(0, 1000), left: left.slice(0, 1000),
                renamed: renamed.slice(0, 1000)
            }, ...history].slice(0, 10);
        }
        const nextCheck = {at, mode: currentMode};
        localStorage.setItem(HISTORY_KEY, JSON.stringify({
            records: [...nextSnapshot], history: nextHistory, lastCheck: nextCheck
        }));
        confirmed = nextSnapshot;
        baselineReady = true;
        history = nextHistory;
        lastCheck = nextCheck;
        changeIndex = 0;
        changeType = '';
        renderChanges();
    }

    $('cfs-history-select').onchange = () => {
        changeIndex = Number($('cfs-history-select').value);
        changeType = '';
        renderChanges();
    };
    for (const type of Object.keys(changeButtons)) {
        $(changeButtons[type]).onclick = () => {
            changeType = changeType === type ? '' : type;
            renderChanges();
        };
    }

    function save() {
        try {
            localStorage.setItem(
                KEY,
                JSON.stringify(Object.fromEntries(users))
            );
            return true;
        } catch {
            status.textContent = '브라우저 저장 실패';
            return false;
        }
    }

    function render() {
        const keyword = query.value.trim().toLowerCase();

        const matches = [...users.values()].filter(user =>
            user.name.toLowerCase().includes(keyword)
        );

        $('cfs-count').textContent =
            `저장 ${users.size.toLocaleString()}명` +
            (total ? ` · 이번 조회 ${scanned.toLocaleString()} / ${total.toLocaleString()}명` : '') +
            ` · 신규 +${newCount.toLocaleString()}명` +
            (keyword ? ` · 검색 ${matches.length}명` : '');

        $('cfs-new-note').textContent = baselineReady ? '' : '최초 1회 전체 목록 수집을 완료해 주세요.';
        $('cfs-new').disabled = running || !baselineReady;
        $('cfs-stop').disabled = !running;
        $('cfs-progress').hidden = mode === 'new';
        $('cfs-progress').max = Math.max(total, scanned, 1);
        $('cfs-progress').value = scanned;
        results.replaceChildren();

        if (!keyword) {
            results.textContent = '닉네임을 입력하면 검색됩니다.';
            return;
        }

        if (!matches.length) {
            results.textContent = '저장된 목록에서 찾지 못했습니다.';
            return;
        }

        matches.slice(0, 200).forEach(user => {
            const row = document.createElement('div');
            row.className = 'cfs-user';

            if (user.url) {
                const link = document.createElement('a');
                link.textContent = user.name;
                link.href = user.url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                row.appendChild(link);
            } else {
                row.textContent = user.name;
            }

            results.appendChild(row);
        });

        if (matches.length > 200) {
            const note = document.createElement('div');
            note.textContent = '처음 200개만 표시됩니다.';
            results.appendChild(note);
        }
    }

    // Read exactly the site's normal 20-item cursor pages; one request at a time.
    async function start(requestedMode) {
        if (running) return;
        if (!samePage()) {
            status.textContent = '팔로워 목록에서 새로고침(F5)해 주세요.';
            return;
        }
        if (!endpoint) {
            status.textContent = '사이트의 팔로워 요청을 아직 확인하지 못했습니다. F5 후 목록이 나타난 뒤 다시 눌러 주세요.';
            return;
        }

        // v2.0 did not persist a proof of a complete scan. Establish a baseline once.
        if (requestedMode === 'new' && !baselineReady) {
            status.textContent = '먼저 전체 목록 수집을 완료해 주세요.';
            return;
        }
        const actualMode = requestedMode;
        running = true;
        stop = false;
        $('cfs-new').disabled = true;
        $('cfs-start').disabled = true;
        $('cfs-reset').disabled = true;
        if (!canResume || actualMode !== mode) {
            cursor = null;
            seen = new Map();
            scanned = 0;
            missing = 0;
            total = 0;
            newCount = 0;
            knownStreak = 0;
            previousDate = Infinity;
            newestFirst = true;
            countStable = true;
            observedTotal = null;
        }
        mode = actualMode;
        const originalBaseline = baseline;
        render();

        const visited = new Set();
        let pages = 0;
        let done = false;
        let completeFull = false;
        let commitBaseline = false;
        let reason = '';

        try {
            while (!stop && samePage()) {
                if (pages >= 1000) {
                    reason = '안전 요청 한도에 도달했습니다. 이어서 수집할 수 있습니다.';
                    break;
                }
                if (visited.has(cursor)) {
                    reason = '동일한 페이지 커서가 반복되어 수집을 중단했습니다.';
                    break;
                }
                const url = new URL(endpoint);
                url.searchParams.set('limit', '20');
                if (cursor) url.searchParams.set('cursor', cursor);

                controller = new AbortController();
                const timeout = setTimeout(() => controller?.abort(), 20000);
                let response, body;
                try {
                    const headers = {Accept: 'application/json'};
                    // Reuse the site's own in-memory authorization ONLY for its observed follower endpoint.
                    if (auth) headers.Authorization = auth;
                    response = await nativeFetch(url.href, {
                        method: 'GET', credentials: credentialMode,
                        headers, signal: controller.signal, redirect: 'error'
                    });
                    if (response.status === 429) {
                        const retry = response.headers.get('Retry-After');
                        reason = '서버 요청 제한(429). 자동 재시도하지 않습니다.' +
                            (retry ? ' Retry-After: ' + retry : ' 충분히 쉬었다가 다시 시도해 주세요.');
                        break;
                    }
                    if (response.status === 401 || response.status === 403) {
                        reason = '서버가 조회를 허용하지 않습니다(' + response.status + '). 로그인 및 페이지 상태를 확인해 주세요.';
                        break;
                    }
                    if (!response.ok) {
                        reason = '서버 오류 HTTP ' + response.status + '. 자동 요청을 중단했습니다.';
                        break;
                    }
                    body = await response.json();
                } finally {
                    clearTimeout(timeout);
                    controller = null;
                }
                if (stop || !samePage()) break;
                const data = body?.data;
                if (body?.result !== 'SUCCESS' || !Array.isArray(data?.followers)) {
                    reason = '예상한 팔로워 응답이 아니어서 수집을 중단했습니다.';
                    break;
                }

                visited.add(cursor);
                pages++;
                if (Number.isInteger(data.totalCount) && data.totalCount >= 0) {
                    if (observedTotal !== null && observedTotal !== data.totalCount) countStable = false;
                    observedTotal = data.totalCount;
                    total = data.totalCount;
                } else countStable = false;
                let allKnown = data.followers.length > 0;
                for (const item of data.followers) {
                    const date = Date.parse(item?.createdAt || '');
                    if (!Number.isFinite(date) || date > previousDate) newestFirst = false;
                    if (Number.isFinite(date)) previousDate = date;
                    const p = item?.profile;
                    const id = p?._id || p?.wrtnUid || item?._id;
                    const name = typeof p?.nickname === 'string' ? p.nickname.trim() : '';
                    if (!id || !name) { missing++; allKnown = false; continue; }
                    if (!originalBaseline.has(String(id))) allKnown = false;
                    if (!users.has(String(id))) newCount++;
                    const uid = typeof p.wrtnUid === 'string' && /^[a-zA-Z0-9_-]+$/.test(p.wrtnUid) ? p.wrtnUid : '';
                    const record = {name, url: uid ? location.origin + '/profile/' + encodeURIComponent(uid) : ''};
                    seen.set(String(id), record);
                    users.set(String(id), record);
                }
                scanned += data.followers.length;
                const next = data.nextCursor;
                if (next != null && next !== '' && typeof next !== 'string') {
                    reason = '다음 페이지 커서 형식이 올바르지 않습니다.';
                    break;
                }
                if (next && (visited.has(next) || data.followers.length === 0)) {
                    reason = '다음 페이지가 반복되거나 비어 있어 중단했습니다.';
                    break;
                }
                cursor = next || null;
                knownStreak = allKnown ? knownStreak + 1 : 0;
                status.textContent = (mode === 'new' ? '신규 확인 중 · +' + newCount.toLocaleString() + '명 · 조회 ' : '전체 수집 중 · ') + scanned.toLocaleString() +
                    (total ? ' / ' + total.toLocaleString() : '') + '명';
                render();
                if (pages % 5 === 0) save();

                if (!cursor) {
                    completeFull = countStable && observedTotal !== null && missing === 0 && scanned === total && seen.size === total;
                    if (mode === 'full' && completeFull) {
                        // Only remove old records after a verified complete scan.
                        users.clear();
                        for (const [id, record] of seen) users.set(id, record);
                        commitBaseline = true;
                    } else if (mode === 'new' && completeFull) {
                        commitBaseline = true;
                    }
                    done = true;
                    break;
                }
                // Only stop early after two wholly known pages, with newest-first order observed.
                if (mode === 'new' && newestFirst && missing === 0 && knownStreak >= 2) {
                    done = true;
                    commitBaseline = true;
                    break;
                }
                await sleep(1000);
            }
            canResume = !done && !!cursor;
            status.textContent = stop ? '수집을 중지했습니다.' :
                done ? (mode === 'new' ? '신규 확인 종료 · +' + newCount.toLocaleString() + '명' +
                    (commitBaseline ? '' : ' · 전체 확인 불가') :
                    completeFull ? '전체 수집 완료 · ' + seen.size.toLocaleString() + '명' :
                    '목록 끝 도달 · 전체 수 불일치 또는 누락 · 기존 목록 유지') :
                reason || '페이지 이동으로 수집을 중단했습니다.';
        } catch (error) {
            canResume = !!cursor;
            status.textContent = stop ? '수집을 중지했습니다.' :
                '요청 실패: ' + error.message + ' · 네트워크 또는 로그인 상태를 확인해 주세요.';
        } finally {
            if (save() && commitBaseline) {
                try {
                    const nextBaseline = mode === 'full' ? new Set(seen.keys()) : new Set([...originalBaseline, ...seen.keys()]);
                    localStorage.setItem(BASE_KEY, JSON.stringify([...nextBaseline]));
                    baseline = nextBaseline;
                    const nextSnapshot = mode === 'full'
                        ? new Map(seen)
                        : new Map([...confirmed, ...seen]);
                    recordChanges(nextSnapshot, mode);
                } catch { status.textContent += ' · 변동 기록 또는 수집 기준 저장 실패'; }
            }
            running = false;
            $('cfs-start').disabled = false;
            $('cfs-new').textContent = canResume && mode === 'new' ? '신규 팔로워 이어서 수집' : '신규 팔로워 수집 시작';
            $('cfs-start').textContent = canResume && mode === 'full' ? '전체 목록 이어서 수집' : '전체 목록 수집 시작';
            $('cfs-reset').disabled = false;
            render();
        }
    }
    $('cfs-new').onclick = () => start('new');
    $('cfs-start').onclick = () => start('full');

    $('cfs-stop').onclick = () => {
        stop = true;
        controller?.abort();
    };

    query.addEventListener('input', render);

    // 목록 저장 초기화
    $('cfs-reset').onclick = () => {
        if (running) return;
        if (!confirm('저장한 팔로워 목록과 변동 내역을 모두 삭제할까요?')) return;

        users.clear();
        seen.clear();
        cursor = null;
        canResume = false;
        scanned = total = missing = newCount = 0;
        baseline.clear();
        baselineReady = false;
        confirmed.clear();
        history = [];
        lastCheck = null;
        changeIndex = 0;
        changeType = '';
        $('cfs-start').textContent = '전체 목록 수집 시작';
        $('cfs-new').textContent = '신규 팔로워 수집 시작';
        localStorage.removeItem(KEY);
        localStorage.removeItem(BASE_KEY);
        localStorage.removeItem(HISTORY_KEY);
        renderChanges();
        status.textContent = '저장된 목록을 삭제했습니다.';
        render();
    };

    // 닉네임 목록 TXT 파일로 내보내기
    $('cfs-export').onclick = () => {
        const names = [...users.values()]
            .map(user => user.name)
            .join('\r\n');

        const blob = new Blob(
            ['\uFEFF', names],
            { type: 'text/plain;charset=utf-8' }
        );

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');

        a.href = url;
        a.download = '크랙_팔로워_목록.txt';
        a.click();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // 검색창 접기
    $('cfs-fold').onclick = () => {
        const body = $('cfs-body');
        const hidden = body.style.display === 'none';
        body.style.display = hidden ? '' : 'none';
        $('cfs-fold').textContent = hidden ? '−' : '+';
    };

    status.textContent = baselineReady ? '기존 목록 유지 · 신규 수집 가능' : '최초 1회 전체 목록 수집이 필요합니다.';
    render();
    renderChanges();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
    else init();
})();
