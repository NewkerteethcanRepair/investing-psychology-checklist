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

export function confirmDeletion(message, button = '确认删除') {
  return ElMessageBox.confirm(message, '确认删除', {
    type: 'warning',
    confirmButtonText: button,
    cancelButtonText: '取消',
    confirmButtonClass: 'el-button--danger',
    closeOnClickModal: false,
  }).then(() => true, () => false);
}
