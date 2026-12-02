// ==UserScript==
// @name         WoD 战斗设置增强
// @name:en      WoD Battle Config Enhance
// @namespace    https://www.christophero.xyz
// @description  战斗设置页增强：置顶/置底/限启/循环/插入等操作按钮 + 回合标注（中文回合徽章与回合内序号、回合组浅蓝/浅灰底色、点击徽章配置该回合几动并随方案保存）。增强部分原作 DotIN13 / Christophero，回合标注 morningyet。
// @author       DotIN13
// @include      https://*.wannaexpresso.com/wod/spiel/hero/skillconf*
// @include      http*://*.world-of-dungeons.*/wod/spiel/hero/skillconf*
// @grant        GM_setValue
// @grant        GM_getValue
// @modifier     Christophero, morningyet
// @version      2026.12.02.1
// @updateURL    https://raw.githubusercontent.com/morningyet/my-wod-automation/master/js/BattleConfigEnhance/WoDBattleConfigEnhance.user.js
// @downloadURL  https://raw.githubusercontent.com/morningyet/my-wod-automation/master/js/BattleConfigEnhance/WoDBattleConfigEnhance.user.js
// ==/UserScript==

/*
 * 两块功能（互不冲突，已合并为单脚本；js/wod-round-badge 已停用并入本脚本）：
 *
 * 【操作增强】（原 WoDBattleConfigEnhance）
 *   - WodUiList/WodUiPositionList 补丁 moveTo：任意位置移动
 *   - WodUiActionList 补丁 insertAction：指定位置插入动作
 *   - 每个动作/站位列表加按钮列：置顶/置底/仅启用选中/全启用/清空/循环/复制插入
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

    let element = list.buttonTd.element ? list.buttonTd.element : list.buttonTd;

    element.appendChild(headerButton);
    element.appendChild(footerButton);
    element.appendChild(disableOthersButton);
    element.appendChild(allButton);
    element.appendChild(clearButton);
    element.appendChild(cycleButton);
    element.appendChild(insertButton);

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
})();
