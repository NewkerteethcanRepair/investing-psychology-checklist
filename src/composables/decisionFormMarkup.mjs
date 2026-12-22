import { actions, planFieldMarkup, exitPlanFields, positionExitFields } from './decisionFields.mjs';
import { tradeDirections } from './reconciliationReturns.mjs';

export function decisionFormMarkup() {
  return `<form data-decision-check>
    <div class="draft-bar"><small data-draft-status role="status"></small><span class="draft-bar-actions"><button type="button" class="quiet" data-copy-latest hidden>复用上一笔</button><button type="button" class="quiet" data-discard hidden>放弃草稿</button></span></div>
    <div class="entry-pending" hidden></div>
    <fieldset class="quick-choice stage-choice"><legend>要记录什么？</legend><div class="quick-options">
      ${Object.entries(actions).map(([key, label]) => `<label><input type="radio" name="action" value="${key}" required> ${label}</label>`).join('')}
    </div></fieldset>
    <div data-symbol-area>
    <label class="field"><span data-symbol-label>标的</span><input name="asset" required maxlength="80" placeholder="例如 BTC 或 SNDK"></label>
    <small data-batch-note hidden></small>
    <div class="factor-preview-host" data-factor-preview></div>
    </div>
    <div class="entry-timing">
      <label class="field" data-timing><span>记录时机</span><select name="timing"><option value="after">已开仓 / 补录</option><option value="before">开仓前自检</option></select></label>
      <label class="field" data-time><span>实际发生时间（留空按现在）</span><input type="datetime-local" name="occurred"></label>
      <button type="button" class="secondary" data-yesterday>昨天</button>
      <button type="button" class="quiet" data-now>现在</button>
      <label class="check" data-closed><input type="checkbox" name="alreadyClosed"> 已平仓</label>
    </div>
    <div data-entry-instrument class="holding-fields" hidden>
      <label class="field"><span>方向（选填）</span><select name="direction"><option value="">选择方向</option>${Object.values(tradeDirections).map(direction => `<option>${direction}</option>`).join('')}</select></label>
      <label class="field"><span>每笔投入金额（选填，USDT）</span><input name="investment" type="number" inputmode="decimal" min="0.00000001" step="any" placeholder="现货填本金，合约填保证金"></label>
      <label class="field"><span>杠杆倍数（选填）</span><input name="leverage" type="number" min="1" step="any" placeholder="留空按 1 倍估算"></label>
      <label class="field"><span>入场价（选填）</span><input name="entryPrice" type="number" inputmode="decimal" min="0.0000000001" step="any" placeholder="填了可自动算 SL/TP 盈亏和建议仓位"></label>
      <output class="investment-preview" hidden></output>
    </div>
    <div class="holding-fields exit-plan-inputs" data-entry-exits hidden>${planFieldMarkup(exitPlanFields)}</div>
    <div class="sizing-preview" data-sizing-preview hidden aria-live="polite"></div>
    <div data-position-parent hidden>
      <label class="field"><span>对应的原交易</span><select name="parentTradeId"></select></label>
      <label class="field"><span data-position-size-label>实际数量 / 比例</span><input name="changeSize" maxlength="80" placeholder="例如 150 USDT 或 25%"></label>
      <label class="field"><span>原因（选填）</span><textarea name="positionReason" rows="1" maxlength="500"></textarea></label>
      <label class="check" data-position-plan><input type="checkbox" name="planOnly"> 只记计划，尚未执行</label>
      <div data-add-plan></div>
      <div data-reduce-plan>${positionExitFields()}</div>
    </div>
    <div data-decision-context>
    <div data-mindset></div>
    <details class="entry-notes"><summary>入场依据与失效条件（选填）</summary>
    <label class="field"><span>入场依据</span><textarea name="judgment" rows="2" maxlength="500" placeholder="为什么开这笔单？写下触发信号或核心判断。"></textarea></label>
    <label class="field" data-invalidation-field><span>反向证据 / 失效条件</span><textarea name="invalidation" rows="2" maxlength="300" placeholder="什么情况出现说明我看错了、必须认损？"></textarea></label>
    <label class="field"><span>心里原话 / 备注（选填）</span><textarea name="thought" rows="2" maxlength="500" placeholder="一句话记当时脑子里的真实念头，例如：刚止损怕踏空。"></textarea></label>
    <p class="holding-guidance">假设上一笔盈亏为零，我还会现在做同一个动作吗？</p>
    </details>
    </div>
    <div data-entry-warnings></div>
    <details class="decision-plan" hidden><summary></summary>
      <fieldset class="decision-plan-fields" aria-label="计划检查"><div class="holding-fields"></div></fieldset>
    </details>
    <div class="quick-options decision-actions">
      <button type="submit" class="primary" name="saveDecision">保存当下</button>
      <button type="button" class="secondary" data-save-draft>保存草稿</button>
      <button type="submit" class="secondary" name="queueEntry" hidden>＋ 再加一笔</button>
      <button type="button" class="secondary" data-reopen hidden>重新开仓</button>
      <button type="button" class="quiet" data-decision-new hidden>新记一条</button>
    </div>
    <small data-draft-confirm role="status"></small>
    <p role="status" data-saved></p></form>`;
}
