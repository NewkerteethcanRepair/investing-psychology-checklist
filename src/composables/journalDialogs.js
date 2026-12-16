import { ElMessage, ElMessageBox } from 'element-plus';

function messageTarget() {
  const dialogs = document.querySelectorAll('dialog[open]');
  return dialogs[dialogs.length - 1] || document.body;
}

function showMessage(type, message, duration = 3600) {
  return ElMessage({
    type,
    message,
    duration,
    showClose: true,
    offset: 20,
    customClass: 'journal-feedback-message',
    appendTo: messageTarget(),
  });
}

export function notifySaved(message) {
  return showMessage('success', message, 3600);
}

export function notifyInfo(message) {
  return showMessage('info', message, 3200);
}

export function notifyWarning(message) {
  return showMessage('warning', message, 3600);
}

export function notifyError(message) {
  return showMessage('error', message, 4200);
}

function confirmOperation(message, title, label) {
  return ElMessageBox.confirm(message, title, {
    confirmButtonText: label,
    cancelButtonText: '返回',
    closeOnClickModal: false,
  }).then(() => true, () => false);
}

export function confirmSave(form = null, message = '确认保存这次修改到当前日志？', title = '确认保存', label = '确认保存') {
  if (form?.closest('dialog[open]')) return Promise.resolve(window.confirm(message));
  return confirmOperation(message, title, label);
}

export function confirmCancel(dialog = null) {
  const message = '确认放弃这次未保存的内容？';
  if (dialog?.matches('dialog[open]')) return Promise.resolve(window.confirm(message));
  return confirmOperation(message, '确认取消', '放弃修改');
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
  const message = '将删除当前日志中的交易记录、复盘、操作流水和整理后的执行记录。原始委托与成交会保留。清空后无法恢复。';
  return isCurrentAccount() && await confirmDeletion(message, '确认清空', '清空记录') && isCurrentAccount();
}
