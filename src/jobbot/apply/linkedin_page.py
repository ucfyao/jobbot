"""LinkedIn Easy Apply page functions, from v1 (linkedin_apply.py and lib/linkedin_form.py) as they are.

They work on a Playwright/patchright page and read the modal through page.evaluate, which copes with
both the old modal and the newer SDUI apply flow. Tested against v1's HTML fixtures in a real browser.
One fix (marked "jobbot fix"): a radio group is labelled by its fieldset legend, where v1 took the
option's own label, so every yes/no question fell to the person.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from pathlib import Path
from typing import Any

MODAL_SELECTOR = "dialog, div[role='dialog']"


@dataclass(frozen=True)
class StepAction:
    kind: str
    label: str
    answered_fields: tuple[str, ...] = ()


async def advance_or_stop(page: Any) -> StepAction:
    result = await page.evaluate(
        """(modalSelector) => {
          const modal = document.querySelector(modalSelector);
          if (!modal) return {kind: "no_modal", label: ""};
          const buttons = [...modal.querySelectorAll('button')];
          const submitWords = ["submit", "submit application", "send application"];
          for (const button of buttons) {
            const text = (button.innerText || "").trim().toLowerCase();
            const aria = (button.getAttribute("aria-label") || "").toLowerCase();
            const type = (button.getAttribute("type") || "").toLowerCase();
            const submitSemantic =
              type === "submit" ||
              submitWords.some(word => text.includes(word) || aria.includes(word));
            if (!button.disabled && submitSemantic) {
              return {kind: "awaiting_submit", label: text || aria || type};
            }
          }
          const nextWords = ["review", "next", "continue", "continue applying", "save and continue"];
          for (const wanted of nextWords) {
            const button = buttons.find(candidate => {
              const text = (candidate.innerText || "").trim().toLowerCase();
              const aria = (candidate.getAttribute("aria-label") || "").toLowerCase();
              return !candidate.disabled &&
                (text === wanted || text.startsWith(wanted) || aria.includes(wanted));
            });
            if (button) {
              button.click();
              return {kind: "next", label: wanted};
            }
          }
          return {kind: "blocked", label: buttons.map(b => b.innerText).join(" | ")};
        }""",
        MODAL_SELECTOR,
    )
    return StepAction(kind=result["kind"], label=result.get("label", ""))


async def is_easy_apply_visible(page: Any, timeout: float = 15) -> bool:
    """检测页面有没有 Easy Apply 按钮/链接（LinkedIn 有时用 <a>，有时用 <button>）

    新版页面登录态要 ~6s 才渲染出按钮，轮询最多 timeout 秒，出现即返回。
    """
    for _ in range(int(timeout)):
        await asyncio.sleep(1)
        try:
            found = await page.evaluate(
                """() => {
                  for (const el of document.querySelectorAll('button, a')) {
                    const txt = (el.innerText || '').toLowerCase().trim();
                    const lab = (el.getAttribute('aria-label') || '').toLowerCase();
                    if (txt.includes('easy apply') || lab.includes('easy apply')) return true;
                  }
                  return false;
                }"""
            )
        except Exception:
            found = False
        if found:
            return True
    return False


async def click_easy_apply(page: Any) -> bool:
    """触发当前岗位的 Easy Apply，避免误点 More jobs 等推荐区链接。"""
    try:
        # 1. 当前岗位主按钮有明确的 "Easy Apply to <job>" aria-label。
        clicked = await page.evaluate(
            """() => {
              for (const button of document.querySelectorAll('button')) {
                const label = (button.getAttribute('aria-label') || '').trim();
                if (/^easy apply to\\b/i.test(label)) {
                  button.click();
                  return true;
                }
              }
              return false;
            }"""
        )
        if clicked:
            await page.wait_for_selector(MODAL_SELECTOR, timeout=12000)
            return True

        # 2. 老式主按钮只有精确的可见文本；不接受侧栏常见的 <a>。
        clicked = await page.evaluate(
            """() => {
              for (const button of document.querySelectorAll('button')) {
                const text = (button.innerText || '').trim();
                if (/^easy apply$/i.test(text)) {
                  button.click();
                  return true;
                }
              }
              return false;
            }"""
        )
        if clicked:
            await page.wait_for_selector(MODAL_SELECTOR, timeout=12000)
            return True

        # 3. 新版 SDUI flow 仅接受明确的 apply URL，不扫描任意 Easy Apply 链接。
        href = await page.evaluate(
            """() => {
              for (const a of document.querySelectorAll('a')) {
                const label = (a.getAttribute('aria-label') || '').trim();
                if (/^easy apply to\\b/i.test(label) &&
                    a.href && a.href.includes('openSDUIApplyFlow')) return a.href;
              }
              return null;
            }"""
        )
        if href:
            await page.goto(href, wait_until="domcontentloaded", timeout=30000)
            await asyncio.sleep(3)
            await page.wait_for_selector(MODAL_SELECTOR, timeout=12000)
            return True

        return False
    except Exception:
        return False


async def upload_resume(page: Any, pdf_path: Path) -> bool:
    """如果当前 step 有上传简历的字段，用我们的 PDF 覆盖默认"""
    try:
        # LinkedIn 把 file input 隐藏起来，要直接 set_input_files
        upload_input = page.locator("input[type='file']").first
        if await upload_input.count() > 0:
            await upload_input.set_input_files(str(pdf_path))
            await asyncio.sleep(1.5)
            return True
        # 新版弹窗没有预置 file input，只有 "Upload resume" 按钮（点了弹系统文件框）；
        # 上传后新文件排第一并自动选中。没有这步会静默沿用账号里上一次的旧简历。
        has_button = await page.evaluate(
            """(modalSelector) => [...document.querySelectorAll(modalSelector)].some(m =>
                [...m.querySelectorAll('button')].some(b => (b.innerText || '').trim() === 'Upload resume'))""",
            MODAL_SELECTOR,
        )
        if has_button:
            async with page.expect_file_chooser(timeout=8000) as chooser_info:
                await page.evaluate(
                    """(modalSelector) => {
                      for (const m of document.querySelectorAll(modalSelector))
                        for (const b of m.querySelectorAll('button'))
                          if ((b.innerText || '').trim() === 'Upload resume') { b.click(); return; }
                    }""",
                    MODAL_SELECTOR,
                )
            chooser = await chooser_info.value
            await chooser.set_files(str(pdf_path))
            await asyncio.sleep(3)
            return True
    except Exception:
        pass
    return False


async def detect_modal_fields(page: Any) -> list[dict]:
    """收集当前 modal 内所有 form 字段（label-driven，兼容新版 SDUIApplyFlow）。

    返回: [{label, type, filled, options, input_id}, ...]
    其中 input_id 用于 fill_field 精确定位
    """
    fields = await page.evaluate(
        """(modalSelector) => {
          const modal = document.querySelector(modalSelector);
          if (!modal) return [];

          // 找 label 文字（处理 "Email\\nEmail" 这种 visible+sr-only 重复）
          function cleanLabel(t) {
            const lines = (t || '').split('\\n').map(s => s.trim()).filter(Boolean);
            // 去重保留第一行
            return lines[0] || '';
          }
          // 给一个 input 找最近的 label
          function findLabel(inp) {
            // 1. label[for=id]
            if (inp.id) {
              const l = modal.querySelector('label[for="' + CSS.escape(inp.id) + '"]');
              if (l) return cleanLabel(l.innerText);
            }
            // 2. closest label ancestor
            const lblAnc = inp.closest('label');
            if (lblAnc) return cleanLabel(lblAnc.innerText);
            // 3. aria-labelledby
            const ll = inp.getAttribute('aria-labelledby');
            if (ll) {
              const el = modal.querySelector('#' + CSS.escape(ll));
              if (el) return cleanLabel(el.innerText);
            }
            // 4. aria-label
            const al = inp.getAttribute('aria-label');
            if (al) return cleanLabel(al);
            // 5. 走 DOM 上 N 层找最近的 label / legend
            let p = inp.parentElement;
            for (let i = 0; i < 5 && p; i++) {
              const l = p.querySelector('label, legend');
              if (l && !l.contains(inp)) return cleanLabel(l.innerText);
              p = p.parentElement;
            }
            return '';
          }

          // 抄 Ultimate _is_meaningful_existing_answer 的 placeholder 黑名单
          const placeholders = new Set([
            'select an option', 'choose an option', 'select', 'choose',
            'please select', 'empty response', 'no info', '-- select --', '--',
          ]);
          function isMeaningful(v) {
            if (!v) return false;
            const lc = v.trim().toLowerCase();
            if (!lc) return false;
            return !placeholders.has(lc);
          }

          // 跳过非 form-data 的 input：button / submit / reset / image / file / hidden
          const skipTypes = new Set(['hidden', 'file', 'button', 'submit', 'reset', 'image']);
          // 跳过明显是 action 不是问题的 label（"Deselect", "Remove resume"）
          const actionLabelRe = /^(deselect|remove|delete|upload|select resume|change resume|use a different)\\b/i;

          const out = [];
          const seen = new Set();
          const seenRadioNames = new Set();
          const all = modal.querySelectorAll('input, textarea, select');
          for (const inp of all) {
            if (skipTypes.has(inp.type)) continue;
            // radio 同 name 只算一次
            if (inp.type === 'radio' && inp.name) {
              if (seenRadioNames.has(inp.name)) continue;
              seenRadioNames.add(inp.name);
            }
            // jobbot fix: a radio group's question is its fieldset legend, not the option's own label ("Yes")
            const legend = inp.type === 'radio' ? inp.closest('fieldset')?.querySelector('legend') : null;
            const label = legend ? cleanLabel(legend.innerText) : findLabel(inp);
            if (!label) continue;
            if (actionLabelRe.test(label)) continue;
            const key = label + '|' + (inp.id || inp.name || '');
            if (seen.has(key)) continue;
            seen.add(key);

            const type = (inp.tagName === 'TEXTAREA') ? 'textarea'
                       : (inp.tagName === 'SELECT') ? 'select'
                       : (inp.type || 'text');

            // SELECT：如果当前选中的 option 文本是 placeholder，算 unfilled
            let rawValue = (inp.value || '').trim();
            let filled = '';
            if (type === 'select') {
              const sel = inp.options ? inp.options[inp.selectedIndex] : null;
              const selText = sel ? (sel.innerText || '').trim() : rawValue;
              filled = isMeaningful(selText) ? selText : '';
            } else if (type === 'radio') {
              // radio：检查同 name 有没有任何一个被选中
              const name = inp.name;
              if (name) {
                const checked = modal.querySelector('input[type="radio"][name="' + CSS.escape(name) + '"]:checked');
                filled = checked ? 'checked' : '';
              }
            } else if (type === 'checkbox') {
              filled = inp.checked ? 'checked' : '';
            } else {
              filled = isMeaningful(rawValue) ? rawValue : '';
            }
            let options = [];
            if (type === 'select') {
              for (const o of inp.querySelectorAll('option')) {
                const t = (o.innerText || '').trim();
                if (t && t.toLowerCase() !== 'select an option') options.push(t);
              }
            } else if (type === 'radio') {
              const name = inp.name;
              if (name) {
                const radios = modal.querySelectorAll('input[type="radio"][name="' + CSS.escape(name) + '"]');
                for (const r of radios) {
                  const lb = r.closest('label') || (r.id ? modal.querySelector('label[for="' + CSS.escape(r.id) + '"]') : null);
                  if (lb) options.push(cleanLabel(lb.innerText));
                }
              }
            }
            out.push({ label, type, filled, options, input_id: inp.id || '' });
          }
          return out;
        }""",
        MODAL_SELECTOR,
    )
    return fields or []


async def fill_field(page: Any, input_id: str, value: str, field_type: str) -> bool:
    """用 input_id 直接定位 + 填值（兼容新版 SDUIApplyFlow）"""
    if not input_id:
        return False
    return await page.evaluate(
        """([id, value, type]) => {
          const inp = document.getElementById(id);
          if (!inp) return false;
          // SELECT
          if (inp.tagName === 'SELECT') {
            for (const o of inp.querySelectorAll('option')) {
              if (o.innerText.trim() === value || o.value === value) {
                inp.value = o.value;
                inp.dispatchEvent(new Event('change', {bubbles: true}));
                return true;
              }
            }
            // 模糊匹配
            for (const o of inp.querySelectorAll('option')) {
              const t = o.innerText.toLowerCase();
              if (t && t.includes(value.toLowerCase().slice(0, 20))) {
                inp.value = o.value;
                inp.dispatchEvent(new Event('change', {bubbles: true}));
                return true;
              }
            }
            return false;
          }
          // RADIO
          if (type === 'radio' || inp.type === 'radio') {
            const name = inp.name;
            if (!name) return false;
            const radios = document.querySelectorAll('input[type="radio"][name="' + CSS.escape(name) + '"]');
            for (const r of radios) {
              const lb = r.closest('label') || (r.id ? document.querySelector('label[for="' + CSS.escape(r.id) + '"]') : null);
              const t = lb ? lb.innerText.trim() : '';
              if (t === value || t.toLowerCase() === value.toLowerCase()) { r.click(); return true; }
            }
            return false;
          }
          // CHECKBOX
          if (inp.type === 'checkbox') {
            const want = value.toLowerCase() === 'true' || value.toLowerCase() === 'yes';
            if (inp.checked !== want) inp.click();
            return true;
          }
          // TEXT / NUMBER / TEXTAREA
          inp.focus();
          inp.value = value;
          inp.dispatchEvent(new Event('input', {bubbles: true}));
          inp.dispatchEvent(new Event('change', {bubbles: true}));
          return true;
        }""",
        [input_id, value, field_type],
    )


async def detect_modal_errors(page: Any) -> list[str]:
    """检测 modal 内有没有 error message / aria-invalid 字段"""
    return (
        await page.evaluate(
            """(modalSelector) => {
          const modal = document.querySelector(modalSelector);
          if (!modal) return [];
          const errors = [];
          // 1. 显式 error 文字（LinkedIn 用红色提示，class 含 error/invalid）
          for (const el of modal.querySelectorAll('[class*="error" i], [class*="invalid" i], [role="alert"]')) {
            const t = (el.innerText || '').trim();
            if (t && t.length < 200) errors.push(t);
          }
          // 2. aria-invalid="true" 的字段
          for (const el of modal.querySelectorAll('[aria-invalid="true"]')) {
            const lab = el.getAttribute('aria-label') || (el.id || 'unknown');
            errors.push('invalid: ' + lab);
          }
          return [...new Set(errors)].slice(0, 5);
        }""",
            MODAL_SELECTOR,
        )
        or []
    )


async def scroll_modal_to_bottom(page: Any) -> None:
    """滚动 modal 内 scrollable 区域到底（让 Submit/Review 按钮可见）"""
    try:
        await page.evaluate(
            """(modalSelector) => {
              const modal = document.querySelector(modalSelector);
              if (!modal) return;
              // 找 scrollable container
              const scrollables = [modal, ...modal.querySelectorAll('div')];
              for (const el of scrollables) {
                if (el.scrollHeight > el.clientHeight + 20) {
                  el.scrollTop = el.scrollHeight;
                }
              }
            }""",
            MODAL_SELECTOR,
        )
    except Exception:
        pass
