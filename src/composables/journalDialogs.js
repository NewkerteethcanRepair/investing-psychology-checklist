import { ElMessageBox } from 'element-plus';

export function confirmDeletion(message, button = '确认删除') {
  return ElMessageBox.confirm(message, '确认删除', {
    type: 'warning',
    confirmButtonText: button,
    cancelButtonText: '取消',
    confirmButtonClass: 'el-button--danger',
    closeOnClickModal: false,
  }).then(() => true, () => false);
}
