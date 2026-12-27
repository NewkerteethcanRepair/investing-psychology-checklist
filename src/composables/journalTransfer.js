import { $ } from './journalFormat';
import { confirmSave, confirmClearJournal, notifySaved } from './journalDialogs';
import { journalDates } from './journalDates';
import {
  journalBackup,
  mergeOrderCsv,
  mergeOrderHistory,
  parsePositionTable,
  planFileImport,
  prepareCloudBaseImport,
  prepareJournalRestore,
  prepareLegacyTradesImport,
  readOkxTable,
} from './journalIngestion.mjs';

export function mountJournalTransfer({
  session, state, drafts, runJournalWrite, destination,
  preview, cloud, loadJournal, render,
  setTab, renderExecutions, reportError, decisionCheck,
  setStatus,
}) {
  function currentJournal() {
    return { trades: state.trades, templates: state.ruleTemplates, orders: state.orderHistory, drafts: drafts.list() };
  }

  $('#export-journal').addEventListener('click', async () => {
    try {
      await runJournalWrite(async () => {
        const data = journalBackup(currentJournal());
        const summary = `${data.trades.length} 条记录、${data.templates.length} 个模板、${data.orders?.orders.length || 0} 条委托、${data.drafts.length} 份本机草稿`;
        if (!await confirmSave(null, `导出当前${destination}日志快照（${summary}）？JSON 含交易和心理记录，未加密，请妥善保管。`, '导出完整备份', '下载 JSON')) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'journal-' + (preview ? 'demo' : cloud ? 'cloud' : 'guest') + '-' + data.exportedAt.replace(/[:.]/g, '-') + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        notifySaved('备份文件已开始下载');
      });
    } catch (error) { alert(error.message); }
  });

  async function restoreJournal(data, account) {
    const { change, local, rules, skipped } = prepareJournalRestore(data, currentJournal());
    const hasRemoteChange = Object.keys(change).length > 0;
    if (!hasRemoteChange && !local.length) return alert('没有需要恢复的内容，现有记录未覆盖。');
    const target = cloud ? destination + '账号 ' + state.journalUser.email : preview ? '临时示例' : '本机游客日志';
    const counts = `${change.trades?.length || 0} 条记录、${rules} 个模板、${change.orders?.orders.length || 0} 条委托、${change.orders?.unmatchedFills.length || 0} 条未匹配成交`;
    if (!await confirmSave(null, `向${target}补入${counts}？另有 ${local.length} 份草稿仅恢复至本机。跳过 ${skipped} 项同编号内容，保留当前版本。`, '恢复日志备份', '确认恢复')) return;
    if (hasRemoteChange) {
      await session.restoreSnapshot(change, { expectedUserId: account });
    }
    const restored = local.filter(({ key, draft }) => !drafts.read(key) && drafts.write(key, draft)).length;
    render();
    alert(`已恢复${counts}。草稿恢复 ${restored} / ${local.length} 份。` +
      (restored < local.length ? '部分草稿已存在或本机空间不足，请保留备份。' : ''));
  }

  $('#import-btn').addEventListener('click', () => $('#import-file').click());

  function showExecutions(type, from = '', to = '') {
    journalDates.executionFrom = from;
    journalDates.executionTo = to;
    $('#execution-type-filter').value = type;
    $('#execution-status-filter').value = 'all';
    $('#execution-search').value = '';
    setTab('orders-view');
    renderExecutions();
  }

  async function importPositions(positions, account) {
    const message = $('#position-import-status');
    if (!(await confirmSave(null, '确认将 OKX 仓位历史导入当前日志？'))) return;
    const { added, count } = await session.importPositions(positions, { expectedUserId: account });
    message.textContent = `${destination}已保存仓位历史 ${positions.length} 行，新增 ${added} 条，更新 ${count - added} 条。`;
    notifySaved(message.textContent);
    $('#execution-details').open = true;
    showExecutions('position');
  }

  $('#position-csv').addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const account = state.journalUser?.id;
    try {
      if (!state.journalReady) throw new Error('日志尚未就绪，请检查上方存储状态。');
      const tables = await Promise.all(files.map(async file => readOkxTable(await file.text())));
      if (state.journalUser?.id !== account) throw new Error('账号已切换，请重新选择文件。');
      await importPositions(tables.flatMap(parsePositionTable), account);
    } catch (error) {
      $('#position-import-status').textContent = '导入失败：' + error.message;
    }
  });

  async function writeOrderHistory(data) {
    await session.writeOrderHistory(data);
    $('#execution-type-filter').value = 'execution';
    setTab('orders-view');
    render();
  }

  $('#repair-save').addEventListener('click', async () => {
    try {
      await runJournalWrite(async () => {
        if (!state.repairNeeded || !await confirmSave(null, '按原始委托重建执行记录并合并重复记录？保留原始委托、备注和关联操作。')) return;
        await writeOrderHistory(state.orderHistory);
        $('#order-import-status').textContent = '重复执行记录已修正。';
        notifySaved('重复执行记录已修正');
      });
    } catch (error) { reportError(error); }
  });

  async function importFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const fromOrders = e.target.id === 'order-import-file';
    const status = $('#order-import-status');
    const account = state.journalUser?.id;
    try {
      if (!state.journalReady) throw new Error('日志尚未就绪，请检查上方存储状态。');
      const text = await file.text();
      if (state.journalUser?.id !== account) throw new Error('账号已切换，请重新选择文件。');
      const plan = planFileImport({ fileName: file.name, text, fromOrders, current: currentJournal() });

      if (plan.kind === 'position-csv') {
        setTab('orders-view');
        try { await importPositions(plan.positions, account); }
        catch (error) { $('#position-import-status').textContent = '导入失败：' + error.message; }
        return;
      }

      if (plan.kind === 'order-csv') {
        if (!(await confirmSave(null, '确认导入 OKX 明细到当前日志？'))) return;
        await runJournalWrite(async () => {
          if (state.journalUser.id !== account) throw new Error('账号已切换，请重新选择文件。');
          const { data, added, updated } = mergeOrderCsv(state.orderHistory, plan.batch);
          if (added || updated || state.repairNeeded || !state.trades.some(t => t.psychology?.orderExecution)) {
            await writeOrderHistory(data);
          }
          const kind = plan.batch.isFill ? '成交' : '委托';
          status.textContent = `已读取${kind} ${plan.batch.records.length} 行，${destination}新增 ${added} 条，更新 ${updated} 条。`;
          notifySaved(status.textContent);
          setTab('orders-view');
        });
        return;
      }

      if (plan.kind === 'journal-backup') {
        await restoreJournal(plan.data, account);
        return;
      }

      if (plan.kind === 'cloudbase-backup') {
        const backup = prepareCloudBaseImport(plan.data, currentJournal());
        const target = preview ? '临时预览（刷新后清空）' : cloud ? destination + '账号 ' + state.journalUser.email : '此浏览器的游客日志（不会上传到云端）';
        const summary = `${backup.trades.length} 条记录、${backup.templates.length} 个模板、${backup.orders?.orders.length || 0} 条委托`;
        if (!(await confirmSave(null, `将腾讯云备份中的 ${summary} 恢复到${target}？`))) return;
        await session.restoreSnapshot(backup, { expectedUserId: account });
        render();
        alert(`已恢复到${target}，重新读取到 ${state.trades.length} 条记录。`);
        return;
      }

      if (!(await confirmSave(null, '确认导入文件到当前日志？'))) return;

      if (plan.kind === 'order-history-json') {
        await runJournalWrite(async () => {
          if (state.journalUser.id !== account) throw new Error('账号已切换，请重新选择文件。');
          await writeOrderHistory(mergeOrderHistory(state.orderHistory, plan.data));
          status.textContent = `${destination}已合并委托成交 JSON，现有 ${state.orderHistory.orders.length} 条委托。`;
          notifySaved(status.textContent);
        });
        return;
      }

      const { change, added, actionCount } = prepareLegacyTradesImport(plan.data, state.trades);
      await session.restoreSnapshot(change, { expectedUserId: account });
      render();
      alert(`已保存到${destination}：新增 ${added} 条记录，补齐 ${actionCount} 条操作流水。`);
    } catch (error) {
      if (state.journalReady && state.journalUser?.id === account && !state.writingJournal) {
        try { await loadJournal(); } catch {}
      }
      if (fromOrders) status.textContent = '导入失败：' + error.message;
      else alert('导入失败：' + error.message);
    }
  }

  $('#import-file').addEventListener('change', importFile);
  $('#order-import-file').addEventListener('change', importFile);

  $('#clear-journal').addEventListener('click', async event => {
    if (!state.journalReady) {
      alert('请先加载日志。');
      return;
    }
    const button = event.currentTarget;
    if (button.disabled) return;
    const status = $('#clear-journal-status');
    button.disabled = true;
    status.textContent = '';
    const account = state.journalUser?.id;
    try {
      if (!(await confirmClearJournal(() => state.journalReady && state.journalUser?.id === account))) return;
      await session.clearAll({ expectedUserId: account });
      decisionCheck.reset();
      render();
      status.textContent = destination + '交易日志、复盘和操作流水已清空。';
      setStatus(status.textContent);
      notifySaved(status.textContent);
    } catch (error) {
      if (!state.writingJournal && state.journalReady) {
        try { await loadJournal(); } catch {}
      }
      status.textContent = '清空未完成：' + error.message;
      setStatus(status.textContent);
    } finally {
      button.disabled = false;
    }
  });
}
