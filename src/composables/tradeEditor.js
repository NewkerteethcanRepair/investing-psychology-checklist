import { $, esc, $$, today, stamp, id } from './journalFormat';
import { positionFields, fillPositionCheck, updatePositionFields, readPositionCheck } from './positionCheck.mjs';
import { journalDates } from './journalDates';

export function mountTradeEditor({
  confirmTradeDeletion, state, decisionCards, runJournalWrite,
  render, quickRecord,
}) {
  const positionList = $("#position-list");
  function positionPlanFromRow(row) {
    const value = (key) => row.querySelector(`[data-key="${key}"]`)?.value.trim() || "";
    const type = value("contractType");
    const direction = value("direction");
    const entry = Number(value("entryPrice"));
    const stop = Number(value("stopLoss"));
    const target = Number(value("takeProfit"));
    const quantity = Number(value("quantity"));
    const faceValue = type === "spot" ? 1 : Number(value("contractValue"));
    const multiplier = type === "spot" ? 1 : Number(value("contractMultiplier"));
    const currency = value("settlementCurrency") || (type === "inverse" ? "币" : "USDT");
    const validNumbers = [entry, stop, target, quantity, faceValue, multiplier].every(Number.isFinite) &&
      entry > 0 && stop > 0 && target > 0 && quantity > 0 && faceValue > 0 && multiplier > 0;
    const long = direction === "做多";
    const short = direction === "做空";
    if (!validNumbers || (!long && !short)) return { valid: false, type, currency };
    let stopPnl;
    let targetPnl;
    if (type === "inverse") {
      const scale = quantity * faceValue * multiplier;
      stopPnl = long ? scale * (1 / entry - 1 / stop) : scale * (1 / stop - 1 / entry);
      targetPnl = long ? scale * (1 / entry - 1 / target) : scale * (1 / target - 1 / entry);
    } else {
      const scale = quantity * faceValue * multiplier;
      stopPnl = (long ? stop - entry : entry - stop) * scale;
      targetPnl = (long ? target - entry : entry - target) * scale;
    }
    const risk = -stopPnl;
    const reward = targetPnl;
    const correctSide = risk > 0 && reward > 0;
    const cap = Number(value("maxRisk"));
    const withinCap = Number.isFinite(cap) && cap > 0 && risk <= cap;
    return { valid: correctSide, type, currency, risk, reward, rr: correctSide ? reward / risk : null, cap, withinCap };
  }
  function updatePositionEstimate(row) {
    const output = row.querySelector("[data-plan-estimate]");
    if (!output) return;
    const plan = positionPlanFromRow(row);
    if (!plan.valid) {
      output.textContent = "填入方向、进场价、SL、TP、数量和合约规格后计算。";
      output.classList.remove("estimate-warning", "estimate-ready");
      return;
    }
    const format = (value) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 8 });
    const capText = plan.withinCap ? "在风险上限内" : "超过或未填写风险上限";
    output.textContent = `到 SL 理论亏损 ${format(plan.risk)} ${plan.currency} · 到 TP 理论盈利 ${format(plan.reward)} ${plan.currency} · 盈亏比 1:${format(plan.rr)} · ${capText}（未计手续费/资金费）`;
    output.classList.toggle("estimate-warning", !plan.withinCap);
    output.classList.toggle("estimate-ready", plan.withinCap);
  }
  function addPosition(values = {}) {
    const row = document.createElement("div");
    row.className = "position-row";
    const planValues = values.psychology?.plan || {};
    row.innerHTML = `<label>品种<input data-key="asset" placeholder="BTC-USDT-SWAP" required value="${esc(values.asset || "")}"></label>
      <label>方向<select data-key="direction"><option value="">选择</option><option>做多</option><option>做空</option><option>观察 / 未决定</option></select></label>
      <details class="position-specs"><summary>价格、仓位与风险计算（选填）</summary><div class="position-specs-grid">
      <label>计划数量<input data-key="quantity" type="number" min="0" step="any" placeholder="币数量 / 合约张数" value="${esc(planValues.quantity ?? "")}"></label>
      <label>进场价<input data-key="entryPrice" inputmode="decimal" placeholder="可选" value="${esc(values.entryPrice || values.entry?.replace("进场价 ", "") || "")}"></label>
      <label>TP<input data-key="takeProfit" inputmode="decimal" placeholder="止盈价" value="${esc(values.takeProfit || values.exitPlan?.replace("止盈价 ", "") || "")}"></label>
      <label>SL<input data-key="stopLoss" inputmode="decimal" placeholder="止损价" value="${esc(values.stopLoss || values.invalidation?.replace("止损价 ", "") || "")}"></label>
      <label>产品类型<select data-key="contractType"><option value="">选择类型</option><option value="linear">线性合约</option><option value="inverse">反向合约</option><option value="spot">现货</option></select></label>
      <label>合约面值<input data-key="contractValue" type="number" min="0" step="any" placeholder="按 OKX 合约规格" value="${esc(planValues.contractValue ?? "")}"></label>
      <label>合约乘数<input data-key="contractMultiplier" type="number" min="0" step="any" placeholder="按 OKX 合约规格" value="${esc(planValues.contractMultiplier ?? "")}"></label>
      <label>结算币<input data-key="settlementCurrency" placeholder="USDT / BTC" value="${esc(planValues.settlementCurrency || "USDT")}"></label>
      <label>单笔风险上限<input data-key="maxRisk" type="number" min="0" step="0.01" placeholder="USDT / 结算币" value="${esc(values.maxRisk ?? "")}"></label>
      <div class="plan-estimate" data-plan-estimate aria-live="polite"></div>
      </div></details>${positionFields}
      <button type="button" class="quiet remove-position" aria-label="删除品种">删除</button>`;
    const direction = values.direction === "long" ? "做多" : values.direction === "short" ? "做空" : values.direction || "";
    row.querySelector('[data-key="direction"]').value = direction;
    row.querySelector('[data-key="contractType"]').value = planValues.contractType || "";
    row.querySelector(".position-specs").open = false;
    fillPositionCheck(row, values.psychology?.openingCheck);
    row.querySelector("[data-position-check]").addEventListener("change", () => updatePositionFields(row));
    row.querySelectorAll("input, select").forEach((input) => {
      input.addEventListener("input", () => updatePositionEstimate(row));
      input.addEventListener("change", () => updatePositionEstimate(row));
    });
    row.querySelector(".remove-position").addEventListener("click", async (event) => {
      if (positionList.children.length > 1 && await confirmTradeDeletion(event.currentTarget, "删除表单里的这个品种及其已填内容？") &&
        row.isConnected && positionList.children.length > 1) row.remove();
    });
    positionList.append(row);
    updatePositionEstimate(row);
    return row;
  }
  $("#add-position").addEventListener("click", () => addPosition());
  function applyEntryStage() {
    const after = $("#trade-form").entryStage.value === "after";
    $("#trade-form").classList.toggle("after-mode", after);
    if (!state.editingId) $("#save-trade").textContent = after ? "确认已成交，保存持仓记录" : "保存当时状态";
    $("#impulse-title").textContent = after ? "02 · 回想下单当时的状态" : "02 · 我现在为什么想做这笔单？";
    if (after) $("#urge-warning").classList.add("hidden");
  }
  $$('input[name="entryStage"]').forEach((radio) =>
    radio.addEventListener("change", applyEntryStage),
  );
  function resetForm() {
    const form = $("#trade-form");
    if (form && $("#trade-form-home") && form.parentElement !== $("#trade-form-home"))
      $("#trade-form-home").append(form);
    $("#edit-modal").classList.add("hidden");
    $("#edit-modal").setAttribute("aria-hidden", "true");
    state.editingId = null;
    decisionCards.reset();
    $("#unknown-stage-option").classList.add("hidden");
    form.reset();
    $("#form-errors").classList.add("hidden");
    $$(".field-invalid, .check-invalid").forEach((el) => el.classList.remove("field-invalid", "check-invalid"));
    $("#trade-form").classList.remove("editing-mode");
    journalDates.trade = today();
    positionList.innerHTML = "";
    addPosition();
    $("#form-title").textContent = "记下此刻的自己";
    $("#form-mode-title").textContent = "新建模式";
    $("#form-mode-description").textContent = "提交后会创建一条新的交易记录。";
    $("#save-trade").textContent = "保存当时状态";
    $("#cancel-edit").classList.add("hidden");
    applyEntryStage();
  }
  function startEdit(t) {
    state.editingId = t.id;
    $("#edit-modal-content").append($("#trade-form"));
    $("#edit-modal").classList.remove("hidden");
    $("#edit-modal").setAttribute("aria-hidden", "false");
    $("#trade-form").classList.add("editing-mode");
    const f = $("#trade-form");
    journalDates.trade = t.date || "";
    f.timeframe.value = t.timeframe || "";
    f.thesis.value = t.thesis || "";
    positionList.innerHTML = "";
    addPosition(t);
    f.entryStage.value = t.psychology?.stage || "unknown";
    $("#unknown-stage-option").classList.toggle("hidden", ["before", "after"].includes(t.psychology?.stage));
    applyEntryStage();
    f.urgency.checked = !!t.psychology?.urgency;
    f.impulse.checked = !!t.psychology?.impulse;
    f.relief.checked = !!t.psychology?.relief;
    f.ruleBreak.checked = !!t.psychology?.ruleBreak;
    f.urgeScore.value = t.psychology?.urgeScore == null ? "" : String(t.psychology.urgeScore);
    $("#urge-warning").classList.toggle("hidden", Number(f.urgeScore.value) < 7);
    f.emotion.value = t.psychology?.emotion || "";
    f.decisionBasis.value = t.psychology?.decisionBasis || "unknown";
    f.entryDiscipline.value = t.psychology?.entryDiscipline || "unknown";
    f.ruleReference.value = t.psychology?.ruleReference || "";
    f.stateNote.value = t.psychology?.stateNote || "";
    f.trigger.value = t.psychology?.trigger || "";
    f.skipped.value = t.psychology?.skipped || "";
    f.gateSetup.checked = !!t.psychology?.gates?.setup;
    f.gateInvalidation.checked = !!t.psychology?.gates?.invalidation;
    f.gateRisk.checked = !!t.psychology?.gates?.risk;
    f.gateAccept.checked = !!t.psychology?.gates?.accept;
    decisionCards.edit(t);
    $("#form-title").textContent = "编辑当时状态";
    $("#form-mode-title").textContent = "编辑模式 · 不会新建交易";
    $("#form-mode-description").textContent = `正在修改「${t.asset || "未命名标的"}」的已有记录。保存只会更新这条记录，原有操作流水会保留。`;
    $("#save-trade").textContent = "保存修改到这条记录";
    $("#cancel-edit").classList.remove("hidden");
    $("#close-edit-modal").focus();
  }
  $("#trade-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const entryStage = f.entryStage.value;
    const urgeScore = f.urgeScore.value === "" ? null : Number(f.urgeScore.value);
    const gates = {
      setup: f.gateSetup.checked,
      invalidation: f.gateInvalidation.checked,
      risk: f.gateRisk.checked,
      accept: f.gateAccept.checked && !(entryStage === "before" && urgeScore >= 7),
    };
    const original = state.trades.find(t => t.id === state.editingId);
    const hasCard = !state.editingId || !!original?.psychology?.decisionCard || !!f.actualDecision.value;
    const missing = hasCard ? decisionCards.validate() : [];
    let firstMissing = null;
    $("#form-errors").classList.add("hidden");
    $$(".field-invalid, .check-invalid").forEach((el) => el.classList.remove("field-invalid", "check-invalid"));
    if (!journalDates.trade) {
      missing.push("交易日期 / 计划日期");
      firstMissing ||= $("#trade-date");
      $("#trade-date").classList.add("field-invalid");
    }
    if (entryStage === "before" && urgeScore == null && !state.editingId) {
      missing.push("当时的冲动强度（0–10）");
      firstMissing ||= f.urgeScore;
      f.urgeScore.classList.add("field-invalid");
    }
    for (const [name, label] of [["decisionBasis", "主要下单动机"], ["emotion", "当时的情绪"], ["entryDiscipline", "入场规则情况"]]) {
      if (!f.elements.namedItem(name).value) {
        missing.push(label);
        firstMissing ||= f.elements.namedItem(name);
        f.elements.namedItem(name).classList.add("field-invalid");
      }
    }
    const rows = [...positionList.querySelectorAll(".position-row")];
    rows.forEach((row, index) => {
      const assetInput = row.querySelector('[data-key="asset"]');
      if (!assetInput.value.trim()) {
        missing.push(rows.length > 1 ? `第 ${index + 1} 个品种` : "品种");
        firstMissing ||= assetInput;
        assetInput.classList.add("field-invalid");
      }
    });
    const riskWithinCaps = rows.every((row) => {
      const plan = positionPlanFromRow(row);
      return plan.valid && plan.withinCap;
    });
    if (entryStage === "before") gates.risk = gates.risk && riskWithinCaps;
    if (missing.length) {
      const list = $("#form-error-list");
      list.replaceChildren(...missing.map((item) => {
        const li = document.createElement("li");
        li.textContent = item;
        return li;
      }));
      $("#form-errors").classList.remove("hidden");
      $("#form-status").textContent = "尚未保存，请补全下面列出的内容。";
      firstMissing?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const shared = {
      date: journalDates.trade,
      timeframe: f.timeframe.value.trim(),
      thesis: f.thesis.value.trim(),
      psychology: {
        ...state.trades.find((x) => x.id === state.editingId)?.psychology,
        opportunitySkipped: state.editingId ? !!state.trades.find(x => x.id === state.editingId)?.psychology?.opportunitySkipped : f.actualDecision.value === "skip",
        decisionCard: hasCard ? decisionCards.capture(entryStage) : null,
        stage: entryStage,
        gates,
        gateOutcome: entryStage === "before" ? (Object.values(gates).every(Boolean) ? "passed" : "not-checked") : "after-entry",
        decisionBasis: f.decisionBasis.value,
        entryDiscipline: f.entryDiscipline.value,
        ruleReference: f.ruleReference.value.trim(),
        stateNote: f.stateNote.value.trim(),
        recordedAt: state.trades.find((x) => x.id === state.editingId)?.psychology?.recordedAt || stamp(),
        urgency: f.urgency.checked || f.decisionBasis.value === "fomo" ? true : null,
        urgeScore,
        cooldownRequired: entryStage === "before" && urgeScore >= 7,
        impulse: f.impulse.checked ? true : null,
        relief: f.relief.checked ? true : null,
        ruleBreak: f.ruleBreak.checked || ["partial", "broken"].includes(f.entryDiscipline.value) ? true : null,
        emotion: f.emotion.value,
        trigger: f.trigger.value.trim(),
        skipped: f.skipped.value.trim(),
      },
    };
    const previousCard = original?.psychology?.decisionCard;
    const card = shared.psychology.decisionCard;
    if (previousCard && card) {
      card.capturedAt = previousCard.capturedAt;
      if (JSON.stringify(previousCard) !== JSON.stringify(card)) {
        shared.psychology.originalDecisionCard ||= structuredClone(previousCard);
        if (shared.psychology.result) shared.psychology.result = {...shared.psychology.result, comparisonConfirmed: false};
      }
    }
    const items = rows.map((row) => {
      const value = (key) => row.querySelector(`[data-key="${key}"]`).value.trim();
      const entryPrice = value("entryPrice");
      const takeProfit = value("takeProfit");
      const stopLoss = value("stopLoss");
      const contractType = value("contractType");
      const quantity = value("quantity");
      const plan = positionPlanFromRow(row);
      const check = entryStage === "after" ? readPositionCheck(row) : null;
      return { ...shared, asset: value("asset"), direction: value("direction"), size: quantity ? `${quantity} ${contractType === "spot" ? "units" : "contracts"}` : "",
        entry: entryPrice ? `进场价 ${entryPrice}` : "",
        invalidation: stopLoss ? `止损价 ${stopLoss}` : "",
        exitPlan: takeProfit ? `止盈价 ${takeProfit}` : "",
        maxRisk: value("maxRisk") === "" ? null : Number(value("maxRisk")),
        psychology: {
          ...shared.psychology,
          openingCheck: entryStage === "after" ? (check && {...check, at: original?.psychology?.openingCheck?.at || stamp()}) : shared.psychology.openingCheck,
          plan: {
            contractType,
            quantity: quantity === "" ? null : Number(quantity),
            contractValue: value("contractValue") === "" ? null : Number(value("contractValue")),
            contractMultiplier: value("contractMultiplier") === "" ? null : Number(value("contractMultiplier")),
            settlementCurrency: value("settlementCurrency"),
            theoreticalLoss: plan.valid ? plan.risk : null,
            theoreticalProfit: plan.valid ? plan.reward : null,
            rewardRiskRatio: plan.valid ? plan.rr : null,
            riskWithinCap: plan.valid && plan.withinCap,
          },
        },
      };
    }).filter((item) => item.asset);
    if (!items.length) return;
    const isNew = !state.editingId;
    const previous = state.editingId && state.trades.find(t => t.id === state.editingId);
    const alreadyEntered = entryStage === "after";
    const savedTrades = previous ? [{
      ...previous, ...items[0], updatedAt: stamp(),
    }] : items.map(item => {
      const saved = { ...item, id: id(), createdAt: stamp(), status: item.psychology.decisionCard?.actual === "skip" ? "skipped" : alreadyEntered ? "open" : "planned", actions: [], review: "" };
      if (alreadyEntered && saved.status !== "skipped") saved.actions.push({
        id: id(), at: stamp(), type: "entry",
        note: `先下单后补记。情绪：${item.psychology.emotion || "未记录"}；${item.psychology.skipped || "未填写跳过项"}`,
        pnl: null,
      });
      return saved;
    });
    if (previous && card && previousCard?.actual !== card.actual && ["planned", "skipped"].includes(previous.status) && !previous.actions?.length) {
      savedTrades[0].status = card.actual === "skip" ? "skipped" : "planned";
      savedTrades[0].psychology.opportunitySkipped = savedTrades[0].status === "skipped";
    }
    try {
      await runJournalWrite(async () => {
        await state.journal.save({trades: savedTrades});
        if (previous) state.trades.splice(state.trades.indexOf(previous), 1, savedTrades[0]);
        else state.trades.unshift(...savedTrades);
      });
      render();
      resetForm();
      quickRecord.notifySaved(isNew ? "保存成功 · " + savedTrades.length + " 条记录" : "修改已保存");
    } catch (error) {
      $("#form-status").textContent = error.message;
    }
  });
  function cancelTradeEdit() {
    if (!state.writingJournal) resetForm();
  }
  $("#reset-trade-form").addEventListener("click", cancelTradeEdit);
  $("#cancel-edit").addEventListener("click", cancelTradeEdit);
  $("#close-edit-modal").addEventListener("click", cancelTradeEdit);
  $("#edit-modal").addEventListener("click", (event) => {
    if (event.target.id === "edit-modal") cancelTradeEdit();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.editingId && !$(".el-message-box")) cancelTradeEdit();
  });
  $("#trade-form").addEventListener("reset", () =>
    setTimeout(() => {
      if (!state.editingId) journalDates.trade = today();
      $("#urge-warning").classList.add("hidden");
      applyEntryStage();
    }, 0),
  );
  $("#trade-form").urgeScore.addEventListener("change", (event) => {
    $("#urge-warning").classList.toggle("hidden", Number(event.target.value) < 7);
  });
  return { addPosition, startEdit };
}
