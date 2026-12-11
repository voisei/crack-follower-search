// ==UserScript==
// @name         크랙 팔로워 닉네임 검색기
// @namespace    crack-follower-search
// @version      2.0.0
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

    // 검색창 생성
    const panel = document.createElement('div');
    panel.id = 'crack-search-panel';
    panel.innerHTML = `
        <div class="cfs-header">
            <b>🐾 팔로워 검색기 v2</b>
            <button id="cfs-fold">−</button>
        </div>
        <div id="cfs-body">
            <input id="cfs-query"
                placeholder="닉네임을 입력하세요"
                autocomplete="off">
            <div class="cfs-buttons">
                <button id="cfs-start">전체 목록 수집</button>
                <button id="cfs-stop">중지</button>
            </div>
            <div id="cfs-status">저장된 목록 불러오는 중...</div>
            <div id="cfs-count"></div>
            <progress id="cfs-progress" max="1" value="0" style="width:100%;height:12px"></progress>
            <div id="cfs-results"></div>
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
        #cfs-start {
            flex: 1;
            background: #9370db !important;
            color: #fff !important;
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

    function save() {
        try {
            localStorage.setItem(
                KEY,
                JSON.stringify(Object.fromEntries(users))
            );
        } catch {
            status.textContent = '브라우저 저장 실패';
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
            (keyword ? ` · 검색 ${matches.length}명` : '');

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
    $('cfs-start').onclick = async () => {
        if (running) return;
        if (!samePage()) {
            status.textContent = '팔로워 목록에서 새로고침(F5)해 주세요.';
            return;
        }
        if (!endpoint) {
            status.textContent = '사이트의 팔로워 요청을 아직 확인하지 못했습니다. F5 후 목록이 나타난 뒤 다시 눌러 주세요.';
            return;
        }

        running = true;
        stop = false;
        $('cfs-start').disabled = true;
        $('cfs-reset').disabled = true;
        if (!canResume) {
            cursor = null;
            seen = new Map();
            scanned = 0;
            missing = 0;
            total = 0;
        }

        const visited = new Set();
        let pages = 0;
        let done = false;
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
                if (Number.isFinite(data.totalCount) && data.totalCount >= 0) total = data.totalCount;
                for (const item of data.followers) {
                    const p = item?.profile;
                    const id = p?._id || p?.wrtnUid || item?._id;
                    const name = typeof p?.nickname === 'string' ? p.nickname.trim() : '';
                    if (!id || !name) { missing++; continue; }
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
                status.textContent = 'API 수집 중 · ' + scanned.toLocaleString() +
                    (total ? ' / ' + total.toLocaleString() : '') + '명';
                render();
                if (pages % 5 === 0) save();

                if (!cursor) {
                    // Only replace old API cache after a normal end-of-pagination.
                    users.clear();
                    for (const [id, record] of seen) users.set(id, record);
                    done = true;
                    break;
                }
                await sleep(1000);
            }
            canResume = !done && !!cursor;
            status.textContent = stop ? '수집을 중지했습니다.' :
                done ? '목록 끝에 도달 · 닉네임 ' + seen.size.toLocaleString() + '개' +
                    (missing ? ' · 닉네임 없는 항목 ' + missing + '개' : '') +
                    (total && scanned !== total ? ' · 서버 전체 수와 차이 있음' : '') :
                reason || '페이지 이동으로 수집을 중단했습니다.';
        } catch (error) {
            canResume = !!cursor;
            status.textContent = stop ? '수집을 중지했습니다.' :
                '요청 실패: ' + error.message + ' · 네트워크 또는 로그인 상태를 확인해 주세요.';
        } finally {
            save();
            render();
            running = false;
            $('cfs-start').disabled = false;
            $('cfs-start').textContent = canResume ? '이어서 수집' : '전체 목록 수집';
            $('cfs-reset').disabled = false;
        }
    };

    $('cfs-stop').onclick = () => {
        stop = true;
        controller?.abort();
    };

    query.addEventListener('input', render);

    // 목록 저장 초기화
    $('cfs-reset').onclick = () => {
        if (running) return;
        if (!confirm('저장한 팔로워 목록을 삭제할까요?')) return;

        users.clear();
        seen.clear();
        cursor = null;
        canResume = false;
        scanned = total = missing = 0;
        $('cfs-start').textContent = '전체 목록 수집';
        localStorage.removeItem(KEY);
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

    status.textContent = '팔로워 목록 로딩 후 수집을 시작해 주세요.';
    render();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
    else init();
})();
