// 변수 토글 메이커 — 핵심 로직 (화면과 분리, 테스트 가능)
// 프롬프트 글 속 {{이름}} → 실리 기본 기능(setvar/getvar)만 쓰는 토글로 바꿔 준다.
// 결과 프리셋은 확장 없이도 그대로 돌아간다.

export const ID_PREFIX = 'vtm-';
export const EDIT_MARK = '✏️ ';
const MARKS = '➊➋➌➍➎➏➐➑➒➓⓫⓬⓭⓮⓯⓰⓱⓲⓳⓴';

// 실리가 원래 아는 매크로 (기본 매크로 엔진 기준) — 이건 변수로 안 봄
const KNOWN = new Set(`user char group description personality scenario persona mesexamples mesexamplesraw charprompt charinstruction
charjailbreak charversion char_version model original notchar charifnotgroup groupnotmuted systemprompt defaultsystemprompt
exampleseparator chatstart summary authorsnote chardepthprompt creatornotes charcreatornotes input newline trim noop time date weekday
isotime isodate idle_duration lastmessage lastusermessage lastcharmessage lastmessageid firstincludedmessageid firstdisplayedmessageid
lastswipeid currentswipeid allchatrange maxprompt maxprompttokens maxcontext maxcontexttokens maxresponse maxresponsetokens
time_utc pipe instructsystem instructsystemprefix instructsystemsuffix instructinput instructoutput instructstop instructuserfiller
instructsysteminstructionprefix instructfirstoutputprefix instructlastoutputprefix instructfirstinput instructlastinput
instructuserprefix instructusersuffix instructassistantprefix instructassistantsuffix instructsystemprompt
instructseparator instructstorystringprefix instructstorystringsuffix else lastgenerationtype hasextension isMobile ismobile`
    .split(/\s+/).filter(Boolean).map(s => s.toLowerCase()));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function hashName(name) {
    let h = 0x811c9dc5;
    for (const ch of String(name)) {
        h ^= ch.codePointAt(0);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36);
}
export const isOurs = (p) => !!p && typeof p.identifier === 'string' && p.identifier.startsWith(ID_PREFIX);

/** 이름이 '변수'로 쓸 만한지 (실리 기본 매크로·특수 문법이 아닌지) */
export function looksLikeVariable(name, isRegistered = () => false) {
    const n = String(name).trim();
    if (!n || n.length > 40) return false;
    if (/[:{}|<>\n]/.test(n)) return false;
    if (/^[/#!.^~]/.test(n)) return false;
    if (KNOWN.has(n.toLowerCase())) return false;
    if (/^(random|pick|roll|banned|reverse|outlet|datetimeformat|timediff|getvar|setvar|addvar|incvar|decvar|var|getglobalvar|setglobalvar|if|each|unless)\b/i.test(n)) return false;
    try { if (isRegistered(n)) return false; } catch { /* 무시 */ }
    return true;
}

/** 확장이 만든 토글을 읽어서 변수 정의로 되돌림 */
export function readManaged(prompts) {
    const map = new Map();
    for (const p of prompts) {
        if (!isOurs(p)) continue;
        const m = /^vtm-([a-z0-9]+)-(h|o(\d+))$/.exec(p.identifier);
        if (!m) continue;
        const sv = /^\{\{setvar::([^:]+)::([^}]*)\}\}(?:\{\{\/\/[^}]*\}\})?$/.exec(p.content || '');
        if (!sv) continue;
        const name = sv[1];
        if (!map.has(name)) map.set(name, { name, hash: m[1], options: [], mark: '' });
        const v = map.get(name);
        const markMatch = /^(\S)\s/.exec(p.name || '');
        if (markMatch && !v.mark) v.mark = markMatch[1];
        if (m[2] !== 'h') {
            let label = String(p.name || '').replace(/^\S\s+/, '').replace(new RegExp('^' + esc(name) + ':\\s*'), '');
            const editable = label.startsWith(EDIT_MARK);
            if (editable) label = label.slice(EDIT_MARK.length).replace(/\s*\(연필 눌러 바꾸기\)$/, '');
            v.options.push({ idx: Number(m[3]), identifier: p.identifier, label, value: fromStored(sv[2]), editable });
        }
    }
    for (const v of map.values()) v.options.sort((a, b) => a.idx - b.idx);
    return map;
}

/** 프롬프트 글에서 변수 찾기 */
export function scan(prompts, isRegistered) {
    const managed = readManaged(prompts);
    const found = new Map();
    const touch = (name) => {
        if (!found.has(name)) found.set(name, { name, usedIn: [], converted: false, raw: false, options: [], mark: '' });
        return found.get(name);
    };
    for (const p of prompts) {
        if (!p || isOurs(p) || p.marker || typeof p.content !== 'string') continue;
        for (const m of p.content.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
            const inner = m[1];
            const gv = /^getvar::(.+)$/i.exec(inner);
            if (gv) {
                const n = gv[1].trim();
                if (!managed.has(n)) continue;
                const v = touch(n);
                v.converted = true;
                if (!v.usedIn.includes(p.name)) v.usedIn.push(p.name);
                continue;
            }
            if (!looksLikeVariable(inner, isRegistered)) continue;
            const v = touch(inner.trim());
            v.raw = true;
            if (!v.usedIn.includes(p.name)) v.usedIn.push(p.name);
        }
    }
    for (const [n, mv] of managed) {
        const v = touch(n);
        v.options = mv.options.map(o => ({ label: o.label, value: o.value, identifier: o.identifier, editable: o.editable }));
        v.mark = mv.mark;
        v.managed = true;
    }
    return [...found.values()];
}

// 실리 setvar 는 값에 } 를 못 넣음 → {{user}}/{{char}} 는 실리 옛 표기 <USER>/<BOT> 로 바꿔 저장
const toStored = (v) => v.replace(/\{\{\s*user\s*\}\}/gi, '<USER>').replace(/\{\{\s*char\s*\}\}/gi, '<BOT>');
const fromStored = (v) => v.replace(/<USER>/g, '{{user}}').replace(/<BOT>/g, '{{char}}');

/** 선택지 값 검사. 문제 있으면 쉬운 말로 */
export function checkValue(value) {
    const problems = [];
    const stored = toStored(String(value ?? ''));
    if (/[{}]/.test(stored)) problems.push('{ } 괄호나 {{user}}·{{char}} 말고 다른 매크로는 넣을 수 없어요 (실리 변수에서 글이 잘려요).');
    const t = stored;
    if (t.trim() !== '' && !isNaN(Number(t)) && String(Number(t)) !== t) problems.push(`숫자만 있는 값은 실리가 바꿔 버려요 ("${t}" → "${Number(t)}"). 글자를 붙여 주세요 (예: "${t}자").`);
    return { ok: problems.length === 0, problems, stored };
}

function nextMark(prompts, keep) {
    if (keep) return keep;
    const used = new Set(prompts.filter(isOurs).map(p => (/^(\S)\s/.exec(p.name || '') || [])[1]));
    for (const ch of MARKS) if (!used.has(ch)) return ch;
    return '◆';
}

/**
 * 변수 하나를 토글로 만들거나 다시 만듦.
 * @param {{prompts: any[], prompt_order: {character_id:any, order:{identifier:string, enabled:boolean}[]}[]}} settings
 * @param {string} name
 * @param {{label:string, value:string}[]} options
 * @param {number} defaultIndex  처음에 켜 둘 선택지 (-1 이면 모두 끔)
 */
export function applyVariable(settings, name, options, defaultIndex = 0) {
    name = String(name).trim();
    if (!name) throw new Error('변수 이름이 비었어요');
    const clean = options.map(o => ({ label: String(o.label ?? '').trim(), value: String(o.value ?? ''), editable: !!o.editable })).filter(o => o.label || o.value);
    if (!clean.length) throw new Error(`"${name}" 선택지를 하나 이상 적어 주세요`);
    clean.forEach((o, i) => { if (!o.label) o.label = `선택지 ${i + 1}`; });
    const labels = new Set();
    for (const o of clean) {
        if (labels.has(o.label)) throw new Error(`"${name}"에 같은 이름의 선택지 "${o.label}"가 두 개 있어요`);
        labels.add(o.label);
        const c = checkValue(o.value);
        if (!c.ok) throw new Error(`"${name}: ${o.label}" — ${c.problems.join(' ')}`);
    }
    const h = hashName(name);
    const prefix = `${ID_PREFIX}${h}-`;
    const old = settings.prompts.filter(p => p && typeof p.identifier === 'string' && p.identifier.startsWith(prefix));
    const keepMark = old.length ? (/^(\S)\s/.exec(old[0].name || '') || [])[1] : null;
    const mark = nextMark(settings.prompts.filter(p => !old.includes(p)), keepMark);

    const header = {
        identifier: `${prefix}h`, name: `${mark} ━━ ${name} ━━ (하나만 켜기)`, role: 'system',
        content: `{{setvar::${name}::}}`, system_prompt: false, marker: false,
        injection_position: 0, injection_depth: 4, injection_order: 100, injection_trigger: [], forbid_overrides: false,
    };
    const opts = clean.map((o, i) => ({
        identifier: `${prefix}o${i}`,
        name: o.editable ? `${mark} ${name}: ${EDIT_MARK}${o.label} (연필 눌러 바꾸기)` : `${mark} ${name}: ${o.label}`,
        role: 'system',
        content: `{{setvar::${name}::${toStored(o.value)}}}` + (o.editable ? '{{// ← 바로 앞 :: 뒤의 글만 원하는 글로 바꾸세요. 괄호와 :: 는 지우지 마세요}}' : ''), system_prompt: false, marker: false,
        injection_position: 0, injection_depth: 4, injection_order: 100, injection_trigger: [], forbid_overrides: false,
    }));
    const fresh = [header, ...opts];
    const freshIds = new Set(fresh.map(p => p.identifier));

    // 프롬프트 목록 교체
    const firstOldIdx = settings.prompts.findIndex(p => old.includes(p));
    settings.prompts = settings.prompts.filter(p => !old.includes(p));
    settings.prompts.splice(firstOldIdx >= 0 ? Math.min(firstOldIdx, settings.prompts.length) : settings.prompts.length, 0, ...fresh);

    // 순서 목록(캐릭터별 포함) 교체: 원래 자리 유지, 처음이면 다른 변수 토글 바로 뒤(없으면 맨 위)
    const oldIds = new Set(old.map(p => p.identifier));
    for (const list of settings.prompt_order || []) {
        const order = list.order || (list.order = []);
        const prevOn = new Map(order.filter(e => oldIds.has(e.identifier)).map(e => [e.identifier, e.enabled]));
        let at = order.findIndex(e => oldIds.has(e.identifier));
        const rest = order.filter(e => !oldIds.has(e.identifier) && !freshIds.has(e.identifier));
        if (at < 0) {
            let lastOurs = -1;
            rest.forEach((e, i) => { if (e.identifier.startsWith(ID_PREFIX)) lastOurs = i; });
            at = lastOurs + 1;
        } else {
            at = order.slice(0, at).filter(e => !oldIds.has(e.identifier) && !freshIds.has(e.identifier)).length;
        }
        const entries = fresh.map((p, i) => ({
            identifier: p.identifier,
            enabled: i === 0 ? (prevOn.has(p.identifier) ? prevOn.get(p.identifier) : true) : (i - 1) === defaultIndex,
        }));
        rest.splice(at, 0, ...entries);
        list.order = rest;
    }

    // 본문의 {{이름}} → {{getvar::이름}}
    const re = new RegExp(`\\{\\{\\s*${esc(name)}\\s*\\}\\}`, 'g');
    let replaced = 0;
    for (const p of settings.prompts) {
        if (!p || isOurs(p) || p.marker || typeof p.content !== 'string') continue;
        p.content = p.content.replace(re, () => { replaced++; return `{{getvar::${name}}}`; });
    }
    return { mark, replaced, created: fresh.length };
}

/** 변수 없애기: 토글 지우고 본문을 다시 {{이름}} 으로 */
export function removeVariable(settings, name) {
    const prefix = `${ID_PREFIX}${hashName(name)}-`;
    const ids = new Set(settings.prompts.filter(p => p?.identifier?.startsWith(prefix)).map(p => p.identifier));
    settings.prompts = settings.prompts.filter(p => !ids.has(p?.identifier));
    for (const list of settings.prompt_order || []) list.order = (list.order || []).filter(e => !ids.has(e.identifier));
    const re = new RegExp(`\\{\\{\\s*getvar::${esc(name)}\\s*\\}\\}`, 'g');
    for (const p of settings.prompts) {
        if (!p || p.marker || typeof p.content !== 'string') continue;
        p.content = p.content.replace(re, `{{${name}}}`);
    }
}

/** 미리보기: 선택지 값을 넣었을 때 해당 줄 */
export function preview(prompts, name, value) {
    const out = [];
    const re = new RegExp(`\\{\\{\\s*(?:getvar::)?${esc(name)}\\s*\\}\\}`, 'g');
    for (const p of prompts) {
        if (!p || isOurs(p) || p.marker || typeof p.content !== 'string' || !re.test(p.content)) continue;
        re.lastIndex = 0;
        for (const line of p.content.split('\n')) {
            if (!re.test(line)) continue;
            re.lastIndex = 0;
            out.push({ prompt: p.name, line: line.replace(re, value) });
        }
    }
    return out;
}
