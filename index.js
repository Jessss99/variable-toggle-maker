// 변수 토글 메이커 — 실리태번 확장 (만드는 사람용)
// 프롬프트에 {{글자수}}처럼 쓰면, 선택지만 적어 주면 토글을 알아서 만들어 준다.
// 만들어진 프리셋은 실리 기본 기능만 쓰므로, 받는 사람은 이 확장이 없어도 된다.
import { promptManager } from '../../../openai.js';
import { callGenericPopup, POPUP_TYPE } from '../../../popup.js';
import { scan, applyVariable, removeVariable, checkValue, preview } from './core.js';

const NS = 'vtm';

const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid));
    return el;
};
const toast = (type, msg) => { try { toastr[type](msg, '변수 토글'); } catch { /* 없음 */ } };

function settings() {
    if (!promptManager || !promptManager.serviceSettings) throw new Error('프롬프트 관리자가 아직 준비되지 않았어요. 채팅 완성(Chat Completion) 연결에서 써 주세요.');
    return promptManager.serviceSettings;
}
function currentOrder() {
    try { return promptManager.getPromptOrderForCharacter(promptManager.activeCharacter) || []; } catch { return []; }
}
function isRegistered(name) {
    try {
        const ctx = SillyTavern.getContext();
        if (ctx?.macros?.registry?.hasMacro) return ctx.macros.registry.hasMacro(name);
    } catch { /* 무시 */ }
    return false;
}
function refreshPromptManager() {
    try { promptManager.render(); } catch (e) { console.warn('[vtm] render', e); }
    try { promptManager.saveServiceSettings(); } catch (e) { console.warn('[vtm] save', e); }
}

// ───────── 화면 ─────────
function openPanel() {
    try {
        openPanelInner();
    } catch (e) {
        console.error('[vtm] 열기 실패', e);
        toast('error', `창을 못 열었어요: ${e?.message || e}`);
    }
}

function openPanelInner() {
    settings(); // 프롬프트 관리자 없으면 여기서 안내
    const body = h('div', { class: `${NS}-body` });
    const saveBtn = h('button', { class: `${NS}-btn ${NS}-primary`, type: 'button', onclick: () => {
        const btn = document.getElementById('update_oai_preset');
        if (!btn) { toast('warning', '프리셋 저장 버튼을 못 찾았어요. 프리셋 옆 저장(💾) 버튼을 직접 눌러 주세요.'); return; }
        btn.click();
        saveBtn.textContent = '저장했어요 ✓';
        setTimeout(() => { saveBtn.textContent = '💾 프리셋에 저장'; }, 1800);
    } }, '💾 프리셋에 저장');

    const render = () => {
        body.replaceChildren();
        let vars = [];
        try {
            vars = scan(settings().prompts, isRegistered);
        } catch (e) {
            body.append(h('div', { class: `${NS}-msg ${NS}-bad` }, `프롬프트를 읽다가 문제가 생겼어요: ${e?.message || e}`));
            return;
        }
        const order = currentOrder();
        body.append(h('div', { class: `${NS}-intro` },
            h('div', {}, '프롬프트 글에 ', h('code', {}, '{{글자수}}'), '처럼 바꿀 자리를 쓰면 여기 나타나요.'),
            h('div', {}, '선택지를 적고 ', h('b', {}, '토글 만들기'), '를 누르면 프롬프트 목록에 토글이 생겨요. 받는 사람은 이 확장 없이 토글만 켜면 돼요.'),
        ));
        if (!vars.length) {
            body.append(h('div', { class: `${NS}-empty` },
                h('div', {}, '지금 프리셋에서 찾은 자리가 없어요.'),
                h('div', { class: `${NS}-muted` }, '프롬프트 하나를 연필로 열어 "분량: {{글자수}}"처럼 쓰고 저장한 뒤, 아래 "다시 찾기"를 눌러 보세요.'),
            ));
            return;
        }
        for (const v of vars) {
            try { body.append(varCard(v, order, render)); } catch (e) { body.append(h('div', { class: `${NS}-msg ${NS}-bad` }, `{{${v.name}}} 칸을 그리다 문제: ${e?.message || e}`)); }
        }
    };

    const box = h('div', { class: `${NS}-box` },
        h('h3', { class: `${NS}-title` }, '변수 토글 만들기'),
        body,
        h('div', { class: `${NS}-foot` },
            h('button', { class: `${NS}-btn`, type: 'button', onclick: render }, '↻ 다시 찾기'),
            saveBtn,
        ),
    );
    render();
    // 실리 기본 팝업으로 띄움 (폰에서도 맨 위에 뜸)
    callGenericPopup(box, POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '닫기' });
}

function varCard(v, order, rerender) {
    const enabledOf = (id) => order.find(e => e.identifier === id)?.enabled;
    let rows = v.options.length
        ? v.options.map(o => ({ label: o.label, value: o.value, editable: !!o.editable, on: !!enabledOf(o.identifier) }))
        : [{ label: '', value: '', on: true }, { label: '', value: '', on: false }];
    if (!rows.some(r => r.on) && !v.options.length) rows[0].on = true;

    const msg = h('div', { class: `${NS}-msg` });
    const list = h('div', { class: `${NS}-rows` });
    const prev = h('div', { class: `${NS}-preview`, hidden: true });
    const groupName = `${NS}-def-${Math.random().toString(36).slice(2)}`;

    const drawRows = () => {
        list.replaceChildren();
        rows.forEach((r, i) => {
            const label = h('input', { class: `${NS}-in`, type: 'text', placeholder: `선택지 이름 (예: ${['짧게', '보통', '길게'][i] || '선택지'})`, value: r.label, oninput: (e) => { r.label = e.target.value; } });
            const val = h('textarea', { class: `${NS}-in ${NS}-ta`, rows: '2', placeholder: `{{${v.name}}} 자리에 들어갈 글 (직접 쓰기면 예: 여기에 작가 이름)`, oninput: (e) => { r.value = e.target.value; warn(); } });
            val.value = r.value;
            const warnEl = h('div', { class: `${NS}-warn` });
            const warn = () => {
                const c = checkValue(r.value);
                warnEl.textContent = c.ok ? '' : c.problems.join(' ');
            };
            warn();
            const radio = h('input', { type: 'radio', name: groupName, checked: r.on, onchange: () => { rows.forEach((x, k) => { x.on = k === i; }); } });
            list.append(h('div', { class: `${NS}-row` },
                h('div', { class: `${NS}-rowtop` },
                    label,
                    h('button', { class: `${NS}-del`, type: 'button', title: '이 선택지 빼기', onclick: () => { rows.splice(i, 1); drawRows(); } }, '✕'),
                ),
                val, warnEl,
                h('label', { class: `${NS}-def` }, radio, h('span', {}, '처음에 이걸 켜 두기')),
                h('label', { class: `${NS}-def` },
                    h('input', { type: 'checkbox', checked: !!r.editable, onchange: (e) => { r.editable = e.target.checked; } }),
                    h('span', {}, '받는 사람이 직접 고쳐 쓸 수 있게 (✏️)')),
            ));
        });
    };
    drawRows();

    const apply = () => {
        msg.className = `${NS}-msg`;
        msg.textContent = '';
        try {
            const def = rows.findIndex(r => r.on);
            const st = settings();
            const res = applyVariable(st, v.name, rows, def);
            refreshPromptManager();
            msg.classList.add(`${NS}-ok`);
            msg.textContent = `${res.mark} 토글 ${res.created - 1}개를 만들었어요${res.replaced ? ` (본문 ${res.replaced}곳 연결)` : ''}. 아래 '프리셋에 저장'까지 눌러 주세요.`;
            toast('success', `{{${v.name}}} 토글을 만들었어요`);
            setTimeout(rerender, 900);
        } catch (e) {
            msg.classList.add(`${NS}-bad`);
            msg.textContent = e.message;
        }
    };
    const showPreview = () => {
        prev.hidden = !prev.hidden;
        if (prev.hidden) return;
        prev.replaceChildren();
        const all = settings().prompts;
        for (const r of rows) {
            if (!r.label && !r.value) continue;
            const lines = preview(all, v.name, r.value);
            prev.append(h('div', { class: `${NS}-pv` },
                h('b', {}, r.label || '(이름 없음)'),
                ...(lines.length ? lines.map(l => h('div', { class: `${NS}-pvline` }, h('span', { class: `${NS}-muted` }, `${l.prompt} › `), l.line)) : [h('div', { class: `${NS}-muted` }, '이 변수를 쓰는 줄이 없어요')]),
            ));
        }
    };
    const remove = () => {
        if (!confirm(`{{${v.name}}} 토글을 지우고, 본문은 다시 {{${v.name}}} 글자로 돌려 놓을까요?`)) return;
        removeVariable(settings(), v.name);
        refreshPromptManager();
        toast('info', `{{${v.name}}} 토글을 지웠어요`);
        rerender();
    };

    const status = v.managed ? `${v.mark || ''} 토글 있음`.trim() : '새로 찾음';
    return h('div', { class: `${NS}-card` },
        h('div', { class: `${NS}-cardhead` },
            h('code', { class: `${NS}-name` }, `{{${v.name}}}`),
            h('span', { class: `${NS}-badge ${v.managed ? `${NS}-badge-on` : ''}` }, status),
        ),
        h('div', { class: `${NS}-muted ${NS}-used` }, v.usedIn.length ? `쓰인 곳: ${v.usedIn.join(', ')}` : '본문에서 안 쓰이고 있어요'),
        list,
        h('button', { class: `${NS}-add`, type: 'button', onclick: () => { rows.push({ label: '', value: '', on: false }); drawRows(); } }, '+ 선택지 추가'),
        h('div', { class: `${NS}-actions` },
            h('button', { class: `${NS}-btn ${NS}-primary`, type: 'button', onclick: apply }, v.managed ? '토글 다시 만들기' : '토글 만들기'),
            h('button', { class: `${NS}-btn`, type: 'button', onclick: showPreview }, '미리보기'),
            v.managed ? h('button', { class: `${NS}-btn ${NS}-danger`, type: 'button', onclick: remove }, '없애기') : null,
        ),
        msg, prev,
    );
}

// ───────── 버튼 달기 ─────────
function addWandButton() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu || document.getElementById(`${NS}_wand`)) return;
    const item = h('div', { id: `${NS}_wand`, class: 'list-group-item flex-container flexGap5', onclick: openPanel },
        h('div', { class: 'fa-solid fa-sliders extensionsMenuExtensionButton' }),
        h('span', {}, '변수 토글 만들기'),
    );
    menu.append(item);
}
function addFooterButton() {
    const footer = document.querySelector('.completion_prompt_manager_footer');
    if (!footer || footer.querySelector(`.${NS}-footbtn`)) return;
    footer.append(h('a', { class: `menu_button fa-solid fa-sliders fa-fw ${NS}-footbtn`, title: '변수 토글 만들기', onclick: openPanel }));
}

function addSettingsDrawer() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host || document.getElementById(`${NS}_settings`)) return;
    const wrap = document.createElement('div');
    wrap.id = `${NS}_settings`;
    wrap.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>변수 토글 메이커</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <div class="${NS}-setdesc">프롬프트에 <code>{{글자수}}</code>처럼 쓴 자리를 찾아서 토글로 만들어 줘요.</div>
                <div class="menu_button ${NS}-open"><i class="fa-solid fa-sliders"></i> 변수 토글 만들기 열기</div>
            </div>
        </div>`;
    wrap.querySelector(`.${NS}-open`).addEventListener('click', openPanel);
    host.append(wrap);
}

jQuery(() => {
    try { addSettingsDrawer(); } catch (e) { console.error('[vtm] 설정 칸', e); }
    addWandButton();
    addFooterButton();
    let pending = false;
    const mo = new MutationObserver(() => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; addFooterButton(); addWandButton(); addSettingsDrawer(); });
    });
    const target = document.getElementById('completion_prompt_manager') || document.body;
    mo.observe(target, { childList: true, subtree: true });
});
