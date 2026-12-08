import { ElMessageBox } from 'element-plus';

function confirmOperation(message, title, label) {
  return ElMessageBox.confirm(message, title, {
    confirmButtonText: label,
    cancelButtonText: '返回',
    closeOnClickModal: false,
  }).then(() => true, () => false);
}

export function confirmSave(form = null, message = '确认保存这次修改到云端？') {
  if (form?.closest('dialog[open]')) return Promise.resolve(window.confirm(message));
  return confirmOperation(message, '确认保存', '确认保存');
}

export function confirmCancel(dialog = null) {
  const message = '确认放弃这次未保存的内容？';
  if (dialog?.matches('dialog[open]')) return Promise.resolve(window.confirm(message));
  return confirmOperation(message, '确认取消', '放弃修改');
}

export function confirmArchive() {
  return confirmOperation('归档后，这条复盘会移入「决策对账」并锁定。', '归档复盘', '确认归档');
}

export function confirmDeletion(message, button = '确认删除', title = '确认删除') {
  return ElMessageBox.confirm(message, title, {
    type: 'warning',
    confirmButtonText: button,
    cancelButtonText: '取消',
    confirmButtonClass: 'el-button--danger',
    closeOnClickModal: false,
  }).then(() => true, () => false);
}

export async function confirmClearJournal(isCurrentAccount) {
  const steps = [
    ['将删除当前账号的交易日志、复盘、操作流水和整理后的执行记录。原始委托与成交会保留。', '确认清空范围'],
    ['删除后无法恢复。是否继续？', '确认继续'],
    ['确认后立即清空当前账号的上述记录。', '立即清空'],
  ];
  for (const [index, [message, button]] of steps.entries()) {
    if (!isCurrentAccount() || !(await confirmDeletion(message, button, `清空记录（${index + 1}/${steps.length}）`))) return false;
  }
  return isCurrentAccount();
}
