import { createVNode, render } from 'vue';
import DecisionCheckForm from '../components/DecisionCheckForm.vue';
import { actions } from './decisionFields.mjs';

export function mountDecisionCheck(host, options) {
  const { dialog } = options;
  let api = null;

  const vnode = createVNode(DecisionCheckForm, {
    ...options,
    dialogMode: Boolean(dialog),
    onCloseDialog: () => dialog?.close(),
  });
  render(vnode, host);
  api = vnode.component?.exposed;

  if (dialog) {
    dialog.oncancel = event => { if (api?.isSaving?.()) event.preventDefault(); };
    const closeBtn = dialog.querySelector('[data-close]');
    if (closeBtn) closeBtn.onclick = () => { if (!api?.isSaving?.()) dialog.close(); };
  }

  function openBackfill() {
    api?.openBackfill?.();
    if (dialog) {
      dialog.querySelector('h2').textContent = '补录决策';
      dialog.showModal();
      dialog.scrollTop = 0;
    }
  }

  function open(trade, mode, source = trade) {
    api?.open?.(trade, mode, source);
    if (dialog) {
      dialog.querySelector('h2').textContent = `${trade.asset} · ${actions[mode] || '修改或补充'}`;
      dialog.showModal();
      dialog.scrollTop = 0;
    }
  }

  return {
    open,
    openBackfill,
    duplicate: (...args) => api?.duplicate?.(...args),
    prefillSymbol: (...args) => api?.prefillSymbol?.(...args),
    restore: () => api?.restore?.(),
    refreshRecord: trade => api?.refreshRecord?.(trade),
    reset: () => api?.reset?.(),
    refreshParents: () => api?.refreshParents?.(),
    refreshSizing: () => api?.refreshSizing?.(),
  };
}
