// ==UserScript==
// @name         크랙 팔로워 닉네임 검색기
// @namespace    crack-follower-search
// @version      1.0.0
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

    function getButtons() {
        return [...document.querySelectorAll(
            'button, [role="button"]'
        )].filter(el =>
            !panel.contains(el) &&
            el.getClientRects().length &&
            followPattern.test(el.innerText.trim())
        );
    }

    // 팔로워 목록의 스크롤 영역 찾기
    function findScrollArea() {
        const first = getButtons()[0];
        if (!first) return null;

        let el = first.parentElement;

        while (el && el !== document.body) {
            const css = getComputedStyle(el);

            if (
                /auto|scroll|overlay/.test(css.overflowY) &&
                el.clientHeight > 50 &&
                el.scrollHeight > el.clientHeight
            ) {
                return el;
            }

            el = el.parentElement;
        }

        return document.scrollingElement;
    }

    // 현재 화면에 불러온 닉네임 수집
    function collect() {
        for (const button of getButtons()) {
            let row = button.parentElement;

            for (let i = 0; row && i < 8; i++) {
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
    }

    // 자동 스크롤
    $('cfs-start').onclick = async () => {
        if (running) return;

        const area = findScrollArea();

        if (!area) {
            status.textContent = '팔로워 목록을 찾을 수 없습니다.';
            return;
        }

        running = true;
        stop = false;

        $('cfs-start').disabled = true;
        $('cfs-reset').disabled = true;

        let stable = 0;
        let rounds = 0;
        let completed = false;

        try {
            area.scrollTop = 0;
            await sleep(800);

            while (!stop) {
                collect();
                render();

                status.textContent =
                    `자동 수집 중... ${users.size.toLocaleString()}명`;

                const previousTop = area.scrollTop;
                const previousHeight = area.scrollHeight;
                const previousSize = users.size;

                area.scrollTop += Math.max(
                    100,
                    area.clientHeight * 0.8
                );

                await sleep(650);
                collect();

                const unchanged =
                    Math.abs(area.scrollTop - previousTop) < 2 &&
                    area.scrollHeight === previousHeight &&
                    users.size === previousSize;

                stable = unchanged ? stable + 1 : 0;

                if (++rounds % 10 === 0) save();

                if (stable >= 8) {
                    completed = true;
                    break;
                }
            }

            status.textContent = stop
                ? '수집을 중지했습니다.'
                : completed
                    ? '목록 끝에 도달했습니다. 수집 종료.'
                    : '수집 종료';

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
