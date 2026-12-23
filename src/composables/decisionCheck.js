import { createVNode, defineComponent, h, nextTick, ref, render } from 'vue';
import { ElConfigProvider, ElDialog } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import DecisionCheckForm from '../components/DecisionCheckForm.vue';
import { actions } from './decisionFields.mjs';

export function mountDecisionCheck(host, options) {
  const isDialog = Boolean(options.dialog);
  const formProps = { ...options };
  delete formProps.dialog;

  const visible = ref(false);
  const title = ref('');
  const formRef = ref(null);

  function resetDialogScroll() {
    document.querySelector('.decision-check-dialog .el-dialog__body')?.scrollTo(0, 0);
  }

  function closeDialog() {
    if (formRef.value?.isSaving?.()) return;
    visible.value = false;
  }

  function beforeClose(done) {
    if (formRef.value?.isSaving?.()) return;
    done();
  }

  const Wrapper = defineComponent({
    name: isDialog ? 'DecisionCheckDialogHost' : 'DecisionCheckInlineHost',
    setup() {
      return () => {
        const formVNode = h(DecisionCheckForm, {
          ...formProps,
          ref: formRef,
          dialogMode: isDialog,
          onCloseDialog: closeDialog,
        });
        if (!isDialog) {
          return h(ElConfigProvider, { locale: zhCn }, () => formVNode);
        }
        return h(ElConfigProvider, { locale: zhCn }, () =>
          h(
            ElDialog,
            {
              modelValue: visible.value,
              'onUpdate:modelValue': val => {
                visible.value = val;
              },
              title: title.value,
              class: 'decision-check-dialog',
              width: 'min(680px, calc(100% - 24px))',
              top: '5vh',
              closeOnClickModal: false,
              beforeClose,
              appendToBody: true,
            },
            () => formVNode,
          ),
        );
      };
    },
  });

  const vnode = createVNode(Wrapper);
  render(vnode, host);

  async function openBackfill() {
    if (isDialog) {
      title.value = '补录决策';
      visible.value = true;
      await nextTick();
    }
    formRef.value?.openBackfill?.();
    if (isDialog) resetDialogScroll();
  }

  async function open(trade, mode, source = trade) {
    if (isDialog) {
      title.value = `${trade.asset} · ${actions[mode] || '修改或补充'}`;
      visible.value = true;
      await nextTick();
    }
    formRef.value?.open?.(trade, mode, source);
    if (isDialog) resetDialogScroll();
  }

  return {
    open,
    openBackfill,
    duplicate: (...args) => formRef.value?.duplicate?.(...args),
    prefillSymbol: (...args) => formRef.value?.prefillSymbol?.(...args),
    restore: () => formRef.value?.restore?.(),
    refreshRecord: trade => formRef.value?.refreshRecord?.(trade),
    reset: () => formRef.value?.reset?.(),
    refreshParents: () => formRef.value?.refreshParents?.(),
    refreshSizing: () => formRef.value?.refreshSizing?.(),
  };
}
