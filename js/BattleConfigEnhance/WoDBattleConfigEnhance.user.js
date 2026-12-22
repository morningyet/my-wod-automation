// ==UserScript==
// @name         WoD 战斗设置增强
// @name:en      WoD Battle Config Enhance
// @namespace    https://www.christophero.xyz
// @description  战斗设置页增强：置顶/置底/限启/循环/插入等操作按钮 + 多选/复制/跨层粘贴动作 + 回合标注（中文回合徽章与回合内序号、回合组浅蓝/浅灰底色、点击徽章配置该回合几动并随方案保存）+ 从表格/网页生成的 JSON 导入配置（wod-battle-config/v1）。增强部分原作 DotIN13 / Christophero，回合标注 morningyet。
// @author       DotIN13
// @include      https://*.wannaexpresso.com/wod/spiel/hero/skillconf*
// @include      http*://*.world-of-dungeons.*/wod/spiel/hero/skillconf*
// @grant        GM_setValue
// @grant        GM_getValue
// @modifier     Christophero, morningyet
// @version      2026.12.22.1
// @updateURL    https://raw.githubusercontent.com/morningyet/my-wod-automation/master/js/BattleConfigEnhance/WoDBattleConfigEnhance.user.js
// @downloadURL  https://raw.githubusercontent.com/morningyet/my-wod-automation/master/js/BattleConfigEnhance/WoDBattleConfigEnhance.user.js
// ==/UserScript==

/*
 * 三块功能（互不冲突，已合并为单脚本；js/wod-round-badge 已停用并入本脚本）：
 *
 * 【操作增强】（原 WoDBattleConfigEnhance）
 *   - WodUiList/WodUiPositionList 补丁 moveTo：任意位置移动
 *   - WodUiActionList 补丁 insertAction：指定位置插入动作
 *   - 每个动作/站位列表加按钮列：置顶/置底/仅启用选中/全启用/清空/循环/复制插入
 *   - 动作列表多选（「多」按钮）→ 复制（「复」）→ 跨层/跨回合前回合中/跨地城决斗粘贴（「粘」），
 *     剪贴板存 GM/localStorage，贴入时还原技能/道具/位置/执行模式/启用状态
 *
 * 【配置导入】（wod-battle-config/v1 JSON）
 *   - 右下角「导入配置」按钮：选 JSON → 选方案/角色 → 预览 → 应用到页面
 *   - JSON 由 .claude/skills/wod-config-import 从在线表格/Excel/征服王 HTML 生成
 *   - 只重建先攻/回合前/回合中列表并写几动标记，**不会自动保存**
 *
 * 【回合标注】（原 wod-round-badge，规则与原型 round_badge_mockup.html 对齐）
 *   - 回合前：固定 1 条 1 回合，顺序编号「第一回合、第二回合…」，绿色徽章
 *   - 回合中：徽章「第X回合(n)」带回合内序号；回合组浅蓝/浅灰交替底色
 *   - 默认几动：第一回合 3 动，第 x 回合默认延续第 x-1 回合的行动次数；
 *     点击徽章可显式覆盖（显式 1 动同样有效，输入 0 恢复默认继承）
 *   - 点击任一列表的「第X回合」徽章 → 配置该回合为几动 → 回合中列表重算
 *   - 回合中出现「尽可能多的重复」动作时：该动作保留徽章，其后不再编号、不再变色
 *   - 游戏原生后缀（"(一次性)"等）原样保留
 *
 * 【几动配置的保存】
 *   - 服务器真相：方案 XML 的 <notes text>（设置页"说明"文本框）里的标记行
 *     `@@wodrb:{...}@@`（JSON：{"d":{"回合":动数},"u":{...}}，存显式配置），
 *     随方案保存/导入/导出自动携带
 *   - 本机缓存：GM 存储（未按保存前即时生效，key 按 英雄|方案|列表）
 *   - 读取优先级：说明框标记 > GM 缓存 > 默认（继承/3 动）
 *   - 点徽章改配置：立即写 GM + 更新说明框标记行（不静默自动保存，按游戏"保存"按钮即随方案上服务器）
 *
 * 原理（游戏 orders.js 渲染管线，详见仓库 memory/wod-skillconfig-render.md）：
 *   条目文字在 WodUiActionListItem.refresh() 整体重建 → 包装之；条目入列唯一入口
 *   WodUiList.insertItem() → 包装之；上移/下移只交换 DOM → MutationObserver 重算；
 *   选中态 setClass 重写条目 className 抹掉底色 → 包装 WodUiListItem.setSelected 补回。
 */

(function () {
  "use strict";

  // ============================================================
  // 通用
  // ============================================================
  const btnStyle =
    "color: white; background-color: #191919; width: 24px; height: 24px; padding: 0; text-align: center; font-weight: bold;border: 1px solid #8b8b8b;";

  WodUiActionList.prototype.insertAction = function (action, index) {
    this.list.insertItem(new WodUiActionListItem(action), index);
  };

  function moveTo(index) {
    if (index) {
      assert(
        index >= 0,
        "WodUiList.moveTo(index), IndexOutOfBoundsException: index < 0"
      );
      assert(
        index <= this.items.length,
        "WodUiList.moveTo(index), IndexOutOfBoundsException: index >= itemCount"
      );
    }

    if (index >= 0 && this.items.length > 1) {
      // Elemente im DOM tauschen.
      if (index == this.selectedIndex) return;
      const selectedItem = this.items[this.selectedIndex];
      this.listTd.removeChild(selectedItem);
      if (index < this.items.length) {
        const aboveItem = this.items[index];
        this.listTd.insertChild(selectedItem, aboveItem);
      } else {
        this.listTd.appendChild(selectedItem);
      }

      let tempArr = this.items.splice(this.selectedIndex, 1);
      this.items.splice(index, 0, ...tempArr);

      this.setSelectedIndex(index == this.items.length ? index - 1 : index);
    }
  }

  WodUiList.prototype.moveTo = moveTo;
  WodUiPositionList.prototype.moveTo = moveTo;

  /**
   * 创建一个按钮
   * @param {string} innerHTML
   * @param {string} title
   * @param {function} callback
   */
  function createBtn(innerHTML, title, iconUrl, callback) {
    const button = document.createElement("button");
    button.innerHTML = innerHTML;
    button.title = title;
    button.setAttribute(
      "style",
      `${btnStyle}background: url(${iconUrl}),linear-gradient(180deg, #535353, transparent); background-size: contain;`
    );
    button.addEventListener("click", callback);
    return button;
  }

  function parseNum(numStr) {
    let num = 1;
    try {
      num = parseInt(numStr);
    } catch (ex) {
      num = 1;
    }
    if (isNaN(num) || num < 0) {
      num = 1;
    }
    return num;
  }

  // ============================================================
  // 回合标注：存储
  // ============================================================
  const EXEC_REPEAT = 2; // WOD_EXEC_REPEAT「尽可能多的重复」
  const MARKER_RE = /@@wodrb:(\{.*?\})@@/;

  function storeGet(k) {
    try {
      return typeof GM_getValue !== "undefined" ? GM_getValue(k) : localStorage.getItem(k);
    } catch (ex) { return null; }
  }
  function storeSet(k, v) {
    try {
      if (typeof GM_setValue !== "undefined") GM_setValue(k, v);
      else localStorage.setItem(k, v);
    } catch (ex) { /* 忽略 */ }
  }

  function pageId() {
    let hero = "";
    const m = location.search.match(/session_hero_id=(\d+)/);
    if (m) hero = m[1];
    if (!hero) {
      const inp = document.querySelector('input[name="session_hero_id"]');
      if (inp) hero = inp.value || "";
    }
    let prof = "";
    try { prof = String(window.WOD_PROFILE_DISPLAYED || ""); } catch (ex) { /* 忽略 */ }
    return (hero || "na") + "|" + (prof || "na");
  }

  function movesKey(tab) { return "wodrb|" + pageId() + "|" + tab; }

  // 说明框标记 ↔ 配置对象（{"d":{"1":4},"u":{}}，回合为 1 基，只记 ≠1）
  function parseNotesMarker() {
    try {
      const m = String(WOD_CFG.notes.text || "").match(MARKER_RE);
      if (m) {
        const obj = JSON.parse(m[1]);
        if (obj && typeof obj === "object") return obj;
      }
    } catch (ex) { /* 标记缺失或坏数据 */ }
    return null;
  }

  function writeNotesMarker(cfgObj) {
    try {
      if (typeof READONLY !== "undefined" && READONLY) return;
      let text = String(WOD_CFG.notes.text || "");
      const json = JSON.stringify(cfgObj);
      const line = "@@wodrb:" + json + "@@";
      if (MARKER_RE.test(text)) text = text.replace(MARKER_RE, line);
      else text = (text ? text.replace(/\n*$/, "\n") : "") + line + "\n";
      WOD_CFG.notes.text = text;
      // 提交时游戏从说明文本框取内容（orders.js submitForm），两处都要更新
      if (WOD_CFG.ui_orders && WOD_CFG.ui_orders.notes && WOD_CFG.ui_orders.notes.textarea) {
        WOD_CFG.ui_orders.notes.textarea.setText(text);
      }
    } catch (ex) { /* 不影响游戏 */ }
  }

  function loadMoves(tab) {
    // 优先级：说明框标记 > GM 缓存 > 默认
    // 默认规则：第一回合 3 动；第 x 回合默认取第 x-1 回合的行动次数（即最近一个
    // 显式配置的回合，一路都没有配置则继承到 3）。显式配置（含 1 动）会覆盖默认。
    const notesCfg = parseNotesMarker();
    let sparse = null;
    if (notesCfg && notesCfg[tab] && typeof notesCfg[tab] === "object") {
      sparse = notesCfg[tab];
    } else {
      try {
        const cached = JSON.parse(storeGet(movesKey(tab)) || "[]");
        if (Array.isArray(cached) && cached.length) {
          // 旧版 GM 存的是数组，转稀疏表
          sparse = {};
          cached.forEach((v, i) => { if (v && v !== 1) sparse[String(i + 1)] = v; });
        }
      } catch (ex) { /* 忽略 */ }
    }
    return function (round) {
      for (let r = round; r >= 1; r--) {
        const v = sparse ? parseInt(sparse[String(r)], 10) : NaN;
        if (v > 0) return v;
      }
      return 3;
    };
  }

  function saveMoves(tab, round, n) {
    // n===0 表示清除该回合的显式配置（恢复"延续上一回合/第一回合3动"的默认继承）
    try {
      const arr = JSON.parse(storeGet(movesKey(tab)) || "[]");
      const a = Array.isArray(arr) ? arr : [];
      if (n === 0) delete a[round - 1]; else a[round - 1] = n;
      storeSet(movesKey(tab), JSON.stringify(a));
    } catch (ex) { /* 忽略 */ }
    const cfgObj = parseNotesMarker() || {};
    const t = (typeof cfgObj[tab] === "object" && cfgObj[tab]) ? cfgObj[tab] : {};
    if (n === 0) delete t[String(round)]; else t[String(round)] = n;
    cfgObj[tab] = t;
    writeNotesMarker(cfgObj);
  }

  // ============================================================
  // 回合标注：渲染
  // ============================================================
  var CN = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  function numCN(n) {
    if (n <= 10) return CN[n - 1];
    if (n < 20) return "十" + CN[n - 11];
    var t = Math.floor(n / 10), o = n % 10;
    return CN[t - 1] + "十" + (o ? CN[o - 1] : "");
  }

  var kindOfList = new Map();   // WodUiList -> { kind: 'pre'|'round', tab: 'dungeon'|'duel' }
  var badgeOf = new WeakMap();  // 条目 -> 徽章 span（refresh 重建文字后复用同一 span）
  var bandOf = new WeakMap();   // 条目 -> 'odd' | 'even' | null
  var pending = new Map();      // WodUiList -> debounce timer

  var CSS_BASE = [
    ".wod-round-badge {",
    "  display: inline-block;",
    "  margin-right: 5px;",
    "  padding: 0 6px;",
    "  border-radius: 8px;",
    "  font-size: 11px;",
    "  font-weight: bold;",
    "  line-height: 16px;",
    "  color: #fff;",
    "  background: #3a6ea5;",
    "  vertical-align: 1px;",
    "  white-space: nowrap;",
    "  cursor: pointer;",
    "  user-select: none;",
    "}",
    ".wod-round-badge:hover { outline: 2px solid #f5a623; }",
    ".wod-round-badge.wod-round-badge-pre { background: #4a8a55; }",
    ".wod-round-badge.wod-round-badge-off { background: #999; }",
    ":where(.wod-list-item.wodrb-band-odd)  { background-color: #d9eaf8; }",
    ":where(.wod-list-item.wodrb-band-even) { background-color: #f0f0f0; }",
    ".wod-list-item[data-wod-multi-sel=\"1\"] { outline: 2px solid #f5a623; outline-offset: -2px; }",
    ".wod-multi-mode .wod-list-item { cursor: pointer; }",
    ".wod-multi-mode .wod-list-item:hover { outline: 1px dashed #f5a623; outline-offset: -1px; }",
    ".wod-multi-btn-active { outline: 2px solid #f5a623; outline-offset: -2px; }",
  ].join("\n");

  // 游戏选中高亮需要盖过条纹：读取 .wod-list-item-selected 的背景生成更优先的覆盖规则
  function selectedOverrideCSS() {
    let bg = null, img = null;
    try {
      const scan = (sheet) => {
        let rules;
        try { rules = sheet.cssRules; } catch (ex) { return; }
        for (const r of rules) {
          if (r.styleSheet) { scan(r.styleSheet); continue; }
          if (r.selectorText && r.selectorText.indexOf(".wod-list-item-selected") !== -1
            && r.selectorText.indexOf("label") === -1) {
            if (r.style.backgroundColor && r.style.backgroundColor !== "transparent") bg = r.style.backgroundColor;
            if (r.style.backgroundImage) img = r.style.backgroundImage;
          }
        }
      };
      for (const s of document.styleSheets) scan(s);
    } catch (ex) { /* 跨域样式表忽略 */ }
    if (!bg && !img) return "";
    const sel = ".wod-list-item.wod-list-item-selected.wodrb-band-odd, " +
      ".wod-list-item.wod-list-item-selected.wodrb-band-even";
    return sel + " { " + (bg ? "background-color: " + bg + "; " : "") +
      (img ? "background-image: " + img + ";" : "") + " }\n";
  }

  function setBadge(item, kind, text, roundNo, tab, enabled) {
    const el = item.labelSkill && item.labelSkill.element;
    if (!el) return;
    let badge = badgeOf.get(item);
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "wod-round-badge";
      badge.addEventListener("click", onBadgeClick);
      badgeOf.set(item, badge);
    }
    if (badge.textContent !== text) badge.textContent = text;
    const cls = "wod-round-badge" +
      (kind === "pre" ? " wod-round-badge-pre" : "") +
      (enabled ? "" : " wod-round-badge-off");
    if (badge.className !== cls) badge.className = cls;
    badge.setAttribute("data-rb-round", String(roundNo));
    badge.setAttribute("data-rb-tab", tab);
    badge.setAttribute("title", "点击配置该回合为几动（作用于回合中列表；回合前自身顺序不受影响）");
    if (badge.parentNode !== el) el.insertBefore(badge, el.firstChild);
  }

  function clearBadge(item) {
    const badge = badgeOf.get(item);
    if (badge && badge.parentNode) badge.remove();
  }

  function setBand(item, parity) {
    bandOf.set(item, parity || null);
    const el = item.element;
    if (!el) return;
    el.classList.remove("wodrb-band-odd", "wodrb-band-even");
    if (parity) el.classList.add(parity === "odd" ? "wodrb-band-odd" : "wodrb-band-even");
  }

  function renumber(list) {
    const ctx = kindOfList.get(list);
    if (!ctx) return;
    const items = list.items || [];

    if (ctx.kind === "pre") {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        setBadge(it, "pre", "第" + numCN(i + 1) + "回合", i + 1, ctx.tab,
          it.action ? it.action.enabled : true);
        setBand(it, i % 2 === 0 ? "odd" : "even");
      }
      return;
    }

    const moves = loadMoves(ctx.tab);
    let idx = 0, round = 1, cut = false;
    while (idx < items.length) {
      const take = moves(round);
      for (let j = 0; j < take && idx < items.length; j++, idx++) {
        const it = items[idx];
        const isRepeat = it.action && it.action.repeat === EXEC_REPEAT;
        if (cut) {
          clearBadge(it);
          setBand(it, null);
        } else {
          setBadge(it, "round", "第" + numCN(round) + "回合(" + (j + 1) + ")", round, ctx.tab,
            it.action ? it.action.enabled : true);
          setBand(it, round % 2 === 1 ? "odd" : "even");
        }
        if (isRepeat) cut = true;
      }
      round++;
    }
  }

  function scheduleRenumber(list) {
    if (!list || !kindOfList.get(list) || pending.has(list)) return;
    pending.set(list, setTimeout(function () {
      pending.delete(list);
      try { renumber(list); } catch (ex) { /* 不影响游戏 */ }
      try { syncMultiMarks(list); } catch (ex) { /* 不影响游戏 */ }
    }, 30));
  }

  function onBadgeClick(ev) {
    ev.stopPropagation();
    ev.preventDefault();
    const tab = this.getAttribute("data-rb-tab");
    const round = parseInt(this.getAttribute("data-rb-round"), 10) || 1;
    const cur = loadMoves(tab)(round);
    const input = window.prompt(
      "第" + numCN(round) + "回合配置为几动？\n" +
      "（默认：第一回合 3 动，后续回合延续上一回合的行动次数；显式配置会覆盖默认；输入 0 恢复该回合为默认继承）\n" +
      "配置会写入说明框标记并即时生效，按游戏『保存』后随方案存到服务器。", cur);
    if (input === null) return;
    const n = Math.min(50, Math.max(1, parseNum(input)));
    saveMoves(tab, round, n);
    kindOfList.forEach(function (ctx, list) {
      if (ctx.tab === tab && ctx.kind === "round") scheduleRenumber(list);
    });
  }

  // ============================================================
  // 操作增强按钮（原功能）
  // ============================================================
  function addActionBtns(actionList) {
    let list = actionList.list;
    // 添加置顶按钮
    const headerButton = createBtn(
      "",
      "将选中条目移至顶部",
      "https://christophero.xyz/imgs/top.png",
      function (e) {
        e.preventDefault();
        list.moveTo(0);
        actionList.rebuildModel();
      }
    );
    // 添加置底按钮
    const footerButton = createBtn(
      "",
      "将选中条目移至底部",
      "https://christophero.xyz/imgs/bottom.png",
      function (e) {
        e.preventDefault();
        list.moveTo(actionList.actions.length);
        actionList.rebuildModel();
      }
    );
    // 添加禁用其他按钮
    const disableOthersButton = createBtn(
      "限",
      "仅启用选中条目",
      "",
      function (e) {
        e.preventDefault();
        const selectedItem = list.getSelectedItem();
        if (!selectedItem) return;
        for (let item of list.items) {
          item.setEnabled(item === selectedItem);
        }
        actionList.rebuildModel();
      }
    );
    // 添加启用所有按钮
    const allButton = createBtn(
      "",
      "启用所有条目",
      "https://christophero.xyz/imgs/select-all.png",
      function (e) {
        e.preventDefault();
        for (let item of list.items) {
          item.setEnabled(true);
        }
        actionList.rebuildModel();
      }
    );

    const insertButton = createBtn(
      "",
      "复制选中条目并插入下方",
      "https://christophero.xyz/imgs/append.png",
      function (e) {
        e.preventDefault();
        const src = actionList.getSelectedAction();

        if (typeof src != undefined) {
          const dst = new WodAction();
          dst.copyFrom(src);
          if (dst.skill && dst.skill.name === "干等着") {
            let times = prompt("请输入干等次数", 1);
            if (times == null) return;
            times = parseNum(times);
            if (actionList.actions.length + times > 200) {
              alert("插入循环后动作超出200条，禁止插入！");
              return;
            }
            for (let i = 0; i < times; i++) {
              actionList.insertAction(dst, list.getSelectedIndex());
            }
            actionList.rebuildModel();
            list.setSelectedIndex(list.getSelectedIndex() + times);
          } else {
            actionList.insertAction(dst, list.getSelectedIndex());
            actionList.rebuildModel();
            list.setSelectedIndex(list.getSelectedIndex() + 1);
          }
        }
      }
    );

    const clearButton = createBtn(
      "",
      "清空条目",
      "https://christophero.xyz/imgs/clear.png",
      function (e) {
        e.preventDefault();
        list.removeAllItems();
        actionList.addAction(new WodAction());
        list.setSelectedIndex(0);
        actionList.rebuildModel();
      }
    );

    const cycleButton = createBtn("循", "重复环节", "", function (e) {
      e.preventDefault();
      const src = actionList.getSelectedAction();

      if (typeof src != undefined) {
        let cycleRange = prompt("请输入循环长度(包含当前选中行动)", 1);
        if (cycleRange == null) return;
        cycleRange = parseNum(cycleRange);
        let cycleTimes = prompt("请输入额外循环次数(不算原始行动)", 1);
        if (cycleTimes == null) return;
        cycleTimes = parseNum(cycleTimes);
        const actions = actionList.actions;
        let selectedIndex = list.getSelectedIndex();
        // 判断区间是否超出行动数组限界，超出则循环节到结束
        let overlimit = selectedIndex + cycleRange > actions.length;
        if (overlimit) {
          cycleRange = actions.length - selectedIndex;
        }
        if (actions.length + cycleTimes * cycleRange > 200) {
          alert("插入循环后动作超出200条，禁止插入！");
          return;
        }
        // 确定插入起始点并插入指定循环节
        let startIndex = overlimit
          ? actions.length
          : selectedIndex + cycleRange;
        let offset = 0;
        for (let loop = 0; loop < cycleTimes; loop++) {
          for (let index = selectedIndex; index < startIndex; index++) {
            const dst = new WodAction();
            dst.copyFrom(actions[index]);
            actionList.insertAction(dst, startIndex + offset);
            offset++;
          }
        }
        // 重新渲染行动并变更当前选定行动
        actionList.rebuildModel();
        list.setSelectedIndex(
          list.getSelectedIndex() + offset + cycleRange - 1
        );
      }
    });

    // ---- 多选 / 复制 / 跨层粘贴 ----
    function withMultiItems(fn) {
      const m = list.__wodMulti;
      if (!m || !m.on) {
        showToast("先点「多」进入多选模式，再点条目勾选");
        return;
      }
      const items = list.items || [];
      const picked = [];
      for (let i = 0; i < items.length; i++) {
        if (m.items.has(items[i])) picked.push(items[i]);
      }
      if (!picked.length) {
        showToast("请先点「多」后点选要操作的条目");
        return;
      }
      fn(picked);
    }

    function pasteAt(afterIndex) {
      const clip = actionClipLoad();
      if (!clip || !clip.actions.length) { showToast("剪贴板为空"); return; }
      const total = list.items.length;
      const incoming = Math.min(clip.actions.length, Math.max(0, ACTION_MAX - total));
      if (incoming <= 0) { alert("粘贴后动作超过" + ACTION_MAX + "条，禁止粘贴！"); return; }
      const made = [];
      try {
        let base = afterIndex;
        for (let i = 0; i < incoming; i++) {
          const act = snapshotToAction(clip.actions[i]);
          if (!act) continue;
          const item = new WodUiActionListItem(act);
          if (base < 0) {
            list.insertItem(item);          // 无选中：追加到末尾
          } else {
            list.insertItem(item, base + 1); // 插入到选中/多选条目之后（后续依次顺延）
            base++;
          }
          made.push(item);
        }
        actionList.rebuildModel();
        const first = list.items.indexOf(made[0]);
        if (first >= 0) list.setSelectedIndex(first);
      } catch (ex) {
        showToast("粘贴失败: " + (ex && ex.message ? ex.message : ex));
        return;
      }
      if (clip.actions.length > incoming) {
        showToast("剪贴板有 " + clip.actions.length + " 条，超出 " + ACTION_MAX + " 条上限，只粘贴了 " + incoming + " 条");
      }
    }

    const multiButton = createBtn("多", "多选模式：点击条目勾选/取消（可配合复制、删除选中、粘贴）", "", function (e) {
      e.preventDefault();
      if (!list.__wodMulti) list.__wodMulti = { on: false, items: new Set() };
      const m = list.__wodMulti;
      m.on = !m.on;
      if (!m.on) m.items.clear();
      this.classList.toggle("wod-multi-btn-active", m.on);
      if (list.listTd && list.listTd.element) {
        list.listTd.element.classList.toggle("wod-multi-mode", m.on);
      }
      syncMultiMarks(list);
      showToast(m.on ? "多选模式已开启：点击条目勾选，再点「复」复制或「粘」粘贴" : "多选模式已关闭");
    });

    const copyMultiButton = createBtn("复", "复制选中的多条动作（存剪贴板，可跨层/跨列表/跨页面粘贴）", "", function (e) {
      e.preventDefault();
      withMultiItems(function (picked) {
        const actions = [];
        for (let i = 0; i < picked.length; i++) {
          const s = snapAction(picked[i].action);
          if (s) actions.push(s);
        }
        actionClipSave({ actions: actions, source: pageId(), time: Date.now() });
        updatePasteButtons();
        showToast("已复制 " + actions.length + " 条动作到剪贴板");
      });
    });

    const pasteMultiButton = createBtn("粘", "粘贴剪贴板中的动作（插入到选中/多选条目之后，无选中则追加到末尾）", "", function (e) {
      e.preventDefault();
      const m = list.__wodMulti;
      let afterIndex = -1;
      if (m && m.on && m.items.size) {
        const items = list.items || [];
        for (let i = 0; i < items.length; i++) {
          if (m.items.has(items[i])) afterIndex = i;
        }
      } else if (list.selectedIndex >= 0) {
        afterIndex = list.selectedIndex;
      }
      pasteAt(afterIndex);
    });

    const deleteMultiButton = createBtn("删", "删除选中的多条动作", "", function (e) {
      e.preventDefault();
      withMultiItems(function (picked) {
        let removeCount = 0;
        try {
          const idxs = [];
          for (let i = 0; i < picked.length; i++) {
            const idx = list.items.indexOf(picked[i]);
            if (idx >= 0) idxs.push(idx);
          }
          idxs.sort(function (a, b) { return b - a; });
          for (let i = 0; i < idxs.length; i++) {
            if (removeListItemAt(list, idxs[i])) removeCount++;
          }
          if (list.items.length === 0) actionList.addAction(new WodAction());
          actionList.rebuildModel();
        } catch (ex) {
          showToast("删除失败: " + (ex && ex.message ? ex.message : ex));
          return;
        }
        if (list.__wodMulti) list.__wodMulti.items.clear();
        syncMultiMarks(list);
        showToast("已删除 " + removeCount + " 条动作");
      });
    });

    // 多选模式下点条目 = 勾选/取消勾选（捕获阶段拦截，绕开游戏原生点击选中）
    if (list.listTd && list.listTd.element) {
      list.listTd.element.addEventListener("click", function (ev) {
        const m = list.__wodMulti;
        if (!m || !m.on) return;
        // 徽章点击仍交给回合标注（配置几动），不当作多选勾选
        if (ev.target && ev.target.closest && ev.target.closest(".wod-round-badge")) return;
        const it = listItemFromTarget(list, ev.target);
        if (!it) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (m.items.has(it)) m.items.delete(it); else m.items.add(it);
        syncMultiMarks(list);
      }, true);
    }

    let element = list.buttonTd.element ? list.buttonTd.element : list.buttonTd;

    element.appendChild(headerButton);
    element.appendChild(footerButton);
    element.appendChild(disableOthersButton);
    element.appendChild(allButton);
    element.appendChild(clearButton);
    element.appendChild(cycleButton);
    element.appendChild(insertButton);
    element.appendChild(multiButton);
    element.appendChild(copyMultiButton);
    element.appendChild(pasteMultiButton);
    element.appendChild(deleteMultiButton);
    pasteButtons.push(pasteMultiButton);

    // Make buttons sticky
    const stickyButtons = document.createElement("div");
    while (element.childNodes.length) {
      stickyButtons.appendChild(element.firstChild);
    }
    element.appendChild(stickyButtons);
    stickyButtons.setAttribute("style", "position: sticky; top: 0;");
    list.buttonTd = stickyButtons;

    // Make modBox sticky
    actionList.modBox.element.setAttribute(
      "style",
      "width: 300px; padding-bottom: 10px; float: right; position: sticky; top: 0;"
    );
    updatePasteButtons();
  }

  function addPositionBtns(positionList) {
    // 添加置顶按钮
    const headerButton = createBtn(
      "",
      "将选中条目移至顶部",
      "https://christophero.xyz/imgs/top.png",
      function (e) {
        e.preventDefault();
        positionList.moveTo(0);
        positionList.rebuildPositions();
        positionList.firePositionsChangeEvent();
      }
    );
    // 添加置底按钮
    const footerButton = createBtn(
      "",
      "将选中条目移至底部",
      "https://christophero.xyz/imgs/bottom.png",
      function (e) {
        e.preventDefault();
        positionList.moveTo(positionList.items.length);
        positionList.rebuildPositions();
        positionList.firePositionsChangeEvent();
      }
    );
    // 添加禁用其他按钮
    const disableOthersButton = createBtn(
      "限",
      "仅启用选中条目",
      "",
      function (e) {
        e.preventDefault();
        const selectedItem = positionList.getSelectedItem();
        if (!selectedItem) return;
        for (let item of positionList.items) {
          item.setEnabled(item === selectedItem);
        }
        positionList.rebuildPositions();
        positionList.firePositionsChangeEvent();
      }
    );
    // 添加启用所有按钮
    const allButton = createBtn(
      "",
      "启用所有条目",
      "https://christophero.xyz/imgs/select-all.png",
      function (e) {
        e.preventDefault();
        for (let item of positionList.items) {
          item.setEnabled(true);
        }
        positionList.rebuildPositions();
        positionList.firePositionsChangeEvent();
      }
    );
    // 添加翻转按钮
    const reverseButton = createBtn(
      "",
      "翻转条目",
      "https://christophero.xyz/imgs/reverse.png",
      function (e) {
        e.preventDefault();
        positionList.setPositions(positionList.positions.reverse());
        positionList.rebuildPositions();
        positionList.firePositionsChangeEvent();
      }
    );

    let element = positionList.buttonTd.element
      ? positionList.buttonTd.element
      : positionList.buttonTd;

    element.appendChild(headerButton);
    element.appendChild(footerButton);
    element.appendChild(disableOthersButton);
    element.appendChild(allButton);
    element.appendChild(reverseButton);
  }

  // ============================================================
  // 多选 / 复制 / 跨层粘贴（动作列表）
  // 多选模式点条目勾选，复制后存 GM 存储（同页跨层/跨回合前后/跨地城决斗、
  // 跨刷新/方案/英雄都能粘），粘贴时按技能/道具 id 在当前页面环境重建。
  // ============================================================
  const ACTION_CLIP_KEY = "wodcb|actions";
  const ACTION_MAX = 200;
  const pasteButtons = [];

  function syncMultiMarks(list) {
    const m = list && list.__wodMulti;
    const items = (list && list.items) || [];
    const active = new Set(items);
    if (m) {
      for (const it of Array.from(m.items)) {
        if (!active.has(it)) m.items.delete(it);
      }
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const el = it && it.element;
      if (!el) continue;
      if (m && m.on && m.items.has(it)) el.setAttribute("data-wod-multi-sel", "1");
      else el.removeAttribute("data-wod-multi-sel");
    }
  }

  function listItemFromTarget(list, target) {
    const items = (list && list.items) || [];
    for (let i = 0; i < items.length; i++) {
      const el = items[i] && items[i].element;
      if (el && (el === target || (el.contains && el.contains(target)))) return items[i];
    }
    return null;
  }

  // 游戏 WodUiList.removeItem(index) 用 if(index) 判断是否传了索引，
  // index=0 会被当成“没传”而删掉当前选中项 → 多选删除自己按显式索引导删。
  function removeListItemAt(list, index) {
    if (index < 0 || index >= list.items.length) return false;
    const item = list.items[index];
    list.listTd.removeChild(item);
    list.items.splice(index, 1);
    if (list.items.length === 0) {
      list.selectedIndex = -1;
      if (list.fireSelectionChanged) list.fireSelectionChanged();
    } else if (list.selectedIndex >= index) {
      if (list.selectedIndex === list.items.length) {
        list.selectedIndex = -1;
        list.setSelectedIndex(list.items.length - 1);
      } else {
        const tmp = list.selectedIndex;
        list.selectedIndex = -1;
        list.setSelectedIndex(tmp);
      }
    }
    return true;
  }

  function snapRaw(v) {
    if (v === null || v === undefined) return v === undefined ? undefined : null;
    if (typeof v === "boolean" || typeof v === "number" || typeof v === "string") return v;
    return null;
  }

  function snapItem(item) {
    if (item === null || item === undefined) return null;
    try {
      if (typeof WOD_ITEM_AUTO !== "undefined" && item === WOD_ITEM_AUTO) return "auto";
      if (typeof WOD_ITEM_NONE !== "undefined" && item === WOD_ITEM_NONE) return "none";
    } catch (ex) { /* 忽略 */ }
    if (typeof item !== "object") return null;
    if (!item.id) {
      const nm = String(item.name || "");
      if (nm.indexOf("自动") !== -1) return "auto";
      if (nm.indexOf("没有物品") !== -1) return "none";
      return null;
    }
    return {
      id: item.id,
      name: String(item.name || ""),
      classes: Array.isArray(item.classes) ? item.classes.slice() :
        (item.classes && typeof item.classes === "object" ? Object.assign({}, item.classes) : []),
      ammoClassIds: Array.isArray(item.ammoClassIds) ? item.ammoClassIds.slice() :
        (item.ammoClassIds && typeof item.ammoClassIds === "object" ? Object.assign({}, item.ammoClassIds) : null)
    };
  }

  function snapSkill(skill) {
    if (!skill) return null;
    const s = { id: skill.id };
    if (skill.name !== undefined) s.name = String(skill.name);
    if (typeof skill.type !== "undefined") s.type = skill.type;
    if (typeof skill.positions !== "undefined") s.positions = skill.positions;
    if (typeof skill.itemClassId !== "undefined") s.itemClassId = skill.itemClassId;
    if (typeof skill.itemMandatory !== "undefined") s.itemMandatory = skill.itemMandatory;
    if (typeof skill.not_in_back !== "undefined") s.not_in_back = skill.not_in_back;
    if (typeof skill.friend !== "undefined") s.friend = skill.friend;
    return s;
  }

  function snapPositions(p) {
    if (p === null || p === undefined) return null;
    if (typeof p === "string") return p;
    if (typeof p === "object" && typeof p.length === "number") {
      const arr = [];
      for (let i = 0; i < p.length; i++) {
        const q = p[i];
        if (q) arr.push({ id: q.id, enabled: q.enabled !== false });
      }
      return arr;
    }
    return null;
  }

  function snapAmmoId(v) {
    if (v === null || v === undefined) return null;
    try {
      if (typeof WOD_ITEM_AUTO !== "undefined" && v === WOD_ITEM_AUTO) return "auto";
    } catch (ex) { /* 忽略 */ }
    if (typeof v === "number" || typeof v === "string") return v;
    if (typeof v === "object" && v.id !== undefined) return v.id;
    return null;
  }

  function snapAction(action) {
    if (!action) return null;
    const out = {
      skill: snapSkill(action.skill),
      item: snapItem(action.item),
      socket: snapRaw(action.socket),
      ammo: null,
      ammoGem: null,
      defaultAmmoIds: null,
      defaultAmmoGems: null,
      positionId: action.positionId === undefined ? null : action.positionId,
      positions: snapPositions(action.positions),
      repeat: action.repeat || 0,
      enabled: action.enabled !== false
    };
    if (action.ammo) {
      out.ammo = {};
      for (const k in action.ammo) out.ammo[k] = snapItem(action.ammo[k]);
    }
    if (action.ammoGem) {
      out.ammoGem = {};
      for (const k in action.ammoGem) out.ammoGem[k] = snapRaw(action.ammoGem[k]);
    }
    if (action.defaultAmmoIds) {
      out.defaultAmmoIds = {};
      for (const k in action.defaultAmmoIds) out.defaultAmmoIds[k] = snapAmmoId(action.defaultAmmoIds[k]);
    }
    if (action.defaultAmmoGems) {
      out.defaultAmmoGems = {};
      for (const k in action.defaultAmmoGems) out.defaultAmmoGems[k] = snapRaw(action.defaultAmmoGems[k]);
    }
    return out;
  }

  function resolveSkill(s) {
    if (!s) return null;
    try {
      if (typeof THE_ENV !== "undefined" && THE_ENV.skills && THE_ENV.skills[s.id]) {
        return THE_ENV.skills[s.id];
      }
    } catch (ex) { /* 忽略 */ }
    try {
      if (typeof WodSkill === "function") {
        return new WodSkill(
          s.id,
          s.name || ("未知技能#" + s.id),
          typeof s.type === "number" ? s.type : 0,
          typeof s.positions === "number" ? s.positions : 0,
          typeof s.itemClassId === "number" ? s.itemClassId : null,
          s.itemMandatory, s.not_in_back, s.friend
        );
      }
    } catch (ex) { /* 忽略 */ }
    return null;
  }

  function resolveItem(spec) {
    if (spec === "auto") return typeof WOD_ITEM_AUTO !== "undefined" ? WOD_ITEM_AUTO : null;
    if (spec === "none") return typeof WOD_ITEM_NONE !== "undefined" ? WOD_ITEM_NONE : null;
    if (!spec || typeof spec !== "object") return null;
    try {
      if (typeof THE_ENV !== "undefined" && THE_ENV.items && THE_ENV.items[spec.id]) {
        return THE_ENV.items[spec.id];
      }
    } catch (ex) { /* 忽略 */ }
    try {
      if (typeof WodItem === "function") {
        const nm = String(spec.name || ("未知物品#" + spec.id)).replace(/^!!\s*/, "");
        return new WodItem(spec.id, nm, spec.classes || [], spec.ammoClassIds || [], true, [], []);
      }
    } catch (ex) { /* 忽略 */ }
    return null;
  }

  function resolveAmmoId(v) {
    if (v === "auto") return typeof WOD_ITEM_AUTO !== "undefined" ? WOD_ITEM_AUTO : 0;
    return v;
  }

  function snapshotToAction(snap) {
    if (!snap || typeof snap !== "object") return null;
    const src = {
      skill: resolveSkill(snap.skill),
      item: resolveItem(snap.item),
      socket: snapRaw(snap.socket),
      ammo: null,
      ammoGem: null,
      defaultAmmoIds: null,
      defaultAmmoGems: null,
      positionId: snap.positionId === undefined ? null : snap.positionId,
      positions: null,
      repeat: typeof snap.repeat === "number" ? snap.repeat : 0,
      enabled: snap.enabled !== false
    };
    if (snap.positions === "rand") src.positions = "rand";
    else if (Array.isArray(snap.positions)) {
      src.positions = snap.positions.map(function (p) {
        return new WodPosition(p.id, p.enabled !== false);
      });
    }
    if (snap.ammo && typeof snap.ammo === "object") {
      src.ammo = {};
      for (const k in snap.ammo) {
        const it = resolveItem(snap.ammo[k]);
        if (it) src.ammo[k] = it;
      }
      if (!Object.keys(src.ammo).length) src.ammo = null;
    }
    if (snap.ammoGem && typeof snap.ammoGem === "object") {
      src.ammoGem = {};
      for (const k in snap.ammoGem) src.ammoGem[k] = snapRaw(snap.ammoGem[k]);
    }
    if (snap.defaultAmmoIds && typeof snap.defaultAmmoIds === "object") {
      src.defaultAmmoIds = {};
      for (const k in snap.defaultAmmoIds) src.defaultAmmoIds[k] = resolveAmmoId(snap.defaultAmmoIds[k]);
    }
    if (snap.defaultAmmoGems && typeof snap.defaultAmmoGems === "object") {
      src.defaultAmmoGems = {};
      for (const k in snap.defaultAmmoGems) src.defaultAmmoGems[k] = snapRaw(snap.defaultAmmoGems[k]);
    }
    const action = new WodAction();
    action.copyFrom(src);
    return action;
  }

  function actionClipLoad() {
    try {
      const raw = storeGet(ACTION_CLIP_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj && Array.isArray(obj.actions) && obj.actions.length) return obj;
    } catch (ex) { /* 忽略 */ }
    return null;
  }

  function actionClipSave(obj) {
    storeSet(ACTION_CLIP_KEY, JSON.stringify(obj));
  }

  function updatePasteButtons() {
    const clip = actionClipLoad();
    const n = clip ? clip.actions.length : 0;
    for (let i = 0; i < pasteButtons.length; i++) {
      const btn = pasteButtons[i];
      if (!btn) continue;
      btn.title = n
        ? "粘贴剪贴板中的 " + n + " 条动作（插入到选中/多选条目之后，无选中则追加到末尾）"
        : "粘贴动作（剪贴板为空，请先在动作列表里复制）";
      if (btn.style) btn.style.opacity = n ? "1" : "0.45";
    }
  }

  function showToast(msg) {
    try {
      let el = document.getElementById("wod-multi-toast");
      if (!el) {
        el = document.createElement("div");
        el.id = "wod-multi-toast";
        el.setAttribute("style",
          "position:fixed;right:18px;bottom:64px;z-index:100001;padding:6px 12px;" +
          "background:#202020;color:#fff;border:1px solid #8a8a8a;border-radius:6px;" +
          "font:13px/1.4 sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.5);pointer-events:none;" +
          "opacity:0;transition:opacity .15s;");
        document.body.appendChild(el);
      }
      el.textContent = msg;
      el.style.opacity = "1";
      clearTimeout(showToast._t);
      showToast._t = setTimeout(function () { el.style.opacity = "0"; }, 1800);
    } catch (ex) { /* 忽略 */ }
  }

  // ============================================================
  // 配置导入（wod-battle-config/v1 JSON）
  // 由 .claude/skills/wod-config-import 生成；这里只负责读 JSON、
  // 解析名称、重建动作列表、写几动标记。不会自动保存。
  // ============================================================
  const IMPORT_SCHEMA = "wod-battle-config/v1";

  const IMPORT_SEGMENT = {
    "先攻": "initiative", "initiative": "initiative", "init": "initiative",
    "回合前": "preround", "preround": "preround", "pre": "preround",
    "回合中": "round", "round": "round",
    "治疗-轻": "heal_good", "治疗轻": "heal_good", "heal_good": "heal_good",
    "治疗-中": "heal_medium", "治疗中": "heal_medium", "heal_medium": "heal_medium",
    "治疗-重": "heal_bad", "治疗重": "heal_bad", "heal_bad": "heal_bad",
    "防御-近战": "defense_close", "防御近战": "defense_close", "defense_close": "defense_close",
    "防御-远程": "defense_distance", "防御远程": "defense_distance", "defense_distance": "defense_distance",
    "防御-社交": "defense_social", "防御社交": "defense_social", "defense_social": "defense_social",
    "防御-魔法": "defense_magic", "防御魔法": "defense_magic", "defense_magic": "defense_magic",
    "防御-伏击": "defense_ambush", "防御伏击": "defense_ambush", "defense_ambush": "defense_ambush"
  };

  const IMPORT_EXEC = {
    "": 0, "默认": 0, "default": 0,
    "一次性": 1, "一次": 1, "once": 1, "onceonly": 1,
    "尽可能重复": 2, "尽可能多的重复": 2, "重复": 2, "repeat": 2,
    "随机": 3, "random": 3
  };

  const IMPORT_POSITION = {
    "前排": "kp_vorne", "前": "kp_vorne", "kp_vorne": "kp_vorne",
    "左翼": "kp_links", "左": "kp_links", "kp_links": "kp_links",
    "右翼": "kp_rechts", "右": "kp_rechts", "kp_rechts": "kp_rechts",
    "中间": "kp_zentrum", "中": "kp_zentrum", "kp_zentrum": "kp_zentrum",
    "后排": "kp_hinten", "后": "kp_hinten", "队后": "kp_hinten", "kp_hinten": "kp_hinten",
    "背后": "kp_ruecken", "kp_ruecken": "kp_ruecken"
  };

  const IMPORT_SKILL_ALIAS = {
    "列阵在前": "战阵：陈列在前",
    "列阵在中": "战阵：陈列居中",
    "列阵在左": "战阵：陈列在左",
    "列阵在右": "战阵：陈列在右",
    "陈列在前": "战阵：陈列在前",
    "陈列居中": "战阵：陈列居中",
    "陈列在左": "战阵：陈列在左",
    "陈列在右": "战阵：陈列在右",
    "退后策应": "战阵：退后策应",
    "按兵不动": "战术：按兵不动",
    "正面冲锋": "行动：正面冲锋",
    "战略部署": "派生：战略部署",
    "战阵指挥": "天赋：战阵指挥",
    "涛声": "传承：大陆尽头的涛声",
    "大陆尽头的涛声": "传承：大陆尽头的涛声",
    "Checkmate": "将军：Checkmate",
    "checkmate": "将军：Checkmate"
  };

  const IMPORT_ITEM_ALIAS = {
    "扩张开局": "布局：扩张式开局",
    "中心开局": "布局：中心开局",
    "封闭开局": "布局：封闭式开局",
    "弃兵开局": "布局：弃兵开局",
    "新手开局": "布局：新手开局",
    "百族联盟": "与百族联盟的封赏令",
    "封赏令": "与百族联盟的封赏令",
    "Checkmate": "将军：Checkmate",
    "checkmate": "将军：Checkmate"
  };

  function importCleanName(v) {
    return String(v == null ? "" : v).replace(/\s*[（(]仓库[)）]\s*$/, "").trim();
  }

  function importShortName(v) {
    const s = importCleanName(v);
    const i = s.lastIndexOf("：");
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function importNormSegment(v) {
    const s = String(v == null ? "" : v).trim();
    if (IMPORT_SEGMENT[s]) return IMPORT_SEGMENT[s];
    if (IMPORT_SEGMENT[s.toLowerCase()]) return IMPORT_SEGMENT[s.toLowerCase()];
    return null;
  }

  function importNormExec(v) {
    const s = String(v == null ? "" : v).trim();
    if (IMPORT_EXEC[s] !== undefined) return IMPORT_EXEC[s];
    if (IMPORT_EXEC[s.toLowerCase()] !== undefined) return IMPORT_EXEC[s.toLowerCase()];
    return 0;
  }

  function importNormPosition(v) {
    const s = importCleanName(v);
    if (!s) return null;
    return IMPORT_POSITION[s] || null;
  }

  function importNormPositions(v) {
    if (v == null || v === "") return null;
    if (typeof v === "string") {
      const s = v.trim();
      if (!s || s === "默认" || s === "default") return null;
      if (s === "随机" || s === "rand" || s === "random") return "rand";
      v = s.split(/[,，/、|+\-]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    }
    if (!Array.isArray(v)) return null;
    const ids = [];
    for (let i = 0; i < v.length; i++) {
      const raw = v[i];
      const s = importCleanName(raw);
      if (!s || s === "默认" || s === "default") continue;
      if (s === "随机" || s === "rand" || s === "random") return "rand";
      const id = importNormPosition(s);
      if (id && ids.indexOf(id) === -1) ids.push(id);
    }
    return ids.length ? ids : null;
  }

  function importSkillList() {
    const out = [];
    try {
      for (const k in THE_ENV.skills) out.push(THE_ENV.skills[k]);
    } catch (ex) { /* 忽略 */ }
    return out;
  }

  function importItemList() {
    const out = [];
    try {
      for (const k in THE_ENV.items) out.push(THE_ENV.items[k]);
    } catch (ex) { /* 忽略 */ }
    return out;
  }

  function importFindSkill(value) {
    if (value == null || value === "") return null;
    const sv = String(value).trim();
    if (/^\d+$/.test(sv)) {
      try { if (THE_ENV.skills[sv]) return THE_ENV.skills[sv]; } catch (ex) { /* 忽略 */ }
    }
    const target = importCleanName(sv);
    const targetShort = importShortName(sv);
    const list = importSkillList();
    let hit = list.find(function (s) { return importCleanName(s.name) === target; });
    if (hit) return hit;
    hit = list.find(function (s) { return importShortName(s.name) === targetShort; });
    if (hit) return hit;
    const alias = IMPORT_SKILL_ALIAS[target] || IMPORT_SKILL_ALIAS[targetShort];
    if (alias) {
      hit = list.find(function (s) {
        return importCleanName(s.name) === alias || importShortName(s.name) === importShortName(alias);
      });
      if (hit) return hit;
    }
    return null;
  }

  function importFindItem(value, skill) {
    if (value == null || value === "") return null;
    const sv = String(value).trim();
    if (sv === "none" || sv === "无" || sv === "不带") {
      return skill && skill.itemClassId ? WOD_ITEM_NONE : null;
    }
    if (sv === "auto" || sv === "默认" || sv === "自动") return null;
    if (/^\d+$/.test(sv)) {
      try { if (THE_ENV.items[sv]) return THE_ENV.items[sv]; } catch (ex) { /* 忽略 */ }
    }
    const target = importCleanName(sv);
    const list = importItemList();
    function pickByName(name) {
      const hits = list.filter(function (it) { return importCleanName(it.name) === name; });
      if (!hits.length) return null;
      // 同名时优先非仓库版本（通常已装备/可直接调用）
      for (let i = 0; i < hits.length; i++) {
        if (!/[（(]仓库[)）]/.test(String(hits[i].name))) return hits[i];
      }
      return hits[0];
    }
    let hit = pickByName(target);
    if (hit) return hit;
    const alias = IMPORT_ITEM_ALIAS[target];
    if (alias) {
      hit = pickByName(alias);
      if (hit) return hit;
    }
    return null;
  }

  function importBuildPositions(value) {
    const parsed = importNormPositions(value);
    if (!parsed) return null;
    if (parsed === "rand") return "rand";
    let positions;
    try {
      positions = wod_createPositions(false, true);
    } catch (ex) {
      positions = ["kp_vorne", "kp_links", "kp_zentrum", "kp_hinten", "kp_rechts", "kp_ruecken"]
        .map(function (id) { return new WodPosition(id, true); });
    }
    for (let i = 0; i < positions.length; i++) {
      positions[i].enabled = parsed.indexOf(positions[i].id) !== -1;
    }
    return positions;
  }

  function importItemIsAuto(value) {
    const s = importCleanName(value);
    return !s || s === "auto" || s === "自动" || s === "默认";
  }

  function importMakeAction(spec, warnings) {
    const skill = importFindSkill(spec.skill);
    if (!skill) throw new Error("找不到技能: " + spec.skill);

    const action = new WodAction();
    action.setSkill(skill);

    const itemSpec = spec.item;
    if (!importItemIsAuto(itemSpec)) {
      if (!skill.itemClassId) {
        warnings.push("技能不带道具，已忽略道具: " + itemSpec + " / " + skill.name);
      } else {
        const item = importFindItem(itemSpec, skill);
        if (!item) throw new Error("找不到道具: " + itemSpec + "（技能 " + skill.name + "）");
        action.setItem(item);
        if (item.id && action.item !== item) {
          warnings.push("道具不属于该技能，已置空: " + itemSpec + " / " + skill.name);
        }
      }
    }

    action.setPositions(importBuildPositions(spec.positions));
    action.repeat = importNormExec(spec.exec);
    const en = spec.enabled;
    action.enabled = !(en === false || en === 0 || en === "0" || en === "否" ||
      String(en).toLowerCase() === "false");
    return action;
  }

  function importGroupActions(profile) {
    const groups = {};
    const acts = Array.isArray(profile.actions) ? profile.actions : [];
    for (let i = 0; i < acts.length; i++) {
      const spec = acts[i] || {};
      const seg = importNormSegment(spec.segment);
      if (!seg) continue;
      if (!groups[seg]) groups[seg] = [];
      groups[seg].push({ spec: spec, seq: i });
    }
    for (const seg in groups) {
      groups[seg].sort(function (a, b) {
        const ra = a.spec.round == null ? 0 : parseInt(a.spec.round, 10) || 0;
        const rb = b.spec.round == null ? 0 : parseInt(b.spec.round, 10) || 0;
        if (ra !== rb) return ra - rb;
        const oa = a.spec.order == null ? 1e9 : parseInt(a.spec.order, 10);
        const ob = b.spec.order == null ? 1e9 : parseInt(b.spec.order, 10);
        if (oa !== ob) return oa - ob;
        return a.seq - b.seq;
      });
    }
    return groups;
  }

  function importRoundMoves(profile, groups) {
    const rm = profile && profile.round_moves;
    if (rm && typeof rm === "object" && !Array.isArray(rm)) {
      const out = {};
      for (const k in rm) {
        const n = parseInt(rm[k], 10);
        if (!isNaN(n)) out[String(k)] = n;
      }
      return out;
    }
    const out = {};
    const arr = (groups && groups.round) || [];
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i].spec.round;
      if (r != null) out[String(r)] = (out[String(r)] || 0) + 1;
    }
    return out;
  }

  function importAppendNotes(text) {
    if (!text) return;
    try {
      const cur = String(WOD_CFG.notes.text || "");
      if (cur.indexOf(text) !== -1) return;
      const next = (cur ? cur.replace(/\n*$/, "\n") : "") + text + "\n";
      WOD_CFG.notes.text = next;
      if (WOD_CFG.ui_orders && WOD_CFG.ui_orders.notes && WOD_CFG.ui_orders.notes.textarea) {
        WOD_CFG.ui_orders.notes.textarea.setText(next);
      }
    } catch (ex) { /* 忽略 */ }
  }

  function importWriteRoundMoves(tab, profile, groups) {
    const rm = importRoundMoves(profile, groups);
    if (!rm) return;
    const cfgObj = parseNotesMarker() || {};
    const t = (typeof cfgObj[tab] === "object" && cfgObj[tab]) ? cfgObj[tab] : {};
    for (const k in rm) {
      const n = rm[k];
      if (n > 0) t[String(k)] = n;
      else delete t[String(k)];
    }
    cfgObj[tab] = t;
    writeNotesMarker(cfgObj);
    try {
      const arr = [];
      for (const k in t) arr[parseInt(k, 10) - 1] = t[k];
      storeSet(movesKey(tab), JSON.stringify(arr));
    } catch (ex) { /* 忽略 */ }
  }

  function importApplyProfile(profile, options) {
    const warnings = [];
    const realm = profile.realm === "duel" ? "duel" : "dungeon";
    const orders = THE_ORDERS[realm];
    if (!orders || !orders.level) throw new Error("当前页面没有 " + realm + " 配置");
    const levelUI = orders.level;
    const cfg = levelUI.cfg;
    if (!cfg) throw new Error("找不到当前关卡配置对象");

    if (profile.level && String(profile.level) !== "standard") {
      warnings.push("v1 只写入当前页面显示的关卡/标准；请先在游戏里切到目标关卡再导入（JSON level=" + profile.level + "）");
    }

    if (profile.position) {
      const pos = importNormPosition(profile.position);
      if (!pos) warnings.push("未知自身站位: " + profile.position);
      else {
        cfg.positionId = pos;
        try { if (levelUI.positionDropdown) levelUI.positionDropdown.setSelectedPositionId(pos); } catch (ex) { /* 忽略 */ }
      }
    }

    const groups = importGroupActions(profile);
    const counts = {};

    if (groups.initiative && groups.initiative.length) {
      if (groups.initiative.length > 1) warnings.push("先攻只支持 1 条，已取第一条");
      const action = importMakeAction(groups.initiative[0].spec, warnings);
      cfg.initiative = action;
      try { if (levelUI.initiativeDropdown) levelUI.initiativeDropdown.setAction(action); } catch (ex) { /* 忽略 */ }
      counts.initiative = 1;
    }

    if (groups.preround) {
      const arr = groups.preround.map(function (x) { return importMakeAction(x.spec, warnings); });
      cfg.preround = arr;
      levelUI.preroundActionList.setActions(arr);
      counts.preround = arr.length;
    }

    if (groups.round) {
      if (groups.round.length > 200) throw new Error("回合中动作超过 200 条");
      const arr = groups.round.map(function (x) { return importMakeAction(x.spec, warnings); });
      cfg.round = arr;
      levelUI.roundActionList.setActions(arr);
      counts.round = arr.length;
    }

    const unsupported = [];
    for (const seg in groups) {
      if (seg !== "initiative" && seg !== "preround" && seg !== "round") {
        unsupported.push(seg + "(" + groups[seg].length + ")");
      }
    }
    if (unsupported.length) warnings.push("暂不支持导入段，已跳过: " + unsupported.join(", "));

    importAppendNotes(profile.notes);
    if (options && options.writeMoves) importWriteRoundMoves(realm, profile, groups);

    try {
      if (levelUI.preroundActionList && levelUI.preroundActionList.list) scheduleRenumber(levelUI.preroundActionList.list);
      if (levelUI.roundActionList && levelUI.roundActionList.list) scheduleRenumber(levelUI.roundActionList.list);
    } catch (ex) { /* 忽略 */ }

    return { counts: counts, warnings: warnings, realm: realm };
  }

  function importValidateJson(json) {
    const errors = [];
    const warnings = [];
    if (!json || typeof json !== "object") {
      errors.push("JSON 根节点必须是对象");
      return { errors: errors, warnings: warnings };
    }
    if (json.schema !== IMPORT_SCHEMA) {
      errors.push("schema 必须是 " + IMPORT_SCHEMA + "，当前: " + json.schema);
    }
    if (!Array.isArray(json.profiles) || !json.profiles.length) {
      errors.push("profiles 必须是非空数组");
      return { errors: errors, warnings: warnings };
    }
    for (let pi = 0; pi < json.profiles.length; pi++) {
      const p = json.profiles[pi] || {};
      if (!p.profile) errors.push("profiles[" + pi + "].profile 为空");
      if (!Array.isArray(p.actions)) {
        errors.push("profiles[" + pi + "].actions 不是数组");
        continue;
      }
      for (let ai = 0; ai < p.actions.length; ai++) {
        const a = p.actions[ai] || {};
        const seg = importNormSegment(a.segment);
        if (!seg) errors.push("profiles[" + pi + "].actions[" + ai + "].segment 无法识别: " + a.segment);
        if (!a.skill) errors.push("profiles[" + pi + "].actions[" + ai + "].skill 为空");
        if (seg === "round" && (a.round == null || parseInt(a.round, 10) < 1)) {
          errors.push("profiles[" + pi + "].actions[" + ai + "] 回合中动作缺少 round");
        }
      }
    }
    return { errors: errors, warnings: warnings };
  }

  function importCurrentHeroName() {
    const inp = document.querySelector('input[name="heldenname"]');
    return inp ? String(inp.value || "").trim() : "";
  }

  function importProfileLabel(p, i) {
    const parts = [];
    parts.push(p.profile || ("方案" + (i + 1)));
    if (p.role) parts.push("角色:" + p.role);
    if (p.hero) parts.push("英雄:" + p.hero);
    return parts.join("｜");
  }

  function importDisplayedProfileName() {
    try {
      const id = String(WOD_PROFILE_DISPLAYED);
      const list = WOD_PROFILES || [];
      for (let i = 0; i < list.length; i++) {
        if (String(list[i].id) === id) return String(list[i].name || "");
      }
    } catch (ex) { /* 忽略 */ }
    return "";
  }

  function importPreviewText(profile) {
    const groups = importGroupActions(profile);
    const lines = [];
    const curProfile = importDisplayedProfileName();
    lines.push("JSON 方案: " + (profile.profile || ""));
    if (curProfile) {
      lines.push("当前显示方案: " + curProfile + "（导入会改这个方案）");
      if (profile.profile && profile.profile !== curProfile) {
        lines.push("注意: 方案名不同；如需新建，请先在游戏里另存/切换方案再导入。");
      }
    }
    if (profile.role) lines.push("角色: " + profile.role);
    if (profile.hero) lines.push("英雄: " + profile.hero);
    lines.push("范围: " + (profile.realm === "duel" ? "决斗" : "地城") + " / " + (profile.level || "standard"));
    if (profile.position) lines.push("自身站位: " + profile.position);
    const segParts = [];
    if (groups.initiative) segParts.push("先攻 " + groups.initiative.length + " 条");
    if (groups.preround) segParts.push("回合前 " + groups.preround.length + " 条");
    if (groups.round) segParts.push("回合中 " + groups.round.length + " 条");
    lines.push("将替换: " + (segParts.length ? segParts.join("、") : "无"));
    lines.push("未出现的段保持当前不变。");
    const rm = importRoundMoves(profile, groups);
    const rk = Object.keys(rm).sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); });
    if (rk.length) {
      lines.push("几动: " + rk.map(function (k) { return k + "=" + rm[k]; }).join(", "));
    }
    const bad = [];
    const acts = Array.isArray(profile.actions) ? profile.actions : [];
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i] || {};
      const skill = importFindSkill(a.skill);
      if (!skill) {
        bad.push("技能: " + a.skill);
      } else if (!importItemIsAuto(a.item) && skill.itemClassId && !importFindItem(a.item, skill)) {
        bad.push("道具: " + a.item);
      }
    }
    if (bad.length) lines.push("未识别(" + bad.length + "): " + bad.slice(0, 12).join("; ") + (bad.length > 12 ? " …" : ""));
    lines.push("");
    lines.push("应用后不会自动保存；请检查动作和回合徽章，再点游戏『保存』。");
    return { text: lines.join("\n"), bad: bad, groups: groups };
  }

  function importOpenDialog() {
    if (document.getElementById("wodcfg-import-backdrop")) return;

    const wrap = document.createElement("div");
    wrap.id = "wodcfg-import-backdrop";
    wrap.setAttribute("style",
      "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100000;display:flex;" +
      "align-items:center;justify-content:center;");
    wrap.innerHTML = [
      '<div style="width:min(820px,95vw);max-height:90vh;overflow:auto;background:#202020;color:#ddd;' +
      'border:1px solid #777;border-radius:8px;padding:16px;font:13px/1.55 sans-serif;">',
      '<h3 style="margin:0 0 10px;">导入战斗配置 JSON</h3>',
      '<div style="margin-bottom:8px;">文件：<input type="file" id="wodcfg-import-file" accept=".json,application/json"></div>',
      '<div style="margin-bottom:8px;">或粘贴 JSON：<textarea id="wodcfg-import-text" ' +
      'style="width:100%;height:150px;background:#111;color:#ddd;border:1px solid #555;font:12px monospace;"></textarea></div>',
      '<div style="margin-bottom:8px;">方案：<select id="wodcfg-import-profile" style="min-width:360px;max-width:100%;"></select></div>',
      '<div style="margin-bottom:8px;"><label><input type="checkbox" id="wodcfg-import-moves" checked> 写入“几动”标记</label></div>',
      '<pre id="wodcfg-import-preview" style="white-space:pre-wrap;background:#111;border:1px solid #444;' +
      'padding:8px;max-height:260px;overflow:auto;margin:0;"></pre>',
      '<div style="text-align:right;margin-top:10px;">',
      '<button id="wodcfg-import-cancel" style="margin-right:8px;">取消</button>',
      '<button id="wodcfg-import-apply" style="background:#3a6ea5;color:#fff;font-weight:bold;">应用到页面</button>',
      '</div>',
      '</div>'
    ].join("");
    document.body.appendChild(wrap);

    const fileInput = document.getElementById("wodcfg-import-file");
    const textarea = document.getElementById("wodcfg-import-text");
    const select = document.getElementById("wodcfg-import-profile");
    const preview = document.getElementById("wodcfg-import-preview");
    const applyBtn = document.getElementById("wodcfg-import-apply");
    const movesCb = document.getElementById("wodcfg-import-moves");

    let current = null;

    function close() {
      if (wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
    }

    function parseText() {
      const raw = String(textarea.value || "").replace(/^\uFEFF/, "").trim();
      if (!raw) return { error: "请选择文件或粘贴 JSON" };
      try {
        return { json: JSON.parse(raw) };
      } catch (ex) {
        return { error: "JSON 解析失败: " + ex.message };
      }
    }

    function fillProfiles(json) {
      select.innerHTML = "";
      const hero = importCurrentHeroName();
      let defaultIndex = 0;
      for (let i = 0; i < json.profiles.length; i++) {
        const p = json.profiles[i] || {};
        const opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = importProfileLabel(p, i);
        select.appendChild(opt);
        if (hero && p.hero && String(p.hero).trim() === hero) defaultIndex = i;
        else if (hero && p.role && String(p.role).trim() === hero && defaultIndex === 0) defaultIndex = i;
      }
      select.value = String(defaultIndex);
    }

    function render() {
      const parsed = parseText();
      if (parsed.error) {
        current = null;
        preview.textContent = parsed.error;
        applyBtn.disabled = true;
        return;
      }
      const json = parsed.json;
      const v = importValidateJson(json);
      if (v.errors.length) {
        current = null;
        preview.textContent = "校验失败：\n" + v.errors.join("\n");
        applyBtn.disabled = true;
        return;
      }
      current = json;
      if (!select.options.length) fillProfiles(json);
      const idx = parseInt(select.value, 10) || 0;
      const p = json.profiles[idx];
      if (!p) {
        preview.textContent = "请选择方案";
        applyBtn.disabled = true;
        return;
      }
      const pv = importPreviewText(p);
      const lines = [];
      if (v.warnings.length) lines.push("提示: " + v.warnings.join("; "), "");
      lines.push(pv.text);
      preview.textContent = lines.join("\n");
      applyBtn.disabled = false;
    }

    fileInput.addEventListener("change", function () {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = function () {
        textarea.value = String(reader.result || "");
        select.innerHTML = "";
        render();
      };
      reader.onerror = function () { preview.textContent = "读取文件失败"; };
      reader.readAsText(f, "utf-8");
    });

    textarea.addEventListener("input", function () { select.innerHTML = ""; render(); });
    select.addEventListener("change", render);

    document.getElementById("wodcfg-import-cancel").addEventListener("click", close);
    wrap.addEventListener("click", function (ev) { if (ev.target === wrap) close(); });

    applyBtn.addEventListener("click", function () {
      if (!current) return;
      const idx = parseInt(select.value, 10) || 0;
      const p = current.profiles[idx];
      if (!p) return;
      const hero = importCurrentHeroName();
      const msg = "将把方案「" + (p.profile || "") + "」" +
        (p.role ? "（角色 " + p.role + "）" : "") +
        " 导入当前页面" + (hero ? "英雄「" + hero + "」" : "") + "。\n\n" +
        "只会改页面，不会自动保存；导入后请检查动作和回合徽章，再点游戏『保存』。\n\n继续？";
      if (!window.confirm(msg)) return;
      try {
        const result = importApplyProfile(p, { writeMoves: movesCb.checked });
        const summary = [
          "导入完成：" +
          "先攻 " + (result.counts.initiative || 0) + " 条，" +
          "回合前 " + (result.counts.preround || 0) + " 条，" +
          "回合中 " + (result.counts.round || 0) + " 条。",
          "请检查动作列表和回合徽章，然后点游戏『保存』。"
        ];
        if (result.warnings.length) summary.push("", "提示：", result.warnings.join("\n"));
        window.alert(summary.join("\n"));
        close();
      } catch (ex) {
        window.alert("导入失败：\n" + (ex && ex.message ? ex.message : ex));
      }
    });

    render();
  }

  function importAddButton() {
    if (document.getElementById("wodcfg-import-open")) return;
    const btn = document.createElement("button");
    btn.id = "wodcfg-import-open";
    btn.textContent = "导入配置";
    btn.title = "从 .claude/skills/wod-config-import 生成的 JSON 导入战斗配置（不会自动保存）";
    btn.setAttribute("style",
      "position:fixed;right:18px;bottom:18px;z-index:99998;padding:8px 14px;" +
      "background:#3a6ea5;color:#fff;border:1px solid #8b8b8b;border-radius:6px;" +
      "font-weight:bold;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.45);");
    btn.addEventListener("click", importOpenDialog);
    document.body.appendChild(btn);
  }

  // ============================================================
  // 启动
  // ============================================================
  function registerList(actionList, kind, tab) {
    const list = actionList && actionList.list;
    if (!list || !list.listTd || kindOfList.has(list)) return;
    kindOfList.set(list, { kind: kind, tab: tab });
    // 上移/下移/置顶置底只交换 DOM 不触发 refresh → 观察条目增删换位重算。
    // 只观察直接子节点；徽章/底色在条目内部，不会自触发。
    const observer = new MutationObserver(function () { scheduleRenumber(list); });
    observer.observe(list.listTd.element, { childList: true });
    scheduleRenumber(list);
  }

  function register(level, tab) {
    if (!level) return;
    registerList(level.preroundActionList, "pre", tab);
    registerList(level.roundActionList, "round", tab);
  }

  function setup() {
    const style = document.createElement("style");
    style.textContent = CSS_BASE + "\n" + selectedOverrideCSS();
    document.head.appendChild(style);

    // 条目文字重建后重算该列表（徽章回合号取决于位置，须全列表重走）
    const origItemRefresh = WodUiActionListItem.prototype.refresh;
    WodUiActionListItem.prototype.refresh = function () {
      origItemRefresh.apply(this, arguments);
      try { scheduleRenumber(this.list); } catch (ex) { /* 不影响游戏 */ }
    };

    // 条目入列时重算（构造函数里的 refresh 早于 setList，彼时还没有 list 上下文）
    const origInsertItem = WodUiList.prototype.insertItem;
    WodUiList.prototype.insertItem = function (item, index) {
      const result = origInsertItem.apply(this, arguments);
      try { scheduleRenumber(this); } catch (ex) { /* 不影响游戏 */ }
      return result;
    };

    // 选中态用 setClass 整体重写条目 className，抹掉底色 class → 重写后补回
    const origSetSelected = WodUiListItem.prototype.setSelected;
    WodUiListItem.prototype.setSelected = function (selected) {
      origSetSelected.apply(this, arguments);
      try {
        const b = bandOf.get(this);
        if (b) this.element.classList.add(b === "odd" ? "wodrb-band-odd" : "wodrb-band-even");
      } catch (ex) { /* 不影响游戏 */ }
    };

    // 注册地城 + 决斗四个列表
    register(THE_ORDERS.dungeon && THE_ORDERS.dungeon.level, "dungeon");
    register(THE_ORDERS.duel && THE_ORDERS.duel.level, "duel");

    // 操作增强按钮（原功能：地城 + 决斗）
    addActionBtns(THE_ORDERS.dungeon.level.preroundActionList);
    addActionBtns(THE_ORDERS.dungeon.level.roundActionList);
    addPositionBtns(THE_ORDERS.dungeon.level.preroundActionList.positionList);
    addPositionBtns(THE_ORDERS.dungeon.level.roundActionList.positionList);
    addActionBtns(THE_ORDERS.duel.level.preroundActionList);
    addActionBtns(THE_ORDERS.duel.level.roundActionList);
    addPositionBtns(THE_ORDERS.duel.level.preroundActionList.positionList);
    addPositionBtns(THE_ORDERS.duel.level.roundActionList.positionList);

    // JSON 配置导入入口（右下角浮动按钮）
    importAddButton();
  }

  // herodata.js.php 异步加载完成前全局对象不存在，轮询等待（最多 ~10 秒后放弃，
  // 兼容降级到无 JS 专家模式的页面）
  function init(attempt) {
    if (
      typeof WodUiActionListItem !== "undefined" &&
      typeof WodUiList !== "undefined" &&
      typeof WodUiListItem !== "undefined" &&
      typeof THE_ORDERS !== "undefined" &&
      THE_ORDERS.dungeon
    ) {
      try { setup(); } catch (ex) { /* 不影响游戏 */ }
      return;
    }
    if (attempt < 40) setTimeout(function () { init(attempt + 1); }, 250);
  }

  init(0);

  // 调试入口：不依赖游戏 UI，便于在控制台/自动化测试里检查导入逻辑
  try {
    window.__wodConfigImport = {
      validate: importValidateJson,
      preview: importPreviewText,
      apply: importApplyProfile,
      findSkill: importFindSkill,
      findItem: importFindItem
    };
  } catch (ex) { /* 忽略 */ }

  // 多选/复制/粘贴调试入口（自动化测试用）
  try {
    window.__wodMultiClip = {
      snapshot: snapAction,
      toAction: snapshotToAction,
      load: actionClipLoad,
      save: actionClipSave,
      clear: function () { storeSet(ACTION_CLIP_KEY, ""); updatePasteButtons(); },
      updateButtons: updatePasteButtons
    };
  } catch (ex) { /* 忽略 */ }
})();
