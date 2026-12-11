// ==UserScript==
// @name         크랙 팔로워 닉네임 검색기
// @namespace    crack-follower-search
// @version      1.0.1
// @updateURL    https://raw.githubusercontent.com/voisei/crack-follower-search/main/crack-follower-search.user.js
// @downloadURL  https://raw.githubusercontent.com/voisei/crack-follower-search/main/crack-follower-search.user.js
// @description  팔로워 자동 수집 및 닉네임 검색
// @match        https://crack.wrtn.ai/profile/*/follow*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    if (new URLSearchParams(location.search).get('type') !== 'follower') return;
    if (document.getElementById('crack-search-panel')) return;

    const KEY = 'crack-followers-v1:' + location.pathname;
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch {}

    const users = new Map(Object.entries(saved));
    let running = false;
    let stop = false;

    // 검색창 생성
    const panel = document.createElement('div');
    panel.id = 'crack-search-panel';
    panel.innerHTML = `
        <div class="cfs-header">
            <b>🐾 팔로워 검색기</b>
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
            (keyword ? ` · 검색 ${matches.length}명` : '');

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

    // 팔로우 버튼 찾기
    const followPattern = /^(팔로우|팔로잉|맞팔로우|팔로우 취소)$/;

    function getButtons(root = document) {
        return [...root.querySelectorAll(
            'button, [role="button"]'
        )].filter(el =>
            !panel.contains(el) &&
            el.getClientRects().length &&
            followPattern.test(el.innerText.trim())
        );
    }

    // 실제 팔로워 행을 가장 많이 포함하는 스크롤 컨테이너 선택
    function findScrollArea() {
        const buttons = getButtons();
        if (!buttons.length) return null;
        const candidates = new Set();

        for (const button of buttons.slice(0, 24)) {
            for (let el = button.parentElement; el && el !== document.body; el = el.parentElement) {
                if (/auto|scroll|overlay/.test(getComputedStyle(el).overflowY) &&
                    el.clientHeight > 50 && el.scrollHeight > el.clientHeight) {
                    candidates.add(el);
                }
            }
        }

        let best = null;
        let score = 0;
        for (const el of candidates) {
            const n = buttons.filter(button => el.contains(button)).length;
            if (n > score) {
                score = n;
                best = el;
            }
        }
        return best || document.scrollingElement;
    }

    // 현재 화면에 불러온 닉네임 수집
    function collect(area = document) {
        const buttons = getButtons(area);
        for (const button of buttons) {
            let row = button.parentElement;

            for (let i = 0; row && i < 8 && row !== area && row !== document.body; i++) {
                const text = row.innerText.trim();

                const name = text.replace(
                    /\s*(팔로우 취소|맞팔로우|팔로잉|팔로우)\s*$/,
                    ''
                ).trim();

                const buttonCount = [...row.querySelectorAll(
                    'button, [role="button"]'
                )].filter(b =>
                    followPattern.test(b.innerText.trim())
                ).length;

                if (
                    name &&
                    name !== text &&
                    name.length <= 60 &&
                    !name.includes('\n') &&
                    buttonCount === 1
                ) {
                    let url = '';

                    const link = row.querySelector(
                        'a[href*="/profile/"]'
                    );

                    if (link) {
                        const parsed = new URL(link.href, location.href);

                        if (
                            parsed.origin === location.origin &&
                            /^\/profile\/[^/]+\/?$/.test(parsed.pathname)
                        ) {
                            url = parsed.href;
                        }
                    }

                    const key = url || 'name:' + name;

                    users.set(key, { name, url });
                    break;
                }

                row = row.parentElement;
            }
        }
        return buttons.length;
    }

    // 자동 스크롤: 끝부분의 추가 로딩을 기다리고 제한적으로 다시 접근
    $('cfs-start').onclick = async () => {
        if (running) return;

        let area = findScrollArea();
        if (!area) {
            status.textContent = '팔로워 목록을 찾을 수 없습니다. 목록 화면에서 F5를 눌러 주세요.';
            return;
        }

        running = true;
        stop = false;
        $('cfs-start').disabled = true;
        $('cfs-reset').disabled = true;

        let retries = 0;
        let rounds = 0;
        let rows = 0;
        let noMove = 0;
        let reason = '';

        try {
            area.scrollTo({top: 0, behavior: 'instant'});
            await sleep(800);

            while (!stop) {
                if (new URLSearchParams(location.search).get('type') !== 'follower') {
                    reason = '팔로워 페이지에서 벗어나 수집을 중단했습니다.';
                    break;
                }
                if (!area.isConnected) {
                    area = findScrollArea();
                    if (!area) {
                        reason = '목록 영역이 사라졌습니다. F5 후 다시 수집해 주세요.';
                        break;
                    }
                }

                const before = users.size;
                rows = collect(area);
                if (before !== users.size || rounds === 0) render();

                const top = area.scrollTop;
                const height = area.scrollHeight;
                const atEnd = height - area.clientHeight - top <= 6;

                if (atEnd) {
                    status.textContent = '추가 목록 로딩 확인 중 (' + (retries + 1) + '/5) · 저장 ' + users.size.toLocaleString() + '명';
                    // 바닥 직전으로 조금 이동한 뒤 다시 접근하여 일반 무한 스크롤 로딩을 확인.
                    area.scrollTo({top: Math.max(0, top - Math.min(240, area.clientHeight / 2)), behavior: 'instant'});
                    await sleep(300);
                    if (stop) break;
                    area.scrollTo({top: area.scrollHeight, behavior: 'instant'});
                    await sleep(3000);
                    const after = collect(area);
                    const changed = area.scrollHeight > height + 2 || after > rows || users.size > before;
                    retries = changed ? 0 : retries + 1;
                    rows = after;
                    render();
                    save();

                    if (retries >= 5) {
                        reason = '더 이상 목록이 로딩되지 않아 종료 · 저장 ' + users.size.toLocaleString() + '명 / 현재 목록 버튼 ' + rows.toLocaleString() + '개. 전체 수집 여부는 확인되지 않았습니다.';
                        break;
                    }
                } else {
                    retries = 0;
                    status.textContent = '자동 수집 중... ' + users.size.toLocaleString() + '명 · 스크롤 ' + Math.round(top / Math.max(1, height - area.clientHeight) * 100) + '%';
                    area.scrollTo({top: top + Math.max(60, area.clientHeight * 0.85), behavior: 'instant'});
                    await sleep(650);
                    if (Math.abs(area.scrollTop - top) < 2 && area.scrollHeight === height) {
                        noMove++;
                    } else {
                        noMove = 0;
                    }
                    if (noMove >= 5) {
                        reason = '스크롤이 이동하지 않습니다. 목록을 직접 내려 보거나 F5 후 다시 수집해 주세요.';
                        break;
                    }
                }

                if (++rounds % 10 === 0) save();
            }

            status.textContent = stop
                ? '수집을 중지했습니다.'
                : reason || '수집 종료 (전체 수집 여부 미확인)';

        } catch (error) {
            status.textContent = '수집 오류: ' + error.message;
        } finally {
            save();
            render();
            running = false;
            $('cfs-start').disabled = false;
            $('cfs-reset').disabled = false;
        }
    };

    $('cfs-stop').onclick = () => {
        stop = true;
    };

    query.addEventListener('input', render);

    // 목록 저장 초기화
    $('cfs-reset').onclick = () => {
        if (running) return;
        if (!confirm('저장한 팔로워 목록을 삭제할까요?')) return;

        users.clear();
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

    status.textContent = '수집 준비 완료';
    render();
})();
