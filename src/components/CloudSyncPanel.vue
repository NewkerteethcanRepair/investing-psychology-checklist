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
      <button
        id="guest-mode"
        type="button"
        class="secondary hidden"
      >
        切换到游客
      </button>
      <button
        id="cloud-login"
        class="secondary hidden"
        type="button"
      >
        登录 / 注册
      </button>
      <div
        id="cloud-user-controls"
        class="cloud-actions hidden"
      >
        <button
          id="cloud-logout"
          class="secondary"
          type="button"
        >
          退出登录
        </button>
      </div>
    </div>
    <dialog
      id="account-dialog"
      ref="dialog"
      aria-labelledby="account-title"
      @close="reset"
      @cancel="busy && $event.preventDefault()"
    >
      <form
        @submit.prevent="submit"
        @keydown.stop
      >
        <h2 id="account-title">
          {{ titles[mode] }}
        </h2>
        <p>{{ hints[mode] }}</p>
        <label>邮箱
          <input
            v-model.trim="email"
            type="email"
            autocomplete="username"
            required
            maxlength="254"
            autofocus
          >
        </label>
        <label>密码
          <input
            v-model="password"
            type="password"
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
            required
            minlength="12"
            maxlength="128"
            placeholder="至少 12 个字符"
          >
        </label>
        <label v-if="mode !== 'login'">确认密码
          <input
            v-model="confirm"
            type="password"
            autocomplete="new-password"
            required
            maxlength="128"
          >
        </label>
        <p
          v-if="message"
          role="alert"
        >
          {{ message }}
        </p>
        <button
          type="submit"
          :disabled="busy"
        >
          {{ busy ? '请稍候…' : titles[mode] }}
        </button>
        <div class="account-links">
          <button
            v-for="option in alternatives"
            :key="option"
            type="button"
            class="secondary"
            :disabled="busy"
            @click="change(option)"
          >
            {{ titles[option] }}
          </button>
          <button
            type="button"
            class="secondary"
            :disabled="busy"
            @click="$refs.dialog.close()"
          >
            取消
          </button>
        </div>
      </form>
    </dialog>
  </section>
</template>

<script>
import { accountRequest, credentials } from '../composables/account.mjs';

export default {
  data: () => ({
    email: '', password: '', confirm: '', busy: false, message: '', mode: 'login',
    titles: {login: '登录云端', register: '注册新账号', claim: '绑定旧账号'},
    hints: {
      login: '在此浏览器保持登录 30 天。共用设备使用后请退出。',
      register: '新账号的云端日志为空。邮箱仅作登录名，暂不支持找回密码。请保存好密码。',
      claim: '仅限原 Access 用户首次绑定。填写原邮箱并设置新密码，验证后继续使用旧日志。请妥善保存密码。'
    }
  }),
  computed: {
    alternatives() {
      const binding = new URLSearchParams(location.search).get('claim') === '1';
      return ['login', binding ? 'claim' : 'register'].filter(key => key !== this.mode);
    }
  },
  methods: {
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
#account-dialog {
  width: min(420px, 92vw);
  padding: 26px;
  border: 0;
  border-radius: 18px;
  color: #1c3540;
  background: #fff;
  box-shadow: 0 18px 70px #10283138;
}
#account-dialog::backdrop { background: #0e253480; }
#account-dialog form, #account-dialog label { display: grid; gap: 8px; }
#account-dialog form { gap: 16px; }
#account-dialog p { margin: 0; font-size: 14px; line-height: 1.6; color: #536572; }
#account-dialog [role="alert"] { color: #a1302a; }
.account-links { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
