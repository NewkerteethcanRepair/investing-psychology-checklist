<template>
  <el-dialog
    v-model="okxLive.configDialogVisible"
    title="OKX 实时接入与自动同步"
    width="min(520px, 94vw)"
    append-to-body
    destroy-on-close
    :close-on-click-modal="false"
    @open="onOpen"
  >
    <div class="okx-dialog-body">
      <el-alert
        type="info"
        show-icon
        :closable="false"
        title="安全提示：请在 OKX 仅创建「只读（Read）」权限的 V5 API Key"
        description="切勿勾选「交易」或「提现」权限；IP 白名单留空即可。凭证在服务端使用 AES-GCM 加密存储，支持随时一键解绑。"
      />

      <div
        v-if="okxLive.configured"
        class="okx-status-card"
      >
        <div class="okx-status-row">
          <div class="okx-status-tags">
            <el-tag
              type="success"
              effect="light"
              round
            >
              已连接 OKX
            </el-tag>
            <el-tag
              type="info"
              effect="plain"
              size="small"
            >
              {{ okxLive.source === 'env' ? '环境变量模式' : '加密托管模式' }}
            </el-tag>
            <el-tag
              v-if="okxLive.simulated"
              type="warning"
              effect="light"
              size="small"
            >
              模拟盘
            </el-tag>
          </div>
          <code class="okx-key-mask">{{ okxLive.apiKeyMask }}</code>
        </div>

        <p class="okx-meta-line">
          <span v-if="okxLive.lastSyncAt">上次同步：{{ formatTime(okxLive.lastSyncAt) }}</span>
          <span v-else>尚未执行过同步</span>
          <span v-if="okxLive.lastAdded || okxLive.lastUpdated">
            · 新增 {{ okxLive.lastAdded }} / 更新 {{ okxLive.lastUpdated }} 条仓位
          </span>
        </p>

        <el-alert
          v-if="okxLive.lastStatus === 'error' && okxLive.lastError"
          type="error"
          show-icon
          :closable="false"
          :title="okxLive.lastError"
        />

        <div class="okx-connected-actions">
          <el-switch
            v-if="okxLive.source === 'db'"
            :model-value="okxLive.autoSync"
            :loading="updatingSettings"
            active-text="后台每 10 分钟自动同步"
            @change="onToggleAutoSync"
          />
          <span
            v-else
            class="okx-env-note"
          >
            后台每 10 分钟自动同步（由环境变量托管）
          </span>
          <div class="okx-btn-group">
            <el-button
              type="primary"
              size="small"
              :loading="okxLive.syncing"
              @click="handleSyncNow"
            >
              立即同步
            </el-button>
            <el-button
              v-if="okxLive.source === 'db'"
              type="danger"
              plain
              size="small"
              :disabled="okxLive.syncing || disconnecting"
              :loading="disconnecting"
              @click="handleDisconnect"
            >
              解除绑定
            </el-button>
          </div>
        </div>
      </div>

      <el-alert
        v-if="!okxLive.canStoreInDb && okxLive.source !== 'env'"
        type="warning"
        show-icon
        :closable="false"
        title="服务端尚未设置加密主密钥（OKX_CRED_SECRET，不是 OKX 提供的）"
        description="这是你自己随便编的一串加密密码：线上在 Cloudflare 后台 Settings → Variables and Secrets 添加 Secret 名称 OKX_CRED_SECRET（本地在 .dev.vars 添加）并填入任意 32 位字符后刷新即可；或直接设置 OKX_API_KEY / OKX_API_SECRET / OKX_API_PASSPHRASE 零配置接入。"
      />

      <el-form
        v-if="okxLive.source !== 'env'"
        label-position="top"
        class="okx-form"
        :disabled="okxLive.savingCredentials"
        @submit.prevent="handleSave"
      >
        <p class="okx-form-heading">
          {{ okxLive.configured ? '更换 / 更新只读 API Key' : '绑定 OKX 只读 API Key' }}
        </p>
        <el-form-item label="API Key">
          <el-input
            v-model="form.apiKey"
            autocomplete="off"
            placeholder="粘贴 OKX V5 只读 API Key"
            clearable
          />
        </el-form-item>
        <el-form-item label="Secret Key">
          <el-input
            v-model="form.secretKey"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="粘贴 OKX Secret Key"
          />
        </el-form-item>
        <el-form-item label="Passphrase（OKX 中文界面叫「密码」，不是 API 名称）">
          <el-input
            v-model="form.passphrase"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="输入创建 OKX API 时设置的 8~32 位「密码」"
          />
        </el-form-item>
        <div class="okx-switch-row">
          <el-switch
            v-model="form.autoSync"
            active-text="开启每 10 分钟后台自动同步"
          />
          <el-switch
            v-model="form.simulated"
            active-text="OKX 模拟盘"
          />
        </div>

        <el-alert
          v-if="formError"
          type="error"
          show-icon
          :closable="false"
          :title="formError"
          class="okx-form-alert"
        />

        <div class="okx-form-footer">
          <el-button @click="okxLive.configDialogVisible = false">
            关闭
          </el-button>
          <el-button
            type="primary"
            native-type="submit"
            :loading="okxLive.savingCredentials"
            :disabled="!okxLive.canStoreInDb"
          >
            {{ okxLive.savingCredentials ? '验证并首次同步中…' : '验证连通性并保存' }}
          </el-button>
        </div>
      </el-form>
    </div>
  </el-dialog>
</template>

<script setup>
import { reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { okxLive } from '../composables/okxLive.mjs';
import { displayTime } from '../composables/decisionFields.mjs';

const form = reactive({
  apiKey: '',
  secretKey: '',
  passphrase: '',
  simulated: false,
  autoSync: true,
});
const formError = ref('');
const updatingSettings = ref(false);
const disconnecting = ref(false);

function formatTime(iso) {
  if (!iso) return '';
  try { return displayTime(iso); } catch { return iso; }
}

function onOpen() {
  formError.value = '';
  form.apiKey = '';
  form.secretKey = '';
  form.passphrase = '';
  form.simulated = okxLive.simulated;
  form.autoSync = okxLive.autoSync;
}

async function handleSave() {
  formError.value = '';
  if (!form.apiKey.trim() || !form.secretKey.trim() || !form.passphrase.trim()) {
    formError.value = '请完整填写 API Key、Secret Key 和 Passphrase。';
    return;
  }
  try {
    const res = await okxLive.saveCredentials({
      apiKey: form.apiKey.trim(),
      secretKey: form.secretKey.trim(),
      passphrase: form.passphrase.trim(),
      simulated: form.simulated,
      autoSync: form.autoSync,
    });
    form.apiKey = '';
    form.secretKey = '';
    form.passphrase = '';
    const liveCount = res?.sync?.livePositions?.length || 0;
    const added = res?.sync?.added || 0;
    ElMessage.success(`OKX 已接入！当前实时持仓 ${liveCount} 笔，同步新增历史仓位 ${added} 条。`);
    okxLive.configDialogVisible = false;
  } catch (err) {
    formError.value = err?.message || '验证失败，请核对 API 信息。';
  }
}

async function onToggleAutoSync(value) {
  updatingSettings.value = true;
  try {
    await okxLive.updateSettings({ autoSync: Boolean(value) });
    ElMessage.success(value ? '已开启后台每 10 分钟自动同步' : '已暂停后台自动同步（仍可随时手动一键同步）');
  } catch (err) {
    ElMessage.error(err?.message || '更新设置失败');
  } finally {
    updatingSettings.value = false;
  }
}

async function handleSyncNow() {
  try {
    const res = await okxLive.syncNow({ pages: 2 });
    if (!res) return;
    ElMessage.success(
      `同步完成：实时持仓 ${res.livePositions?.length || 0} 笔，新增历史仓位 ${res.added} 条，更新 ${res.updated} 条。`,
    );
  } catch (err) {
    ElMessage.error(err?.message || '同步失败');
  }
}

async function handleDisconnect() {
  try {
    await ElMessageBox.confirm(
      '解除绑定后将删除服务端加密保存的 OKX 凭证并停止自动同步，已同步到交易日志里的历史仓位记录会保留。确认继续？',
      '解除 OKX 绑定',
      { type: 'warning', confirmButtonText: '确认解绑', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  disconnecting.value = true;
  try {
    await okxLive.disconnect();
    ElMessage.success('已解除 OKX API 绑定');
  } catch (err) {
    ElMessage.error(err?.message || '解除绑定失败');
  } finally {
    disconnecting.value = false;
  }
}
</script>

<style scoped>
.okx-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.okx-status-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  padding: 12px 14px;
  background: var(--el-fill-color-blank);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.okx-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.okx-status-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.okx-key-mask {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.okx-meta-line {
  margin: 0;
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.okx-connected-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.okx-env-note {
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.okx-btn-group {
  display: flex;
  gap: 8px;
}
.okx-form-heading {
  margin: 4px 0 10px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.okx-switch-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.okx-form-alert {
  margin-bottom: 12px;
}
.okx-form-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}
</style>
