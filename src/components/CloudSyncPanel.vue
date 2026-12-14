<template>
  <section
    class="panel cloud-panel"
    aria-label="云端同步"
  >
    <div>
      <h2 id="sync-title">
        日志存储
      </h2>
      <p
        id="cloud-status"
        aria-live="polite"
      >
        正在读取日志…
      </p>
    </div>
    <div class="cloud-actions">
      <el-button
        v-if="development"
        tag="a"
        :href="preview ? '/' : '/?demo=1'"
        :target="preview ? '_self' : '_blank'"
        rel="noopener"
        plain
        type="primary"
      >
        {{ preview ? '退出预览' : '示例预览' }}
      </el-button>
      <el-button
        id="guest-mode"
        native-type="button"
        class="hidden"
      >
        切换到游客
      </el-button>
      <el-button
        id="cloud-login"
        class="hidden"
        native-type="button"
      >
        登录 / 注册
      </el-button>
      <div
        id="cloud-user-controls"
        class="cloud-actions hidden"
      >
        <el-button
          id="cloud-logout"
          native-type="button"
        >
          退出登录
        </el-button>
      </div>
    </div>
    <el-dialog
      v-model="visible"
      :title="titles[mode]"
      width="min(420px, 92vw)"
      append-to-body
      destroy-on-close
      :show-close="!busy"
      :close-on-press-escape="!busy"
      :close-on-click-modal="false"
      @closed="reset"
      @opened="$refs.emailInput?.focus()"
    >
      <el-form
        :key="mode"
        label-position="top"
        :disabled="busy"
        @submit.prevent="submit"
        @keydown.stop
      >
        <p class="account-hint">
          {{ hints[mode] }}
        </p>
        <el-form-item label="邮箱">
          <el-input
            ref="emailInput"
            v-model="email"
            type="email"
            autocomplete="username"
            required
            maxlength="254"
            placeholder="请输入邮箱"
          />
        </el-form-item>
        <el-form-item label="密码">
          <el-input
            v-model="password"
            type="password"
            show-password
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
            required
            minlength="6"
            maxlength="128"
            placeholder="至少 6 位，可使用纯数字"
          />
        </el-form-item>
        <el-form-item
          v-if="mode !== 'login'"
          label="确认密码"
        >
          <el-input
            v-model="confirm"
            type="password"
            show-password
            autocomplete="new-password"
            required
            minlength="6"
            maxlength="128"
            placeholder="再次输入密码"
          />
        </el-form-item>
        <el-alert
          v-if="message"
          :title="message"
          type="error"
          show-icon
          :closable="false"
        />
        <el-button
          class="account-submit"
          type="primary"
          native-type="submit"
          :loading="busy"
        >
          {{ titles[mode] }}
        </el-button>
        <div class="account-links">
          <el-button
            v-for="option in alternatives"
            :key="option"
            link
            type="primary"
            @click="change(option)"
          >
            {{ titles[option] }}
          </el-button>
          <el-button
            text
            @click="visible = false"
          >
            取消
          </el-button>
        </div>
      </el-form>
    </el-dialog>
  </section>
</template>

<script>
import { accountRequest, credentials } from '../composables/account.mjs';

export default {
  data: () => ({
    development: process.env.NODE_ENV === 'development',
    preview: new URLSearchParams(location.search).get('demo') === '1',
    visible: false, email: '', password: '', confirm: '', busy: false, message: '', mode: 'login',
    titles: {login: '登录云端', register: '注册新账号', claim: '绑定旧账号'},
    hints: {
      login: '在此浏览器保持登录 30 天。共用设备使用后请退出。',
      register: '新账号的云端日志为空。邮箱仅作登录名，暂不支持找回密码。请保存好密码。',
      claim: '请用原 Access 邮箱验证。已注册请填写现有站内密码，未注册请设置密码。新账号已有云端数据时会停止绑定。'
    }
  }),
  computed: {
    alternatives() {
      const binding = new URLSearchParams(location.search).get('claim') === '1';
      return ['login', binding ? 'claim' : 'register'].filter(key => key !== this.mode);
    }
  },
  methods: {
    open() { this.visible = true; },
    change(mode) {
      this.mode = mode;
      this.password = this.confirm = this.message = '';
    },
    reset() {
      this.email = '';
      this.change('login');
    },
    async submit() {
      if (this.busy) return;
      if (this.mode !== 'login' && this.password !== this.confirm) {
        this.message = '两次输入的密码不同。';
        return;
      }
      this.busy = true;
      this.message = '';
      try {
        await accountRequest(this.mode, await credentials(this.email, this.password));
        window.location.replace('/?cloud=1');
      } catch (e) {
        this.message = e.message;
      } finally {
        this.busy = false;
      }
    }
  }
};
</script>

<style scoped>
.account-hint { margin: 0 0 18px; line-height: 1.6; color: var(--el-text-color-regular); }
.account-submit { width: 100%; margin-top: 8px; }
.account-links { display: flex; justify-content: space-between; margin-top: 12px; }
.cloud-actions .el-button { margin-left: 0; }
</style>
